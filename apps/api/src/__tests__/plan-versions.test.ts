import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, patch, post, put } from "./helpers";

/**
 * Several plans in one group chat, through the API — MULTIPLE-PLANS.md cases
 * 1, 2, 3 and 7, and the stale-version contract from ADR08. The database rules
 * themselves are covered in packages/db; these check they surface as typed API
 * errors and that the routes use them.
 */

let owner: string, m2: string, m3: string;
let groupId: string;
const created: string[] = [];

const window = (days: number) => [{
  start: daysFromNow(days), end: daysFromNow(days + 0.1), preference: 0,
}];

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser();
  created.push(owner, m2, m3);
  const g = await post(owner, "/groups", { name: "Plan Versions" });
  groupId = g.body.data.id;
  for (const u of [m2, m3]) await post(u, `/invites/${g.body.data.invite.token}/accept`);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

const newPlan = (title: string, extra: Record<string, unknown> = {}) =>
  post(owner, `/groups/${groupId}/requests`, {
    activity_type: "pv-badminton", title, preferred_windows: window(7),
    headcount_requested: 3, budget_per_head_cents: 1500, ...extra,
  });

describe("create intents", () => {
  it("make one plan however many times the same intent is retried", async () => {
    const intent = randomUUID();
    const first = await newPlan("Retry me", { client_intent_id: intent });
    const again = await newPlan("Retry me", { client_intent_id: intent });
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(first.body.data.id);
  });

  it("make one plan when eight retries race each other", async () => {
    const intent = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 8 }, () => newPlan("Racing", { client_intent_id: intent })),
    );
    expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(new Set(results.map((r) => r.body.data.id)).size).toBe(1);
    const [{ n }] = await sql`
      SELECT count(*)::int AS n FROM activity_requests WHERE client_intent_id = ${intent}::uuid`;
    expect(n).toBe(1);
  });

  it("still let two genuinely separate creates make two plans", async () => {
    const a = await newPlan("Same title");
    const b = await newPlan("Same title");
    expect(a.body.data.id).not.toBe(b.body.data.id);
  });
});

describe("the organiser and version", () => {
  it("are returned with every plan, starting at the creator and version 1", async () => {
    const r = await newPlan("Fresh");
    expect(r.body.data.organiser_id).toBe(owner);
    expect(r.body.data.version).toBe(1);
  });
});

describe("stale edits and votes", () => {
  it("409 an edit made against a version that has since changed", async () => {
    const plan = (await newPlan("Edited twice")).body.data;
    expect((await patch(owner, `/requests/${plan.id}`, {
      budget_per_head_cents: 2000, expected_version: 1,
    })).status).toBe(200);

    const stale = await patch(owner, `/requests/${plan.id}`, { title: "Mine", expected_version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("stale_plan_version");
    expect((await get(owner, `/requests/${plan.id}`)).body.data.title).toBe("Edited twice");

    expect((await patch(owner, `/requests/${plan.id}`, { title: "Mine", expected_version: 2 })).status)
      .toBe(200);
  });

  it("reject a body that only names a version", async () => {
    const plan = (await newPlan("Nothing")).body.data;
    expect((await patch(owner, `/requests/${plan.id}`, { expected_version: 1 })).status).toBe(400);
  });

  it("409 a vote cast on a version that has been superseded", async () => {
    const plan = (await newPlan("Moved")).body.data;
    await patch(owner, `/requests/${plan.id}`, { venue_preference: "Clementi" });
    const stale = await put(m2, `/requests/${plan.id}/vote`, { vote: "in", plan_version: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("stale_plan_version");
    const fresh = await put(m2, `/requests/${plan.id}/vote`, { vote: "in", plan_version: 2 });
    expect(fresh.status).toBe(200);
    expect(fresh.body.data.request.headcount_confirmed).toBe(1);
  });
});

describe("overlapping plans in one chat", () => {
  it("keep their votes, versions and attendees apart", async () => {
    const a = (await newPlan("A: badminton")).body.data;
    const b = (await newPlan("B: dinner", { activity_type: "pv-dining" })).body.data;
    const c = (await newPlan("C: karaoke", { activity_type: "pv-karaoke" })).body.data;

    const list = await get(owner, `/groups/${groupId}/requests`);
    const ids = list.body.data.map((r: { id: string }) => r.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id, c.id]));

    await put(m2, `/requests/${a.id}/vote`, { vote: "in" });
    await put(m2, `/requests/${b.id}/vote`, { vote: "out" });
    await put(m3, `/requests/${b.id}/vote`, { vote: "in" });

    // A material edit to A reopens A only.
    await patch(owner, `/requests/${a.id}`, { budget_per_head_cents: 3000 });

    const [ra, rb, rc] = await Promise.all([a, b, c].map((p) => get(owner, `/requests/${p.id}`)));
    expect(ra!.body.data.version).toBe(2);
    expect(ra!.body.data.votes).toEqual([]);
    expect(rb!.body.data.version).toBe(1);
    expect(rb!.body.data.vote_tally).toEqual({ in: 1, maybe: 0, out: 1 });
    expect(rb!.body.data.headcount_confirmed).toBe(1);
    expect(rc!.body.data.votes).toEqual([]);
  });
});
