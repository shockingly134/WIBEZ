/**
 * Quote requests (docs/PLAN-LIFECYCLE.md, "Change suggestions" and USAGE_LIMITS.md):
 * the organiser asks for a quote once the booking is confirmed, the admin prices
 * it, and the organiser may reject it or ask for at most three changes. AI drafting
 * helps but never gates: with AI off the request goes straight to the admin.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

let owner: string, m2: string, admin: string, groupId: string;
const VENUE = "Quote Flow Court";
const lines = { line_items: [{ label: "Court", qty: 1, unit_cents: 8000 }] };

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); admin = await makeUser({ role: "admin" });
  const g = await post(owner, "/groups", { name: "Quote flow" });
  groupId = g.body.data.id;
  await post(m2, `/invites/${g.body.data.invite.token}/accept`);
});

afterAll(async () => {
  await cleanupUsers([owner, m2, admin]);
  await sql.end();
});

async function confirmedPlan(opts: { decide?: boolean; venue?: string | null } = {}) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Quote plan", headcount_requested: 4, budget_per_head_cents: 2000,
    ...(opts.venue === null ? {} : { venue_preference: opts.venue ?? VENUE }),
    preferred_windows: [{ start: daysFromNow(6), end: daysFromNow(6.1), preference: 0 }],
  });
  const id = r.body.data.id as string;
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  await put(m2, `/requests/${id}/vote`, { vote: "in" });
  if (opts.decide !== false) expect((await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 4 })).status).toBe(200);
  return id;
}
const ask = (user: string, id: string, revision?: unknown) =>
  post(user, `/requests/${id}/quote-requests`, { idempotency_key: randomUUID(), ...(revision ? { revision } : {}) });

describe("asking for a quote", () => {
  it("goes straight to the admin when AI is off, and the admin can price it by hand", async () => {
    const id = await confirmedPlan();
    const req = await ask(owner, id);
    expect(req.status).toBe(201);
    expect(req.body.data).toMatchObject({ status: "awaiting_admin", revision_number: 0, snapshot: { venue_name: VENUE, headcount: 4 } });
    const quote = await post(admin, `/admin/requests/${id}/quote`, { ...lines, chosen_window: req.body.data.snapshot.chosen_window, quote_request_id: req.body.data.id });
    expect(quote.status).toBe(201);
    expect(quote.body.data.total_cents).toBe(8800);
    expect((await get(owner, `/requests/${id}`)).body.data.status).toBe("quoted");
    expect((await get(owner, `/requests/${id}/quote-workflow`)).body.data.latest.status).toBe("approved");
  });

  it("is only for the organiser, after the booking is confirmed, with a venue", async () => {
    const id = await confirmedPlan();
    expect((await ask(m2, id)).body.error.code).toBe("plan_organiser_required");
    expect((await ask(owner, await confirmedPlan({ decide: false }))).body.error.code).toBe("quote_confirmation_required");
    const noVenue = await confirmedPlan({ venue: null, decide: false });
    expect((await post(owner, `/requests/${noVenue}/decide`, { window_index: 0, headcount: 4 })).body.error.code).toBe("venue_required");
    expect((await post(null, `/requests/${id}/quote-requests`, { idempotency_key: randomUUID() })).status).toBe(401);
  });

  it("replays the same idempotency key instead of reserving twice", async () => {
    const id = await confirmedPlan();
    const key = randomUUID();
    const first = await post(owner, `/requests/${id}/quote-requests`, { idempotency_key: key });
    const again = await post(owner, `/requests/${id}/quote-requests`, { idempotency_key: key });
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect((await get(owner, `/requests/${id}/quote-workflow`)).body.data.usage.used).toBeGreaterThanOrEqual(1);
  });
});

describe("the admin cannot skip the request", () => {
  it("refuses a quote with no quote request, and a direct move to quoted", async () => {
    const id = await confirmedPlan();
    const bare = await post(admin, `/admin/requests/${id}/quote`, { ...lines, chosen_window: { start: daysFromNow(6), end: daysFromNow(6.1) } });
    expect(bare.status).toBe(400);
    const forced = await post(admin, `/admin/requests/${id}/transition`, { to: "quoted" });
    expect(forced.status).toBe(409);
    expect(forced.body.error.code).toBe("dedicated_action_required");
  });
});

describe("rejecting and changing a quote", () => {
  it("lets the organiser reject a sent quote, returning the plan to Review", async () => {
    const id = await confirmedPlan();
    const quote = await quotePlan(owner, admin, id, lines);
    expect((await post(m2, `/requests/${id}/reject-quote`, { quote_id: quote.body.data.id })).status).toBe(403);
    const rejected = await post(owner, `/requests/${id}/reject-quote`, { quote_id: quote.body.data.id });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.status).toBe("queued");
    const [row] = await sql`SELECT status FROM quotes WHERE id = ${quote.body.data.id}`;
    expect(row!.status).toBe("rejected");
  });

  it("allows three changes, then asks the group to plan again", async () => {
    const id = await confirmedPlan();
    expect((await quotePlan(owner, admin, id, lines)).status).toBe(201);
    for (let n = 1; n <= 3; n++) {
      const change = await ask(owner, id, { chosen_window: { start: daysFromNow(6 + n), end: daysFromNow(6.1 + n) }, headcount: 4 + n });
      expect(change.status).toBe(201);
      expect(change.body.data.revision_number).toBe(n);
      const q = await post(admin, `/admin/requests/${id}/quote`, { ...lines, chosen_window: change.body.data.snapshot.chosen_window, quote_request_id: change.body.data.id });
      expect(q.status).toBe(201);
    }
    const plan = (await get(owner, `/requests/${id}`)).body.data;
    expect(plan.headcount_requested).toBe(7);
    const fourth = await ask(owner, id, { chosen_window: { start: daysFromNow(12), end: daysFromNow(12.1) }, headcount: 4 });
    expect(fourth.status).toBe(409);
    expect(fourth.body.error.code).toBe("quote_revision_limit");
  });

  it("keeps everyone's votes when the quote changes the time and number", async () => {
    const id = await confirmedPlan();
    await quotePlan(owner, admin, id, lines);
    const before = (await get(owner, `/requests/${id}`)).body.data;
    expect(before.votes).toHaveLength(2);
    const change = await ask(owner, id, { chosen_window: { start: daysFromNow(8), end: daysFromNow(8.1) }, headcount: 5 });
    expect(change.status).toBe(201);
    const after = (await get(owner, `/requests/${id}`)).body.data;
    expect(after.votes.map((v: { vote: string }) => v.vote)).toEqual(["in", "in"]);
    expect(after.headcount_confirmed).toBe(2);
    // The change is still on record as a new revision of the plan.
    expect(after.version).toBe(before.version + 1);
    const [rev] = await sql`SELECT snapshot FROM plan_revisions WHERE request_id = ${id} AND version = ${after.version}`;
    expect(rev!.snapshot.preferred_windows[0].start).toBe(change.body.data.snapshot.chosen_window.start);
  });

  it("refuses a change that changes nothing, or is under 24 hours away", async () => {
    const id = await confirmedPlan();
    const first = await quotePlan(owner, admin, id, lines);
    const same = first.body.data.chosen_window;
    expect((await ask(owner, id, { chosen_window: same, headcount: 4 })).body.error.code).toBe("quote_unchanged");
    const soon = { start: new Date(Date.now() + 3_600_000).toISOString(), end: new Date(Date.now() + 7_200_000).toISOString() };
    expect((await ask(owner, id, { chosen_window: soon, headcount: 4 })).body.error.code).toBe("quote_time_too_soon");
  });
});
