// Audit-only probes. These intentionally expose existing failures. Never use app data.
function assertAuditDatabase() {
 if (!/^postgresql:\/\/(?:127\.0\.0\.1|localhost):55432\/wibez_audit$/.test(process.env.DATABASE_URL ?? '')) throw new Error('Disposable audit DATABASE_URL required; refusing configured app database');
 if (process.env.RESEND_API_KEY || process.env.MAIL_FROM || process.env.SMTP_USER || process.env.SMTP_PASS || process.env.MAIL_PROVIDER) throw new Error('Disable outbound mail for audit');
}
import {readFileSync,writeFileSync} from 'node:fs';
import {makeUser,get,post,put,daysFromNow} from '../../apps/api/src/__tests__/helpers.ts';
import {sql} from '../../apps/api/src/db.ts';
async function main(){
 assertAuditDatabase();
 const f=JSON.parse(readFileSync('/private/tmp/wibez-main-audit-fixtures.json','utf8'));const results:any[]=[];
 await sql`CREATE OR REPLACE FUNCTION audit_reject_thread() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit injected thread failure'; END $$`;
 await sql`CREATE TRIGGER audit_fail_thread BEFORE INSERT ON threads FOR EACH ROW EXECUTE FUNCTION audit_reject_thread()`;
 let create:any;
 try{create=await post(f.owner,'/groups',{name:'Injected failure audit'});}finally{await sql`DROP TRIGGER audit_fail_thread ON threads`;await sql`DROP FUNCTION audit_reject_thread()`;}
 const orphans=await sql`SELECT g.id FROM groups g LEFT JOIN threads t ON t.group_id=g.id WHERE g.name='Injected failure audit' AND t.id IS NULL`;
 results.push({id:'S26',expected:'Failed group creation rolls back whole group',actual:{status:create.status,orphanGroups:orphans.length},verdict:orphans.length===0?'PASS':'FAIL'});
 const fresh=await makeUser();
 const reports=await Promise.all(Array.from({length:10},()=>post(f.owner,'/reports',{reported_user_id:fresh,reason:'spam'})));
 results.push({id:'S27',expected:'One open report per pair even under concurrency',actual:{created:reports.filter(r=>r.status===201).length},verdict:reports.filter(r=>r.status===201).length===1?'PASS':'FAIL'});
 const fractional=await get(f.owner,`/groups/${f.group}/messages?limit=1.5`);
 results.push({id:'S28',expected:'Fractional page limit rejected as 400',actual:{status:fractional.status,error:fractional.body.error?.code},verdict:fractional.status===400?'PASS':'FAIL'});
 const g=await post(f.owner,'/groups',{name:'Last seat invite audit'});const tok=g.body.data.invite.token;
 await sql`UPDATE group_invites SET max_uses=1 WHERE token=${tok}`;
 const users=await Promise.all(Array.from({length:12},()=>makeUser()));
 const join=await Promise.all(users.map(u=>post(u,`/invites/${tok}/accept`)));
 results.push({id:'S29',expected:'Exactly one member consumes last invite use',actual:{created:join.filter(r=>r.status===201).length,failed:join.filter(r=>r.status>=400).length},verdict:join.filter(r=>r.status===201).length===1?'PASS':'FAIL'});
 const req=await post(f.owner,`/groups/${f.group}/requests`,{activity_type:'dining',title:'Explicit consent audit',preferred_windows:[{start:daysFromNow(8),end:daysFromNow(8.1),preference:0}],headcount_requested:4,needs_booking:false});
 const before=await sql`SELECT count(*)::int AS n FROM request_votes WHERE request_id=${req.body.data.id}`;
 const decision=await post(f.owner,`/requests/${req.body.data.id}/decide`);
 const after=await sql`SELECT count(*)::int AS n FROM request_votes WHERE request_id=${req.body.data.id} AND vote='in'`;
 results.push({id:'S30',expected:'Organiser cannot invent attendees without yes votes (new approved rule)',actual:{before:before[0].n,after:after[0].n,status:decision.status},verdict:after[0].n===before[0].n?'PASS':'FAIL'});
 writeFileSync('/private/tmp/wibez-main-fault-stress-results.json',JSON.stringify(results,null,2));console.log('AUDIT_RESULTS '+JSON.stringify(results));await sql.end();
}
main().catch(async e=>{console.error(e);await sql.end();process.exitCode=1});
