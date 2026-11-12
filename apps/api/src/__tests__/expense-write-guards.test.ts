import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, makeUser, post } from "./helpers";

let owner:string,member:string,admin:string;
beforeAll(async()=>{owner=await makeUser();member=await makeUser();admin=await makeUser({role:"admin"});});
afterAll(async()=>{await cleanupUsers([owner,member,admin]);await sql.end();});
async function fixture(){
  const result=await post(owner,"/groups",{name:"Ledger write guard"});const group=result.body.data.id;
  await sql`INSERT INTO group_members(group_id,user_id,role) VALUES(${group},${member},'member')`;
  const expense=await post(member,`/groups/${group}/expenses`,{description:"Original",total_cents:1000,split:{mode:"equal",participants:[owner,member]}});
  expect(expense.status).toBe(201);return {group,expense:expense.body.data.id};
}
const revision=()=>({description:"Correction",total_cents:1200,paid_by:owner,split:{mode:"equal",participants:[owner]}});
describe("legacy expense mutation guards",()=>{
  it("a departed creator retains the ledger but cannot revise or void it",async()=>{
    const {group,expense}=await fixture();await sql`UPDATE group_members SET left_at=now() WHERE group_id=${group} AND user_id=${member}`;
    expect((await post(member,`/expenses/${expense}/revise`,revision())).status).toBe(403);
    expect((await post(member,`/expenses/${expense}/void`)).status).toBe(403);
    const [original]=await sql`SELECT voided_at FROM expenses WHERE id=${expense}`;expect(original!.voided_at).toBeNull();
  });
  it("archived groups are read-only for member corrections and removal",async()=>{
    const {group,expense}=await fixture();await sql`UPDATE groups SET archived_at=now() WHERE id=${group}`;
    expect((await post(owner,`/expenses/${expense}/revise`,revision())).body.error.code).toBe("group_archived");
    expect((await post(owner,`/expenses/${expense}/void`)).body.error.code).toBe("group_archived");
  });
  it("rechecks active actor membership after a concurrent departure wins its row lock",async()=>{
    const {group}=await fixture();let sending:ReturnType<typeof post>|undefined;
    await sql.begin(async(tx)=>{
      const [connection]=await tx`SELECT pg_backend_pid() AS pid`;
      await tx`SELECT user_id FROM group_members WHERE group_id=${group} AND user_id=${member} FOR UPDATE`;
      sending=post(member,`/groups/${group}/expenses`,{description:"Race attempt",total_cents:1100,paid_by:owner,split:{mode:"equal",participants:[owner]}});
      let blocked=false;
      for(let i=0;i<30;i++){
        const [waiting]=await sql`SELECT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE ${connection!.pid}=ANY(pg_blocking_pids(a.pid))) AS blocked`;
        if(waiting!.blocked){blocked=true;break;}
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      expect(blocked).toBe(true);
      await tx`UPDATE group_members SET left_at=now() WHERE group_id=${group} AND user_id=${member}`;
    });
    expect((await sending!).status).toBe(403);
    expect(await sql`SELECT id FROM expenses WHERE group_id=${group} AND description='Race attempt'`).toHaveLength(0);
  });
  it("records an explicit platform administrator intervention in correction history",async()=>{
    const {expense}=await fixture();expect((await post(admin,`/expenses/${expense}/void`)).status).toBe(200);
    const [history]=await sql`SELECT actor_id,reason FROM wallet_correction_history WHERE expense_id=${expense}`;
    expect(history!.actor_id).toBe(admin);expect(history!.reason).toContain("Platform administrator");
  });
});
