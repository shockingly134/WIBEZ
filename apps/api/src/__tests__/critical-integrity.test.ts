import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { sql } from "../db";
import { expireStaleQuotes } from "../services/expiry";
import { toExpenseError } from "../services/expenses";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";
let owner: string, member: string, outsider: string, admin: string, group: string;
const users: string[] = [];
beforeAll(async () => {
  owner=await makeUser(); member=await makeUser(); outsider=await makeUser(); admin=await makeUser({role:"admin"});
  users.push(owner,member,outsider,admin);
  const g=await post(owner,"/groups",{name:"Critical regression"}); group=g.body.data.id;
  await post(member,`/invites/${g.body.data.invite.token}/accept`);
});
afterAll(async()=>{ await sql`DELETE FROM posts WHERE author_id = ANY(${users}::uuid[])`; await cleanupUsers(users); await sql.end(); });
const bill=()=>({description:"Court",total_cents:1000,split:{mode:"equal",participants:[owner,member]}});
const settle=async()=> (await post(member,`/groups/${group}/settlements`,{to_user_id:owner,amount_cents:500})).body.data;
async function quoted() {
  const r=await post(owner,`/groups/${group}/requests`,{activity_type:"badminton",title:"Court",preferred_windows:[{start:daysFromNow(7),end:daysFromNow(7.1),preference:0}],headcount_requested:2,venue_preference:"Integrity Court"});
  const id=r.body.data.id;
  await put(owner,`/requests/${id}/vote`,{vote:"in"}); await put(member,`/requests/${id}/vote`,{vote:"in"});
  expect((await post(owner,`/requests/${id}/decide`,{window_index:0,headcount:2})).status).toBe(200);
  const body={line_items:[{label:"Court",qty:1,unit_cents:1000}]};
  const q=await quotePlan(owner,admin,id,body); expect(q.status).toBe(201);
  return {id,body};
}
describe("critical integrity regressions",()=>{
 it("private details and interactions reject an outsider; member detail has complete author contract",async()=>{
  const p=(await post(owner,"/posts",{kind:"recap",group_id:group,visibility:"groups",caption:"Private"})).body.data.id;
  expect((await get(outsider,`/posts/${p}`)).status).toBe(404);
  expect((await post(outsider,`/posts/${p}/comments`,{body:"intrusion"})).status).toBe(404);
  expect((await post(outsider,`/posts/${p}/like`)).status).toBe(404);
  const detail=await get(member,`/posts/${p}`); expect(detail.status).toBe(200);
  expect(detail.body.data.author_name).toBe("Test User"); expect(detail.body.data.like_count).toBe(0); expect(detail.body.data.liked_by_me).toBe(false);
 });
 it("converts an event exactly once across eight concurrent calls",async()=>{
  const p=(await post(owner,"/posts",{kind:"open_event",caption:"Once",event_at:daysFromNow(5),capacity:3})).body.data.id;
  await put(member,`/posts/${p}/interest`,{status:"joined"});
  const result=await Promise.all(Array.from({length:8},()=>post(owner,`/posts/${p}/convert`)));
  expect(result.filter(x=>x.status===201)).toHaveLength(1); expect(result.filter(x=>x.status===409)).toHaveLength(7);
 });
 it("creates exactly one atomic correction and rejects cross-group request association",async()=>{
  const original=(await post(owner,`/groups/${group}/expenses`,bill())).body.data.id;
  const result=await Promise.all(Array.from({length:8},()=>post(owner,`/expenses/${original}/revise`,bill())));
  expect(result.filter(x=>x.status===201)).toHaveLength(1); expect(result.filter(x=>x.status===409)).toHaveLength(7);
  const rows=await sql`SELECT * FROM expenses WHERE supersedes=${original}`; expect(rows).toHaveLength(1);
  expect((await sql`SELECT voided_at FROM expenses WHERE id=${original}`)[0]!.voided_at).not.toBeNull();
  const other=(await post(outsider,"/groups",{name:"Other"})).body.data.id;
  const req=(await post(outsider,`/groups/${other}/requests`,{activity_type:"badminton",title:"Other plan",preferred_windows:[{start:daysFromNow(5),end:daysFromNow(5.1),preference:0}],headcount_requested:2})).body.data.id;
  expect((await post(owner,`/expenses/${rows[0]!.id}/revise`,{...bill(),request_id:req})).status).toBe(400);
 });
 it("confirm versus cancel has one winner and cancelled remains terminal",async()=>{
  for(let i=0;i<10;i++) {
   const s=await settle(); const result=await Promise.all([post(owner,`/settlements/${s.id}/confirm`),post(member,`/settlements/${s.id}/cancel`)]);
   expect(result.filter(x=>x.status===200)).toHaveLength(1); expect(result.filter(x=>x.status===409)).toHaveLength(1);
  }
  const s=await settle(); await post(member,`/settlements/${s.id}/cancel`);
  expect((await post(owner,`/settlements/${s.id}/dispute`,{})).status).toBe(409);
  expect((await post(owner,`/settlements/${s.id}/confirm`)).status).toBe(409);
  await expect(sql`UPDATE settlements SET status='confirmed' WHERE id=${s.id}`).rejects.toMatchObject({code:"P0012"});
 });
 it("idempotent retries return one complete row and cannot reuse another payer's intent",async()=>{
  const body={to_user_id:owner,amount_cents:500,idempotency_key:crypto.randomUUID()};
  const result=await Promise.all(Array.from({length:8},()=>post(member,`/groups/${group}/settlements`,body)));
  expect(new Set(result.map(x=>x.body.data.id)).size).toBe(1); expect(result.every(x=>x.body.data.reference?.startsWith("SPLIT-"))).toBe(true);
  expect((await post(member,`/groups/${group}/settlements`,{...body,amount_cents:600})).status).toBe(409);
  expect((await post(owner,`/groups/${group}/settlements`,{...body,to_user_id:member})).status).toBe(409);
 });
 it("rejects overdue quotes without depending on cron",async()=>{
  const {id}=await quoted(); await sql`UPDATE quotes SET expires_at=NOW()-interval '1 hour' WHERE request_id=${id}`;
  const result=await post(owner,`/requests/${id}/accept-quote`); expect(result.status).toBe(409); expect(result.body.error.code).toBe("quote_expired");
 });
 it("acceptance and requote serialize without splitting request/quote state",async()=>{
  const {id,body}=await quoted(); const result=await Promise.all([post(owner,`/requests/${id}/accept-quote`),quotePlan(owner,admin,id,body)]);
  expect(result[0]!.status).toBe(200); expect([201,409]).toContain(result[1]!.status);
  const qs=await sql`SELECT status FROM quotes WHERE request_id=${id}`;
  expect(qs.filter(q=>q.status==="accepted")).toHaveLength(1); expect(qs.filter(q=>q.status==="sent")).toHaveLength(0);
 });
 it("expiry does not change accepted quote state under concurrent execution",async()=>{
  const {id}=await quoted(); const result=await Promise.all([post(owner,`/requests/${id}/accept-quote`),expireStaleQuotes()]);
  expect(result[0].status).toBe(200); expect((await sql`SELECT status FROM activity_requests WHERE id=${id}`)[0]!.status).toBe("accepted");
 });
 it("returns a safe message for unexpected database errors",()=>{
  const log=vi.spyOn(console,"error").mockImplementation(()=>{});
  try {
   expect(toExpenseError(new Error("postgres credentials secret" )).message).not.toContain("secret");
   expect(log).toHaveBeenCalledWith("Expense write failed",{code:"unhandled"});
  } finally { log.mockRestore(); }
 });
});
