import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PlanCardVoteSchema } from "@wibez/core";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, post, put } from "./helpers";

/**
 * `GET /groups/:groupId/plan-cards` — the one read the chat's plan cards poll.
 *
 * The claims: it is authorised like the plan list beside it, it returns every
 * plan with exactly the votes stored for it (preference order intact), it
 * flags votes from people who have left, and it never invents a vote for a
 * member who has not answered.
 */

let owner: string, m2: string, m3: string, leaver: string, outsider: string, admin: string;
let groupId: string;
const created: string[] = [];

const windows = [0, 1, 2].map((d) => ({
  start: daysFromNow(7 + d), end: daysFromNow(7.1 + d), preference: 1,
}));

async function newPlan(title: string) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "pc-bowling", title, preferred_windows: windows,
    headcount_requested: 4, budget_per_head_cents: 2500,
  });
  expect(r.status).toBe(201);
  return r.body.data as { id: string; version: number };
}

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser();
  leaver = await makeUser(); outsider = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, m2, m3, leaver, outsider, admin);
  const g = await post(owner, "/groups", { name: "Plan Card Group" });
  groupId = g.body.data.id;
  const token = g.body.data.invite.token;
  for (const u of [m2, m3, leaver]) await post(u, `/invites/${token}/accept`);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

describe("GET /groups/:groupId/plan-cards", () => {
  it("returns each plan, oldest first, with its votes and preference order", async () => {
    const first = await newPlan("Bowling one");
    const second = await newPlan("Bowling two");
    await put(owner, `/requests/${first.id}/vote`, { vote: "in", window_prefs: [2, 0], plan_version: first.version });
    await put(m2, `/requests/${first.id}/vote`, { vote: "maybe", window_prefs: [1] });
    await put(m3, `/requests/${second.id}/vote`, { vote: "out" });

    const r = await get(m2, `/groups/${groupId}/plan-cards`);
    expect(r.status).toBe(200);
    expect(r.body.data.member_count).toBe(4);
    const ids = r.body.data.plans.map((p: { id: string }) => p.id);
    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));

    const one = r.body.data.plans.find((p: { id: string }) => p.id === first.id);
    expect(one.title).toBe("Bowling one");
    expect(one.organiser_name).toBe("Test User");
    expect(one.version).toBe(first.version);
    expect(one.preferred_windows).toHaveLength(3);
    for (const v of one.votes) expect(PlanCardVoteSchema.safeParse(v).error?.issues).toBeUndefined();
    const mine = one.votes.find((v: { user_id: string }) => v.user_id === owner);
    expect(mine).toMatchObject({ vote: "in", window_prefs: [2, 0], current_member: true });
    expect(one.votes.find((v: { user_id: string }) => v.user_id === m2)).toMatchObject({ vote: "maybe", window_prefs: [1] });
    // Silence is not a vote: m3 and the leaver said nothing on this plan.
    expect(one.votes).toHaveLength(2);

    const two = r.body.data.plans.find((p: { id: string }) => p.id === second.id);
    expect(two.votes.map((v: { user_id: string; vote: string }) => [v.user_id, v.vote])).toEqual([[m3, "out"]]);
  });

  it("flags a vote from somebody who has since left and stops counting them", async () => {
    const plan = await newPlan("Bowling three");
    await put(leaver, `/requests/${plan.id}/vote`, { vote: "in" });
    expect((await del(leaver, `/groups/${groupId}/members/me`)).status).toBe(200);

    const r = await get(owner, `/groups/${groupId}/plan-cards`);
    expect(r.body.data.member_count).toBe(3);
    const card = r.body.data.plans.find((p: { id: string }) => p.id === plan.id);
    expect(card.votes).toEqual([expect.objectContaining({ user_id: leaver, current_member: false })]);
  });

  it("is authorised like the plan list: members and platform admins only", async () => {
    expect((await get(outsider, `/groups/${groupId}/plan-cards`)).status).toBe(403);
    expect((await get(null, `/groups/${groupId}/plan-cards`)).status).toBe(401);
    const list = await get(admin, `/groups/${groupId}/requests`);
    const cards = await get(admin, `/groups/${groupId}/plan-cards`);
    expect(cards.status).toBe(list.status);
  });

  it("returns an empty list for a group with no plans", async () => {
    const g = await post(m2, "/groups", { name: "Quiet Group" });
    const r = await get(m2, `/groups/${g.body.data.id}/plan-cards`);
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ member_count: 1, plans: [] });
  });

  it("is read-only: other methods are not routed", async () => {
    const r = await post(owner, `/groups/${groupId}/plan-cards`, {});
    expect(r.status).toBe(404);
  });
});
