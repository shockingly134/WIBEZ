// Audit-only probes. These intentionally expose existing failures. Never use app data.
function assertAuditDatabase() {
 if (!/^postgresql:\/\/(?:127\.0\.0\.1|localhost):55432\/wibez_audit$/.test(process.env.DATABASE_URL ?? '')) throw new Error('Disposable audit DATABASE_URL required; refusing configured app database');
 if (process.env.RESEND_API_KEY || process.env.MAIL_FROM || process.env.SMTP_USER || process.env.SMTP_PASS || process.env.MAIL_PROVIDER) throw new Error('Disable outbound mail for audit');
}
import { readFileSync,writeFileSync } from 'node:fs';
import { makeUser,get,post,put } from '../../apps/api/src/__tests__/helpers.ts';
import { sql } from '../../apps/api/src/db.ts';
async function main(){
 assertAuditDatabase();
 const f=JSON.parse(readFileSync('/private/tmp/wibez-main-audit-fixtures.json','utf8'));const results:any[]=[];
 const key=`${f.group}-${f.owner}-${100}-${Date.now()}`;
 const settle=await post(f.member,`/groups/${f.group}/settlements`,{to_user_id:f.owner,amount_cents:100,method:'cash',idempotency_key:key});
 results.push({id:'S21',expected:'Mobile-generated settlement key accepted',actual:{keyLength:key.length,status:settle.status,error:settle.body.error?.code},verdict:settle.status===201?'PASS':'FAIL'});
 const blocked=await makeUser();await post(f.owner,'/blocks',{user_id:blocked});
 const accepted=await post(blocked,`/invites/${f.token}/accept`);
 results.push({id:'S22',expected:'Blocked outsider cannot join group with blocker (new intended rule)',actual:{status:accepted.status},verdict:accepted.status===403?'PASS':'FAIL'});
 const [thread]=await sql`SELECT id FROM threads WHERE group_id=${f.group}`;
 const sameTime='2030-01-01T00:00:00Z';
 await sql`INSERT INTO dev_messages(thread_id,author_id,body,created_at) SELECT ${thread.id}::uuid,${f.owner}::uuid,'Tied pagination '||i,${sameTime}::timestamptz FROM generate_series(1,10) i`;
 const page=await get(f.owner,`/groups/${f.group}/messages?limit=5`);
 const cursor=page.body.data[0].id;const older=await get(f.owner,`/groups/${f.group}/messages?limit=100&before=${cursor}`);
 results.push({id:'S23',expected:'Equal-time messages not skipped by paging',actual:{tiedOnPage1:page.body.data.filter((m:any)=>m.body.startsWith('Tied pagination')).length,tiedOnPage2:older.body.data.filter((m:any)=>m.body.startsWith('Tied pagination')).length},verdict:older.body.data.filter((m:any)=>m.body.startsWith('Tied pagination')).length===5?'PASS':'FAIL'});
 const archived=await post(f.owner,'/groups',{name:'Read-only archive audit'});await post(f.owner,`/groups/${archived.body.data.id}/archive`);
 const typing=await put(f.owner,`/groups/${archived.body.data.id}/typing`,{typing:true});
 results.push({id:'S24',expected:'Archive blocks new live activity (policy pending)',actual:{status:typing.status},verdict:typing.status===403?'PASS':'FAIL'});
 const adminMsg=await post(f.admin,`/groups/${f.group}/messages`,{body:'Nonmember platform admin message'});
 results.push({id:'S25',expected:'Nonmember admin read bypass does not allow chat writing (policy pending)',actual:{status:adminMsg.status},verdict:adminMsg.status===403?'PASS':'FAIL'});
 writeFileSync('/private/tmp/wibez-main-extra-stress-results.json',JSON.stringify(results,null,2));console.log('AUDIT_RESULTS '+JSON.stringify(results));await sql.end();
}
main().catch(async e=>{console.error(e);await sql.end();process.exitCode=1});
