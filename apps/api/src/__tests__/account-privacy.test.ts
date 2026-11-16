import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { cleanupUsers, del, get, makeUser, post } from "./helpers";
import { encryptIntegrationSecret } from "../services/calendar";

const created:string[]=[];
async function user(){const id=await makeUser();created.push(id);return id;}
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
afterAll(async()=>{await cleanupUsers(created);await sql.end();});
describe("account deletion private data",()=>{
  it("purges private working data and credentials despite Google failure, while preserving ledger and audit rows",async()=>{
    const owner=await user(),doomed=await user();
    const group=(await post(owner,"/groups",{name:"Privacy ledger survives"})).body.data.id;
    await sql`INSERT INTO group_members(group_id,user_id,role) VALUES(${group},${doomed},'member')`;
    await sql`UPDATE users SET email=${`private-${doomed}@wibez.test`},firebase_uid=NULL,email_verified_at=now(),password_hash='unneeded-test-hash' WHERE id=${doomed}`;
    const bill=await post(doomed,`/groups/${group}/expenses`,{description:"Balanced personal purchase",total_cents:1000,split:{mode:"equal",participants:[doomed]}});expect(bill.status).toBe(201);const expenseId=bill.body.data.id;
    const [conversation]=await sql`INSERT INTO assistant_conversations(user_id,title) VALUES(${doomed},'Private plan') RETURNING id`;
    const [message]=await sql`INSERT INTO assistant_messages(conversation_id,role,content) VALUES(${conversation!.id},'user','Private context') RETURNING id`;
    await sql`INSERT INTO assistant_memory(user_id,content) VALUES(${doomed},'Private preference')`;
    await sql`INSERT INTO assistant_settings(user_id,memory_enabled) VALUES(${doomed},true)`;
    await sql`INSERT INTO assistant_actions(user_id,kind,payload) VALUES(${doomed},'expense_draft','{}')`;
    vi.stubEnv("INTEGRATION_ENCRYPTION_KEY","2".repeat(64));vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID","private-test-client");vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET","private-test-secret");vi.stubEnv("GOOGLE_CALENDAR_REDIRECT_URI","http://localhost:3001/integrations/google/callback");
    await sql`INSERT INTO calendar_connections(user_id,refresh_token_cipher,scopes) VALUES(${doomed},${encryptIntegrationSecret('secret-refresh',doomed)},'test')`;
    await sql`INSERT INTO calendar_oauth_states(state_hash,user_id,verifier_cipher,expires_at) VALUES(${randomUUID()},${doomed},'private-verifier',now()+interval '5 minutes')`;
    const [notification]=await sql`INSERT INTO notifications(user_id,category,title,body,dedupe_key) VALUES(${doomed},'assistant','Private notification','Private body',${randomUUID()}) RETURNING id`;
    await sql`INSERT INTO notification_settings(user_id,settings) VALUES(${doomed},'{}')`;
    await sql`INSERT INTO push_devices(user_id,installation_id,token,platform) VALUES(${doomed},${randomUUID()},${`ExpoPushToken[${randomUUID()}]`},'ios')`;
    await sql`INSERT INTO notification_daily_usage(user_id,day,proactive_count) VALUES(${doomed},current_date,1)`;
    await sql`INSERT INTO durable_jobs(kind,idempotency_key,payload) VALUES('assistant.complete',${randomUUID()},${JSON.stringify({user_id:doomed,message_id:message!.id})})`;
    await sql`INSERT INTO durable_jobs(kind,idempotency_key,payload) VALUES('notification.deliver',${randomUUID()},${JSON.stringify({notificationId:notification!.id})})`;
    const [receipt]=await sql`INSERT INTO wallet_receipts(user_id,mime_type,image_bytes) VALUES(${doomed},'image/png',${Buffer.from('private-receipt')}) RETURNING id`;
    // Creating an expense now writes its wallet detail row, so attach the receipt to that row.
    await sql`INSERT INTO wallet_expense_details(expense_id,receipt_id) VALUES(${expenseId},${receipt!.id})
      ON CONFLICT (expense_id) DO UPDATE SET receipt_id=EXCLUDED.receipt_id`;
    await sql`INSERT INTO wallet_receipt_usage(user_id,day,uploads) VALUES(${doomed},current_date,1)`;
    await sql`INSERT INTO wallet_drafts(user_id,label,expense) VALUES(${doomed},'Private draft','{}')`;
    await sql`INSERT INTO wallet_recurring(user_id,label,cadence,next_at,expense) VALUES(${doomed},'Private recurring','monthly',now(),'{}')`;
    await sql`INSERT INTO wallet_imports(user_id,group_id,participant_ids,rows) VALUES(${doomed},${group},'[]','[]')`;
    await sql`INSERT INTO host_actions(group_id,tool,input,host_state) VALUES(${group},'privacy-test',${JSON.stringify({actor_id:doomed})},'completed')`;
    const revoke=vi.fn(async()=>{throw new Error('Google unavailable');});vi.stubGlobal("fetch",revoke);
    const deleted=await del(doomed,"/me");expect(deleted.status).toBe(200);expect(revoke).toHaveBeenCalledTimes(1);
    const tables=['assistant_conversations','assistant_memory','assistant_actions','assistant_settings','calendar_connections','calendar_oauth_states','notifications','notification_settings','push_devices','notification_daily_usage','wallet_receipts','wallet_receipt_usage','wallet_drafts','wallet_recurring','wallet_imports'];
    for(const table of tables)expect(await sql`SELECT 1 FROM ${sql(table)} WHERE user_id=${doomed}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM assistant_messages WHERE id=${message!.id}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM durable_jobs WHERE payload->>'user_id'=${doomed} OR payload->>'notificationId'=${notification!.id}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM expenses WHERE id=${expenseId}`).toHaveLength(1);expect(await sql`SELECT 1 FROM expense_shares WHERE expense_id=${expenseId}`).toHaveLength(1);expect(await sql`SELECT 1 FROM host_actions WHERE group_id=${group} AND tool='privacy-test'`).toHaveLength(1);
    const [detail]=await sql`SELECT receipt_id FROM wallet_expense_details WHERE expense_id=${expenseId}`;expect(detail!.receipt_id).toBeNull();
    const [account]=await sql`SELECT email,password_hash,firebase_uid,deleted_at FROM users WHERE id=${doomed}`;expect(account!.deleted_at).toBeTruthy();expect(account!.email).toBeNull();expect(account!.password_hash).toBeNull();expect(account!.firebase_uid).toBeNull();expect((await get(doomed,"/assistant/overview")).status).toBe(401);
  });
  it("requires pending claims to be resolved before deletion and blocks new claims to a deleted participant",async()=>{
    const owner=await user(),doomed=await user();const group=(await post(owner,"/groups",{name:"Pending payment privacy"})).body.data.id;
    await sql`INSERT INTO group_members(group_id,user_id,role) VALUES(${group},${doomed},'member')`;
    await post(doomed,`/groups/${group}/expenses`,{description:"Balanced personal purchase",total_cents:100,split:{mode:"equal",participants:[doomed]}});
    const claim=await post(owner,`/groups/${group}/settlements`,{to_user_id:doomed,amount_cents:100,idempotency_key:randomUUID()});expect(claim.status).toBe(201);
    const refused=await del(doomed,"/me");expect(refused.status).toBe(403);expect(refused.body.error.code).toBe("has_pending_settlements");
    await post(owner,`/settlements/${claim.body.data.id}/cancel`);
    expect((await del(doomed,"/me")).status).toBe(200);
    const late=await post(owner,`/groups/${group}/settlements`,{to_user_id:doomed,amount_cents:100,idempotency_key:randomUUID()});expect(late.status).toBe(403);expect(late.body.error.code).toBe("account_unavailable");
  });
  it("a request already in flight cannot recreate private records after deletion wins the account lock",async()=>{
    const doomed=await user();let inserting:Promise<unknown>|undefined;
    await sql.begin(async(tx)=>{
      const [connection]=await tx`SELECT pg_backend_pid() AS pid`;await tx`SELECT id FROM users WHERE id=${doomed} FOR UPDATE`;
      inserting=sql`INSERT INTO assistant_conversations(user_id,title) VALUES(${doomed},'Stale request')`.then((value)=>({value}),(error)=>({error}));
      let blocked=false;for(let i=0;i<30;i++){const [waiting]=await sql`SELECT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE ${connection!.pid}=ANY(pg_blocking_pids(a.pid))) AS blocked`;if(waiting!.blocked){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}expect(blocked).toBe(true);
      await tx`UPDATE users SET deleted_at=now() WHERE id=${doomed}`;
    });
    const result=await inserting! as {error?:{code:string}};expect(result.error?.code).toBe('P0022');expect(await sql`SELECT 1 FROM assistant_conversations WHERE user_id=${doomed}`).toHaveLength(0);
  });
});
