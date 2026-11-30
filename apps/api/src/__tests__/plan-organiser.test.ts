import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, makeUser, post, put } from "./helpers";

let owner: string, creator: string, member: string, outsider: string, groupId: string;
const users: string[] = [];
beforeAll(async () => {
  owner = await makeUser(); creator = await makeUser(); member = await makeUser(); outsider = await makeUser(); users.push(owner, creator, member, outsider);
  const group = (await post(owner, "/groups", { name: "Independent organisers" })).body.data; groupId = group.id;
  for (const person of [creator, member]) await post(person, `/invites/${group.invite.token}/accept`);
});
afterAll(async () => {
  await sql`DELETE FROM plan_organiser_transfers WHERE actor_id=ANY(${users}::uuid[]) OR next_id=ANY(${users}::uuid[])`;
  await cleanupUsers(users); await sql.end();
});
async function newPlan() {
  const response = await post(creator, `/groups/${groupId}/requests`, {
    activity_type: "food", title: "Dinner with friends", headcount_requested: 3, budget_per_head_cents: 2000, needs_booking: false,
    preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }, { start: daysFromNow(8), end: daysFromNow(8.1), preference: 1 }],
  });
  expect(response.status).toBe(201); return response.body.data;
}
describe("independent plan organisers and explicit attendance", () => {
  it("assigns the creator and allows that ordinary member to finalise", async () => {
    const plan = await newPlan(); expect(plan.organiser_id).toBe(creator);
    await put(creator, `/requests/${plan.id}/vote`, { vote: "in" });
    const result = await post(creator, `/requests/${plan.id}/decide`, { window_index: 1, headcount: 3 });
    expect(result.status).toBe(200); expect(result.body.data.request.status).toBe("self_serve");
    expect(result.body.data.request.preferred_windows).toEqual(plan.preferred_windows);
    expect(result.body.data.request.selected_window_index).toBe(1);
  });
  it("counts only explicit yes and leaves silent, maybe and no votes unchanged", async () => {
    const plan = await newPlan();
    await put(creator, `/requests/${plan.id}/vote`, { vote: "in" });
    await put(member, `/requests/${plan.id}/vote`, { vote: "maybe" });
    const response = await post(creator, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 });
    expect(response.status).toBe(200); expect(response.body.data.request.headcount_confirmed).toBe(1);
    const votes = await sql`SELECT user_id,vote FROM request_votes WHERE request_id=${plan.id}`;
    expect(votes).toHaveLength(2); expect(votes.some(vote => vote.user_id === owner)).toBe(false);
    expect(votes.find(vote => vote.user_id === member)!.vote).toBe("maybe");
  });
  it("does not finalise without a yes vote", async () => {
    const plan = await newPlan();
    const response = await post(creator, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 });
    expect(response.status).toBe(400); expect(response.body.error.code).toBe("no_attendees");
    expect((await sql`SELECT status,decided_at FROM activity_requests WHERE id=${plan.id}`)[0]!.decided_at).toBeNull();
  });
  it("rejects outsiders and a group owner who does not organise this plan", async () => {
    const plan = await newPlan(); await put(creator, `/requests/${plan.id}/vote`, { vote: "in" });
    for (const person of [outsider, owner]) expect((await post(person, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 })).status).toBe(403);
  });
  it("rejects an invalid time option without changing windows or finalisation", async () => {
    const plan = await newPlan(); await put(creator, `/requests/${plan.id}/vote`, { vote: "in" });
    expect((await post(creator, `/requests/${plan.id}/decide`, { window_index: 99, headcount: 3 })).status).toBe(400);
    const [row] = await sql`SELECT preferred_windows,decided_at,status FROM activity_requests WHERE id=${plan.id}`;
    expect(row!.preferred_windows).toEqual(plan.preferred_windows); expect(row!.decided_at).toBeNull(); expect(row!.status).toBe("draft");
  });
  it("transfers plan authority and records the handover independently", async () => {
    const plan = await newPlan();
    expect((await post(creator, `/requests/${plan.id}/organiser`, { user_id: member })).status).toBe(200);
    await put(creator, `/requests/${plan.id}/vote`, { vote: "in" });
    expect((await post(creator, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 })).status).toBe(403);
    expect((await post(member, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 })).status).toBe(200);
    const [record] = await sql`SELECT previous_id,next_id,actor_id FROM plan_organiser_transfers WHERE request_id=${plan.id}`;
    expect(record).toMatchObject({ previous_id: creator, next_id: member, actor_id: creator });
    expect((await sql`SELECT user_id FROM group_members WHERE group_id=${groupId} AND role='owner'`)[0]!.user_id).toBe(owner);
  });
  it("does not let an organiser hand a plan to an outsider", async () => {
    const plan = await newPlan();
    expect((await post(creator, `/requests/${plan.id}/organiser`, { user_id: outsider })).status).toBe(400);
    expect((await sql`SELECT organiser_id FROM activity_requests WHERE id=${plan.id}`)[0]!.organiser_id).toBe(creator);
  });
  it("keeps plan authority when group ownership changes", async () => {
    const plan = await newPlan();
    expect((await post(owner, `/groups/${groupId}/transfer`, { user_id: member })).status).toBe(200);
    try {
      await put(creator, `/requests/${plan.id}/vote`, { vote: "in" });
      expect((await post(member, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 })).status).toBe(403);
      expect((await post(creator, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 })).status).toBe(200);
    } finally { expect((await post(member, `/groups/${groupId}/transfer`, { user_id: owner })).status).toBe(200); }
  });
  it("keeps finalised attendance consistent during a simultaneous vote change", async () => {
    const plan = await newPlan(); await put(creator, `/requests/${plan.id}/vote`, { vote: "in" });
    const [decided, voted] = await Promise.all([
      post(creator, `/requests/${plan.id}/decide`, { window_index: 0, headcount: 3 }),
      put(creator, `/requests/${plan.id}/vote`, { vote: "out" }),
    ]);
    const [row] = await sql`SELECT r.status,r.headcount_confirmed,(SELECT count(*)::int FROM request_votes v WHERE v.request_id=r.id AND vote='in') AS yes_count FROM activity_requests r WHERE id=${plan.id}`;
    expect(row!.headcount_confirmed).toBe(row!.yes_count);
    expect([200, 400]).toContain(decided.status);
    expect([200, 400]).toContain(voted.status);
    // An accepted withdrawal may leave zero attendees after finalisation.
    // The invariant is that the headcount follows real votes, with no new
    // implicit votes introduced by either request.
    expect((await sql`SELECT user_id FROM request_votes WHERE request_id=${plan.id} AND user_id<>${creator}`)).toHaveLength(0);
  });
});
