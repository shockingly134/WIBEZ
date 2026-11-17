import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PlansNeedingVoteSchema } from "@wibez/core";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, post, put } from "./helpers";

/**
 * `GET /me/plans-needing-vote` — what the home screen's "Needs you" strip reads.
 *
 * The claims: only the caller's own current, unarchived groups; only plans a
 * vote would still be accepted on; nothing the caller already answered; oldest
 * first, capped at 10 with the true total; and never a plan from a group the
 * caller is not in.
 */

let me: string, other: string, stranger: string;
let groupA: string, groupB: string, strangerGroup: string;
const created: string[] = [];

const windows = [0, 1].map((d) => ({
  start: daysFromNow(7 + d), end: daysFromNow(7.1 + d), preference: 1,
}));

async function newPlan(by: string, group: string, title: string) {
  const r = await post(by, `/groups/${group}/requests`, {
    activity_type: "nv-bowling", title, preferred_windows: windows,
    headcount_requested: 4, budget_per_head_cents: 2500,
  });
  expect(r.status).toBe(201);
  return r.body.data as { id: string; version: number };
}

const mine = async (as = me) => (await get(as, "/me/plans-needing-vote")).body.data as
  { total: number; plans: { id: string; title: string }[] };

async function joinedGroup(name: string, members: string[], owner = other) {
  const g = await post(owner, "/groups", { name });
  for (const u of members) await post(u, `/invites/${g.body.data.invite.token}/accept`);
  return g.body.data.id as string;
}

