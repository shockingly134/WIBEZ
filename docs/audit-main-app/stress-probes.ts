// Audit-only probes. These intentionally expose existing failures. Never use app data.
function assertAuditDatabase() {
 if (!/^postgresql:\/\/(?:127\.0\.0\.1|localhost):55432\/wibez_audit$/.test(process.env.DATABASE_URL ?? '')) throw new Error('Disposable audit DATABASE_URL required; refusing configured app database');
 if (process.env.RESEND_API_KEY || process.env.MAIL_FROM || process.env.SMTP_USER || process.env.SMTP_PASS || process.env.MAIL_PROVIDER) throw new Error('Disable outbound mail for audit');
}
import { writeFileSync } from 'node:fs';
import { app, makeUser, get, post, put, patch, del, daysFromNow } from '../../apps/api/src/__tests__/helpers.ts';
import { sql } from '../../apps/api/src/db.ts';

async function main() {
 assertAuditDatabase();
 const results:any[]=[];
 const record=(id:string,expected:string,actual:any,pass:boolean)=>results.push({id,expected,actual,verdict:pass?'PASS':'FAIL'});
 const owner=await makeUser(),member=await makeUser(),outsider=await makeUser(),admin=await makeUser({role:'admin'});
 for(const [id,name] of [[owner,'Audit Owner'],[member,'Audit Member'],[outsider,'Audit Outsider'],[admin,'Audit Admin']]) await sql`UPDATE users SET display_name=${name} WHERE id=${id}`;
 const created=await post(owner,'/groups',{name:'Audit Crew'}); const group=created.body.data.id,token=created.body.data.invite.token;
 await post(member,`/invites/${token}/accept`);
 const privatePost=await post(owner,'/posts',{kind:'recap',caption:'Private audit caption',group_id:group,visibility:'groups'});
 const leaked=await get(outsider,`/posts/${privatePost.body.data.id}`);
 record('S01','Outsider cannot read a group-only post', {status:leaked.status,caption:leaked.body.data?.caption},leaked.status===404||leaked.status===403);
 const comment=await post(outsider,`/posts/${privatePost.body.data.id}/comments`,{body:'Outsider comment'});
 record('S02','Outsider cannot comment on a private post',{status:comment.status},comment.status===404||comment.status===403);
 const message=await post(owner,`/groups/${group}/messages`,{body:'Deleted secret audit body'});
 await del(owner,`/messages/${message.body.data.id}`);
 const home=await get(member,'/groups');const preview=home.body.data.find((g:any)=>g.id===group)?.last_message?.body;
 record('S03','Deleted content absent from home preview',{preview},preview!=='Deleted secret audit body');
 const edit=await post(owner,`/groups/${group}/messages`,{body:'Hello @Audit Member'});
 const edited=await patch(owner,`/messages/${edit.body.data.id}`,{body:'Hello nobody'});
 record('S04','Removing mention clears metadata',{mentions:edited.body.data.mentions},edited.body.data.mentions.length===0);
 const denied=await get(outsider,`/groups/${group}/messages`);record('S05','Outsider denied chat',{status:denied.status},denied.status===403);
 const invalid=await get(owner,'/groups/not-a-uuid');record('S06','Malformed UUID rejected',{status:invalid.status},invalid.status===400);
 const unauthorized=await get(null,'/groups');record('S07','Unsigned caller denied groups',{status:unauthorized.status},unauthorized.status===401);
 const adminDenied=await get(member,'/admin/users');record('S08','Member denied admin',{status:adminDenied.status},adminDenied.status===403);
 const fullEvent=await post(owner,'/posts',{kind:'open_event',caption:'Capacity audit',event_at:daysFromNow(7),capacity:2});
 const candidates=await Promise.all(Array.from({length:12},()=>makeUser()));
 const joins=await Promise.all(candidates.map(u=>put(u,`/posts/${fullEvent.body.data.id}/interest`,{status:'joined'})));
 record('S09','Exactly one guest gets final seat in 12 parallel joins',{successful:joins.filter(x=>x.status===200).length,full:joins.filter(x=>x.status===409).length},joins.filter(x=>x.status===200).length===1);
 const conversion=await Promise.all(Array.from({length:8},()=>post(owner,`/posts/${fullEvent.body.data.id}/convert`)));
 record('S10','One conversion creates one group',{created:conversion.filter(x=>x.status===201).length,statuses:conversion.map(x=>x.status)},conversion.filter(x=>x.status===201).length===1);
 const expenseBody={description:'Revision audit',total_cents:1001,split:{mode:'equal',participants:[owner,member]}};
 const expense=await post(owner,`/groups/${group}/expenses`,expenseBody);
 const revisions=await Promise.all(Array.from({length:8},(_,i)=>post(owner,`/expenses/${expense.body.data.id}/revise`,{...expenseBody,description:`Revision ${i}`})));
 record('S11','Only one expense correction survives',{created:revisions.filter(x=>x.status===201).length,statuses:revisions.map(x=>x.status)},revisions.filter(x=>x.status===201).length===1);
 const claims=await Promise.all(Array.from({length:12},()=>post(member,`/groups/${group}/settlements`,{to_user_id:owner,amount_cents:100,method:'cash',idempotency_key:'same-audit-key'})));
 record('S12','Stable settlement key produces one settlement',{unique:new Set(claims.map(x=>x.body.data?.id)).size,created:claims.filter(x=>x.status===201).length},new Set(claims.map(x=>x.body.data?.id)).size===1);
 const replay=await post(outsider,`/invites/${token}/accept`);
 const replay2=await Promise.all(Array.from({length:12},()=>post(outsider,`/invites/${token}/accept`)));
 record('S13','Already-member invite replay has no server errors',{statuses:replay2.map(x=>x.status)},replay2.every(x=>x.status<500));
 let badRaces=0;const raceStates:any[]=[];
 for(let i=0;i<20;i++){
  const s=await post(member,`/groups/${group}/settlements`,{to_user_id:owner,amount_cents:100,method:'cash'});
  const [confirm,cancel]=await Promise.all([post(owner,`/settlements/${s.body.data.id}/confirm`),post(member,`/settlements/${s.body.data.id}/cancel`)]);
  const [row]=await sql`SELECT status FROM settlements WHERE id=${s.body.data.id}`;
  if(confirm.status===200&&cancel.status===200){badRaces++;raceStates.push(row.status);}
 }
 record('S14','Confirm and cancel cannot both succeed on same state',{bothSucceeded:badRaces,trials:20,finalStates:raceStates},badRaces===0);
 const cancelled=await post(member,`/groups/${group}/settlements`,{to_user_id:owner,amount_cents:100,method:'cash'});
 await post(member,`/settlements/${cancelled.body.data.id}/cancel`);
 const disputed=await post(owner,`/settlements/${cancelled.body.data.id}/dispute`,{reason:'Audit'});
 const revived=await post(owner,`/settlements/${cancelled.body.data.id}/confirm`);
 record('S15','Cancelled settlement remains terminal (policy assumption)',{dispute:disputed.status,confirm:revived.status,status:revived.body.data?.status},revived.status===409);
 const request=await post(owner,`/groups/${group}/requests`,{activity_type:'badminton',title:'Audit Saturday',preferred_windows:[{start:daysFromNow(7),end:daysFromNow(7.1),preference:0}],headcount_requested:2,budget_per_head_cents:1500,needs_booking:false});
 const reqid=request.body.data.id;
 await sql`SELECT transition_request(${reqid}::uuid,'queued'::request_status,${owner}::uuid)`;
 await sql`SELECT transition_request(${reqid}::uuid,'under_review'::request_status,${admin}::uuid)`;
 await sql`SELECT transition_request(${reqid}::uuid,'quoted'::request_status,${admin}::uuid)`;
 await sql`INSERT INTO quotes(request_id,admin_id,status,venue_total_cents,platform_fee_cents,per_head_cents,total_cents,chosen_window,expires_at) VALUES(${reqid},${admin},'sent',200,0,100,200,'{}'::jsonb,NOW()-interval '1 hour')`;
 const stale=await post(owner,`/requests/${reqid}/accept-quote`);
 record('S16','Past-deadline quote cannot be accepted',{status:stale.status,requestStatus:stale.body.data?.status},stale.status===409);
 const burstEmail=`audit-burst-${owner}@example.invalid`;
 const burst=await Promise.all(Array.from({length:20},()=>post(null,'/auth/otp/request',{email:burstEmail})));
 record('S17','Email OTP burst respects email quota',{success:burst.filter(x=>x.status===200).length,limited:burst.filter(x=>x.status===429).length},burst.filter(x=>x.status===200).length<=3);
 const guest=await makeUser();
 const fresh=await Promise.all(Array.from({length:12},()=>post(guest,`/invites/${token}/accept`)));
 record('S18','Concurrent first acceptance has no server errors',{statuses:fresh.map(x=>x.status)},fresh.every(x=>x.status<500));
 for(let i=0;i<100;i++) await post(owner,`/groups/${group}/messages`,{body:`History audit ${i}`});
 await post(member,`/groups/${group}/messages`,{body:'Live polling audit original'});
 const exportData=await get(owner,'/me/export');
 record('S19','Export includes messages written by user',{keys:Object.keys(exportData.body.data||{})},Array.isArray(exportData.body.data?.messages));
 const archived=await post(owner,'/groups',{name:'Archived audit'});await post(owner,`/groups/${archived.body.data.id}/archive`);
 const archiveSend=await post(owner,`/groups/${archived.body.data.id}/messages`,{body:'Must reject'});
 record('S20','Archived group rejects new message',{status:archiveSend.status},archiveSend.status===403);
 writeFileSync('/private/tmp/wibez-main-stress-results.json',JSON.stringify(results,null,2));
 writeFileSync('/private/tmp/wibez-main-audit-fixtures.json',JSON.stringify({owner,member,outsider,admin,group,token,privatePost:privatePost.body.data.id,request:reqid,event:fullEvent.body.data.id},null,2));
 console.log('AUDIT_RESULTS '+JSON.stringify(results));
 await sql.end();
}
main().catch(async e=>{console.error('AUDIT_HARNESS_ERROR',e);await sql.end();process.exitCode=1});
