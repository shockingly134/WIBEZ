import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { cleanupUsers, del, get, makeUser, patch, post, put } from "./helpers";
import { processAssistantCompletion, selectedGroupContext } from "../services/assistant";

let owner:string,friend:string,stranger:string,groupId:string,conversationId:string;
const nonceIds:string[]=[];
beforeAll(async()=>{
  owner=await makeUser();friend=await makeUser();stranger=await makeUser();
  const group=await post(owner,"/groups",{name:"Assistant security test"});groupId=group.body.data.id;
  // New groups start with the AI host off (0029); the owner turns it on, as in group settings.
  expect((await patch(owner,`/groups/${groupId}`,{host_enabled:true})).body.data.host_enabled).toBe(true);
  await sql`INSERT INTO group_members(group_id,user_id,role) VALUES(${groupId},${friend},'member')`;
  const conversation=await post(owner,"/assistant/conversations",{});conversationId=conversation.body.data.id;
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks();});
afterAll(async()=>{await sql`DELETE FROM durable_jobs WHERE kind LIKE 'assistant.%' AND payload->>'user_id'=ANY(${[owner,friend,stranger]}::text[])`;await cleanupUsers([owner,friend,stranger]);await sql.end();});
const actor=()=>({id:owner,role:"member" as const,firebase_uid:"",display_name:"Test User"});
describe("private assistant and explicit approvals",()=>{
  it("requires auth and isolates private conversation ownership",async()=>{
    expect((await get(null,"/assistant/overview")).status).toBe(401);
    expect((await get(stranger,`/assistant/conversations/${conversationId}/messages`)).status).toBe(404);
    expect((await post(stranger,`/assistant/conversations/${conversationId}/messages`,{content:"Read it"})).status).toBe(503);
    expect((await get(owner,"/assistant/overview")).body.data.balances).toEqual({owed_to_you_cents:0,you_owe_cents:0,pending_confirmation_cents:0});
  });
  it("keeps memory opt-in and deletion scoped to its owner",async()=>{
    expect((await post(owner,"/assistant/memory",{content:"I like hiking"})).status).toBe(409);
    await put(owner,"/assistant/settings",{memory_enabled:true});
    const saved=await post(owner,"/assistant/memory",{content:"I like hiking"});expect(saved.status).toBe(201);
    await del(stranger,`/assistant/memory/${saved.body.data.id}`);
    expect((await get(owner,"/assistant/memory")).body.data).toHaveLength(1);
    await del(owner,"/assistant/memory");expect((await get(owner,"/assistant/memory")).body.data).toHaveLength(0);
  });
  it("filters blocked authors, checks selected membership and group AI switch",async()=>{
    await post(owner,`/groups/${groupId}/messages`,{body:"Allowed fact"});
    await post(friend,`/groups/${groupId}/messages`,{body:"Blocked fact"});
    await sql`INSERT INTO blocks(blocker_id,blocked_id) VALUES(${owner},${friend})`;
    const context=await selectedGroupContext(actor(),[groupId]);expect(context[0]!.messages.map(m=>m.content)).toContain("Allowed fact");expect(context[0]!.messages.map(m=>m.content)).not.toContain("Blocked fact");
    await expect(selectedGroupContext({...actor(),id:stranger},[groupId])).rejects.toMatchObject({status:403});
    await sql`UPDATE groups SET host_enabled=false WHERE id=${groupId}`;
    await expect(selectedGroupContext(actor(),[groupId])).rejects.toMatchObject({code:"group_ai_disabled"});
    await sql`UPDATE groups SET host_enabled=true WHERE id=${groupId}`;
  });
  it("cannot execute unsupported tools or send a group draft before explicit approval",async()=>{
    expect((await post(owner,"/assistant/actions",{kind:"pay_someone",payload:{}})).status).toBe(400);
    expect((await post(stranger,"/assistant/actions",{kind:"group_message",payload:{group_id:groupId,body:"No"}})).status).toBe(403);
    const created=await post(owner,"/assistant/actions",{kind:"group_message",payload:{group_id:groupId,body:"Draft only"}});expect(created.status).toBe(201);
    const id=created.body.data.id;
    expect((await get(owner,`/groups/${groupId}/messages`)).body.data.some((m:{body:string})=>m.body==="Draft only")).toBe(false);
    expect((await post(stranger,`/assistant/actions/${id}/approve`,{revision:1})).status).toBe(404);
    const edited=await patch(owner,`/assistant/actions/${id}`,{revision:1,payload:{group_id:groupId,body:"Approved text"}});expect(edited.body.data.revision).toBe(2);
    expect((await post(owner,`/assistant/actions/${id}/approve`,{revision:1})).status).toBe(409);
    expect((await post(owner,`/assistant/actions/${id}/approve`,{revision:2})).status).toBe(200);
    await post(owner,`/assistant/actions/${id}/approve`,{revision:2});
    const [count]=await sql`SELECT count(*)::int AS n FROM dev_messages WHERE body='Approved text' AND author_id=${owner}`;expect(count!.n).toBe(1);
    const [audit]=await sql`SELECT host_state,dispatched_at FROM host_actions WHERE input->>'action_id'=${id}`;expect(audit!.host_state).toBe("completed");expect(audit!.dispatched_at).toBeTruthy();
  });
  it("rechecks group membership when approving a previously permitted draft",async()=>{
    const draft=await post(friend,"/assistant/actions",{kind:"group_message",payload:{group_id:groupId,body:"Removed member"}});
    await sql`UPDATE group_members SET left_at=now() WHERE group_id=${groupId} AND user_id=${friend}`;
    expect((await post(friend,`/assistant/actions/${draft.body.data.id}/approve`,{revision:1})).status).toBe(403);
    await sql`UPDATE group_members SET left_at=NULL WHERE group_id=${groupId} AND user_id=${friend}`;
  });
  it("expense suggestions require the existing review editor and never write money",async()=>{
    const [before]=await sql`SELECT count(*)::int AS n FROM expenses WHERE group_id=${groupId}`;
    const draft=await post(owner,"/assistant/actions",{kind:"expense_draft",payload:{group_id:groupId,description:"Dinner",total_cents:1234}});
    const approved=await post(owner,`/assistant/actions/${draft.body.data.id}/approve`,{revision:1});expect(approved.body.data.result.requires_expense_review).toBe(true);
    const [after]=await sql`SELECT count(*)::int AS n FROM expenses WHERE group_id=${groupId}`;expect(after!.n).toBe(before!.n);
  });
  it("creates draft plans without invented attendees and rejects stale or transferred organiser edits",async()=>{
    const draft=await post(owner,"/assistant/actions",{kind:"plan_create",payload:{group_id:groupId,plan:{activity_type:"walk",title:"AI draft walk",headcount_requested:2,needs_booking:false,preferred_windows:[{start:new Date(Date.now()+172800000).toISOString(),end:new Date(Date.now()+176400000).toISOString(),preference:1}]}}});
    const applied=await post(owner,`/assistant/actions/${draft.body.data.id}/approve`,{revision:1});expect(applied.status).toBe(200);const requestId=applied.body.data.result.request_id;
    const [plan]=await sql`SELECT status,headcount_confirmed FROM activity_requests WHERE id=${requestId}`;expect(plan!.status).toBe("draft");expect(plan!.headcount_confirmed).toBe(0);expect(await sql`SELECT 1 FROM request_votes WHERE request_id=${requestId}`).toHaveLength(0);
    const change=await post(owner,"/assistant/actions",{kind:"plan_update",payload:{request_id:requestId,plan:{title:"Changed draft"}}});expect(change.status).toBe(201);
    await sql`UPDATE activity_requests SET title='Edited elsewhere',updated_at=now()+interval '1 second' WHERE id=${requestId}`;
    const stale=await post(owner,`/assistant/actions/${change.body.data.id}/approve`,{revision:1});expect(stale.status).toBe(409);expect(stale.body.error.code).toBe("plan_changed");
    await sql`UPDATE activity_requests SET organiser_id=${friend},updated_at=now()+interval '2 seconds' WHERE id=${requestId}`;
    expect((await post(owner,"/assistant/actions",{kind:"plan_update",payload:{request_id:requestId,plan:{title:"Old organiser"}}})).status).toBe(403);
    expect((await post(friend,"/assistant/actions",{kind:"plan_update",payload:{request_id:requestId,plan:{title:"New organiser"}}})).status).toBe(201);
  });
  it("queues generation atomically, deduplicates retries and rejects a nonce reused for another prompt",async()=>{
    vi.stubEnv("NEBIUS_API_KEY","test-key");vi.stubEnv("NEBIUS_MODEL","nvidia/test-model");
    const client_nonce=randomUUID();nonceIds.push(client_nonce);
    const body={content:"Help plan a walk",group_ids:[groupId],client_nonce};
    const send=await post(owner,`/assistant/conversations/${conversationId}/messages`,body);expect(send.status).toBe(200);expect(send.body.data.generating).toBe(true);
    await post(owner,`/assistant/conversations/${conversationId}/messages`,body);
    expect((await post(owner,`/assistant/conversations/${conversationId}/messages`,{...body,content:"Other content"})).status).toBe(409);
    const [message]=await sql`SELECT id FROM assistant_messages WHERE conversation_id=${conversationId} AND client_nonce=${client_nonce}`;
    const jobs=await sql`SELECT * FROM durable_jobs WHERE payload->>'message_id'=${message!.id}`;expect(jobs).toHaveLength(1);
    const fakeFetch=vi.fn(async()=>Response.json({choices:[{message:{content:JSON.stringify({content:"Let's draft a walk together.",reference_ids:[groupId],actions:[{kind:"group_message",payload:{group_id:groupId,body:"Would everyone like a walk?"}},{kind:"plan_update",payload:{request_id:randomUUID(),plan:{title:"Invalid target"}}}]})}}]}));vi.stubGlobal("fetch",fakeFetch);
    const job=jobs[0]!;await processAssistantCompletion({id:job.id,kind:job.kind,payload:job.payload,idempotencyKey:job.idempotency_key,attempt:1});
    await processAssistantCompletion({id:job.id,kind:job.kind,payload:job.payload,idempotencyKey:job.idempotency_key,attempt:1});
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const thread=await get(owner,`/assistant/conversations/${conversationId}/messages`);expect(thread.body.data.generating).toBe(false);expect(thread.body.data.messages).toHaveLength(2);expect(thread.body.data.actions.filter((a:{status:string})=>a.status==="draft")).toHaveLength(1);
    expect((await post(owner,`/assistant/conversations/${conversationId}/messages`,body)).body.data.messages).toHaveLength(2);
  });
  it("rechecks selected chat authorisation inside the worker after queueing",async()=>{
    vi.stubEnv("NEBIUS_API_KEY","test-key");vi.stubEnv("NEBIUS_MODEL","nvidia/test-model");
    const response=await post(friend,"/assistant/conversations",{});const id=response.body.data.id;
    await post(friend,`/assistant/conversations/${id}/messages`,{content:"Summarise",group_ids:[groupId],client_nonce:randomUUID()});
    const [job]=await sql`SELECT * FROM durable_jobs WHERE payload->>'user_id'=${friend} AND kind='assistant.complete' ORDER BY created_at DESC LIMIT 1`;
    await sql`UPDATE group_members SET left_at=now() WHERE group_id=${groupId} AND user_id=${friend}`;
    const fakeFetch=vi.fn();vi.stubGlobal("fetch",fakeFetch);
    await processAssistantCompletion({id:job!.id,kind:job!.kind,payload:job!.payload,idempotencyKey:job!.idempotency_key,attempt:1});expect(fakeFetch).not.toHaveBeenCalled();
    const thread=await get(friend,`/assistant/conversations/${id}/messages`);expect(thread.body.data.generating).toBe(false);expect(thread.body.data.generation_error).toBeTruthy();
  });
  describe("group context notice",()=>{
    const reply=()=>Response.json({choices:[{message:{content:JSON.stringify({content:"Ok.",reference_ids:[],actions:[]})}}]});
    const notices=(g:string,run?:string)=>sql`SELECT m.body,m.kind,m.author_id FROM dev_messages m JOIN threads t ON t.id=m.thread_id WHERE t.group_id=${g}::uuid AND m.meta->>'assistant_context_notice'='true' AND (${run??null}::text IS NULL OR m.meta->>'run_id'=${run??null}) ORDER BY m.created_at`;
    async function queue(user:string,groupIds:string[]){
      const conv=(await post(user,"/assistant/conversations",{})).body.data.id;
      await post(user,`/assistant/conversations/${conv}/messages`,{content:"Summarise",group_ids:groupIds,client_nonce:randomUUID()});
      const [job]=await sql`SELECT * FROM durable_jobs WHERE payload->>'user_id'=${user} AND kind='assistant.complete' ORDER BY created_at DESC LIMIT 1`;
      return {id:job!.id as string,kind:job!.kind as string,payload:job!.payload,idempotencyKey:job!.idempotency_key as string,run:(job!.payload as {message_id:string}).message_id};
    }
    it("posts exactly one system notice before the provider call, and not again on retry",async()=>{
      vi.stubEnv("NEBIUS_API_KEY","test-key");vi.stubEnv("NEBIUS_MODEL","nvidia/test-model");
      const [u]=await sql`SELECT display_name FROM users WHERE id=${owner}`;
      const {run,...job}=await queue(owner,[groupId]);
      let seenAtFetch=-1;
      const fakeFetch=vi.fn(async()=>{seenAtFetch=(await notices(groupId,run)).length;throw new Error("provider down");});vi.stubGlobal("fetch",fakeFetch);
      await processAssistantCompletion({...job,attempt:1}).catch(()=>undefined);
      expect(seenAtFetch).toBe(1);
      const rows=await notices(groupId,run);expect(rows).toHaveLength(1);
      expect(rows[0]!.kind).toBe("system");expect(rows[0]!.author_id).toBe(owner);
      expect(rows[0]!.body).toBe(`${u!.display_name} shared recent messages from this chat with the W assistant.`);
      await sql`UPDATE assistant_messages SET generation_status='pending',generation_error=NULL WHERE id=${run}`;
      vi.stubGlobal("fetch",vi.fn(async()=>reply()));
      await processAssistantCompletion({...job,attempt:2});
      expect(await notices(groupId,run)).toHaveLength(1);
      await sql`UPDATE group_members SET left_at=NULL WHERE group_id=${groupId} AND user_id=${friend}`;
      await sql`DELETE FROM blocks WHERE blocker_id=${owner} AND blocked_id=${friend}`;
      const visible=(await get(friend,`/groups/${groupId}/messages`)).body.data as {kind:string;meta:{run_id?:string}}[];
      expect(visible.filter(m=>m.kind==="system"&&m.meta?.run_id===run)).toHaveLength(1);
    });
    it("posts nothing when no group chat is included, and nothing is visible to another group",async()=>{
      vi.stubEnv("NEBIUS_API_KEY","test-key");vi.stubEnv("NEBIUS_MODEL","nvidia/test-model");
      const other=(await post(stranger,"/groups",{name:"Elsewhere"})).body.data.id as string;
      const before=(await notices(groupId)).length;
      const {run,...job}=await queue(owner,[]);vi.stubGlobal("fetch",vi.fn(async()=>reply()));
      await processAssistantCompletion({...job,attempt:1});
      expect((await notices(groupId)).length).toBe(before);
      expect(await notices(other)).toHaveLength(0);
      expect((await get(stranger,`/groups/${groupId}/messages`)).status).toBe(403);
      expect(run).toBeTruthy();
    });
    it("posts no notice when the group has AI turned off",async()=>{
      vi.stubEnv("NEBIUS_API_KEY","test-key");vi.stubEnv("NEBIUS_MODEL","nvidia/test-model");
      const off=(await post(owner,"/groups",{name:"AI off"})).body.data.id as string;
      const {run,...job}=await queue(owner,[off]);
      await sql`UPDATE groups SET host_enabled=false WHERE id=${off}`;
      const fakeFetch=vi.fn();vi.stubGlobal("fetch",fakeFetch);
      await processAssistantCompletion({...job,attempt:1});
      expect(fakeFetch).not.toHaveBeenCalled();expect(await notices(off,run)).toHaveLength(0);
    });
  });
});