beforeAll(async () => {
  me = await makeUser(); other = await makeUser(); stranger = await makeUser();
  created.push(me, other, stranger);
  groupA = await joinedGroup("Needs Vote A", [me]);
  groupB = await joinedGroup("Needs Vote B", [me]);
  strangerGroup = await joinedGroup("Needs Vote Stranger", [], stranger);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

describe("GET /me/plans-needing-vote", () => {
  it("requires a signed-in caller", async () => {
    expect((await get(null, "/me/plans-needing-vote")).status).toBe(401);
  });

  it("is empty when nothing is waiting", async () => {
    const r = await get(me, "/me/plans-needing-vote");
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ total: 0, plans: [] });
  });

  it("lists plans across the caller's groups, oldest first, with the row's facts and tallies", async () => {
    const first = await newPlan(other, groupA, "Badminton");
    const second = await newPlan(other, groupB, "Bowling");
    await put(other, `/requests/${first.id}/vote`, { vote: "in", window_prefs: [1] });
    const third = await newPlan(other, groupA, "Hotpot");
    await put(other, `/requests/${third.id}/vote`, { vote: "maybe" });

    const r = await get(me, "/me/plans-needing-vote");
    expect(r.status).toBe(200);
    const body = PlansNeedingVoteSchema.parse(r.body.data);
    expect(body.total).toBe(3);
    expect(body.plans.map((p) => p.id)).toEqual([first.id, second.id, third.id]);
    expect(body.plans[0]).toEqual({
      id: first.id, title: "Badminton", version: first.version,
      group_id: groupA, group_name: "Needs Vote A", organiser_name: "Test User",
      budget_per_head_cents: 2500, preferred_windows: windows,
      in_count: 1, maybe_count: 0, out_count: 0, member_count: 2,
    });
    expect(body.plans[1]).toMatchObject({ group_name: "Needs Vote B", in_count: 0, member_count: 2 });
    expect(body.plans[2]).toMatchObject({ in_count: 0, maybe_count: 1 });
    // Exactly these keys: nothing a row does not need.
    expect(Object.keys(r.body.data.plans[0]).sort()).toEqual([
      "budget_per_head_cents", "group_id", "group_name", "id", "in_count", "maybe_count",
      "member_count", "organiser_name", "out_count", "preferred_windows", "title", "version",
    ]);
  });

  it("drops a plan once the caller has answered it, whatever the answer", async () => {
    const before = await mine();
    const target = before.plans[0]!;
    expect((await put(me, `/requests/${target.id}/vote`, { vote: "out" })).status).toBe(200);
    const after = await mine();
    expect(after.plans.map((p) => p.id)).not.toContain(target.id);
    expect(after.total).toBe(before.total - 1);
  });

  it("leaves out plans whose status no longer takes votes", async () => {
    const plan = await newPlan(other, groupB, "Called off");
    expect((await mine()).plans.map((p) => p.id)).toContain(plan.id);
    expect((await post(other, `/requests/${plan.id}/cancel`)).status).toBe(200);
    expect((await mine()).plans.map((p) => p.id)).not.toContain(plan.id);
  });

  it("leaves out a plan whose times have all ended, but keeps one with a time still ahead", async () => {
    const past = { start: daysFromNow(-3), end: daysFromNow(-2.9), preference: 1 };
    const future = { start: daysFromNow(4), end: daysFromNow(4.1), preference: 1 };
    const over = await newPlan(other, groupA, "All past");
    const mixed = await newPlan(other, groupA, "Past and future");
    // The API only accepts future times on create, so age them in place.
    await sql`UPDATE activity_requests SET preferred_windows = ${JSON.stringify([past, { ...past, start: daysFromNow(-5), end: daysFromNow(-4.9) }])}::jsonb
              WHERE id = ${over.id}::uuid`;
    await sql`UPDATE activity_requests SET preferred_windows = ${JSON.stringify([past, future])}::jsonb
              WHERE id = ${mixed.id}::uuid`;
    const ids = (await mine()).plans.map((p) => p.id);
    expect(ids).not.toContain(over.id);
    expect(ids).toContain(mixed.id);
  });

  it("never shows another group's plan to somebody outside it", async () => {
    const secret = await newPlan(stranger, strangerGroup, "Not for you");
    expect((await mine()).plans.map((p) => p.id)).not.toContain(secret.id);
    // The stranger sees only their own group's plan; nobody in the shared groups sees it either.
    expect((await mine(stranger)).plans.map((p) => p.id)).toEqual([secret.id]);
    expect((await mine(other)).plans.map((p) => p.id)).not.toContain(secret.id);
  });

  it("stops listing a group the caller has left", async () => {
    const g = await joinedGroup("Leaving Soon", [me]);
    const plan = await newPlan(other, g, "Before leaving");
    expect((await mine()).plans.map((p) => p.id)).toContain(plan.id);
    expect((await del(me, `/groups/${g}/members/me`)).status).toBe(200);
    expect((await mine()).plans.map((p) => p.id)).not.toContain(plan.id);
  });

  it("stops listing an archived group", async () => {
    const g = await joinedGroup("Archived Soon", [me]);
    const plan = await newPlan(other, g, "Before archive");
    expect((await mine()).plans.map((p) => p.id)).toContain(plan.id);
    expect((await post(other, `/groups/${g}/archive`)).status).toBe(200);
    expect((await mine()).plans.map((p) => p.id)).not.toContain(plan.id);
  });

  it("caps at ten, oldest first, and reports the true total", async () => {
    const g = await joinedGroup("Plenty", [me]);
    const ids: string[] = [];
    for (let i = 0; i < 13; i++) ids.push((await newPlan(other, g, `Plenty ${i}`)).id);
    const r = await mine();
    const existing = r.total - 13;
    expect(r.total).toBeGreaterThanOrEqual(13);
    expect(r.plans).toHaveLength(10);
    // Everything older than these thirteen comes first, so the cap cuts the newest.
    const listed = r.plans.map((p) => p.id);
    expect(listed.filter((id) => ids.includes(id))).toEqual(ids.slice(0, 10 - existing));
  });

  it("is read-only: other methods are not routed", async () => {
    expect((await post(me, "/me/plans-needing-vote", {})).status).toBe(404);
  });
});
