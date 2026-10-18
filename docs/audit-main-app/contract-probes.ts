// Audit-only probes. These intentionally expose existing failures. Never use app data.
function assertAuditDatabase() {
 if (!/^postgresql:\/\/(?:127\.0\.0\.1|localhost):55432\/wibez_audit$/.test(process.env.DATABASE_URL ?? '')) throw new Error('Disposable audit DATABASE_URL required; refusing configured app database');
 if (process.env.RESEND_API_KEY || process.env.MAIL_FROM || process.env.SMTP_USER || process.env.SMTP_PASS || process.env.MAIL_PROVIDER) throw new Error('Disable outbound mail for audit');
}
import {readFileSync,writeFileSync} from 'node:fs';
import {get} from '../../apps/api/src/__tests__/helpers.ts';
import {sql} from '../../apps/api/src/db.ts';
async function main(){
 assertAuditDatabase();
 const f=JSON.parse(readFileSync('/private/tmp/wibez-main-audit-fixtures.json','utf8'));
 const response=await get(f.owner,`/posts/${f.event}`);const p=response.body.data;
 const required=['author_name','author_avatar','group_name','like_count','liked_by_me'];const missing=required.filter(k=>!(k in p));
 const results=[{id:'S31',expected:'Post detail supplies the declared client display contract',actual:{status:response.status,missing},verdict:missing.length?'FAIL':'PASS'}];
 writeFileSync('/private/tmp/wibez-main-contract-stress-results.json',JSON.stringify(results,null,2));console.log('AUDIT_RESULTS '+JSON.stringify(results));await sql.end();
}
main().catch(async e=>{console.error(e);await sql.end();process.exitCode=1});
