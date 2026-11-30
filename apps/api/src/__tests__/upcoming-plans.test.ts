/**
 * Home's Upcoming list (docs/PLAN-LIFECYCLE.md, "Where plans show"): booked
 * plans and confirmed no-booking plans the caller said "in" to, in groups they
 * are still in, soonest first, gone once the plan's time has ended.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

let owner: string, m2: string, outsider: string, admin: string, groupId: string;
const VENUE = "Upcoming Hall";

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); outsider = await makeUser(); admin = await makeUser({ role: "admin" });
  const g = await post(owner, "/groups", { name: "Upcoming plans" });
  groupId = g.body.data.id;
  await post(m2, `/invites/${g.body.data.invite.token}/accept`);
  await sql`INSERT INTO venues (name, address, activity_type, bookable) VALUES (${VENUE}, '1 Test Rd', 'badminton', TRUE) ON CONFLICT DO NOTHING`;
});

afterAll(async () => {
  await cleanupUsers([owner, m2, outsider, admin]);
  await sql`DELETE FROM venues WHERE name = ${VENUE}`;
  await sql.end();
});

const window = (days: number) => ({ start: daysFromNow(days), end: daysFromNow(days + 0.1), preference: 0 });

async function draft(title: string, days: number, overrides: Record<string, unknown> = {}) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title, preferred_windows: [window(days)], headcount_requested: 2, budget_per_head_cents: 1500, ...overrides,
  });
  return r.body.data.id as string;
}

/** Walks a plan to booked, the way the existing suites do. */
async function booked(title: string, days: number, m2Vote: "in" | "out" = "in") {
  const id = await draft(title, days, { venue_preference: VENUE });
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  await put(m2, `/requests/${id}/vote`, { vote: m2Vote });
  await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
  await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
  await quotePlan(owner, admin, id, {
    line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
  });
  await post(owner, `/requests/${id}/accept-quote`);
  await sql`INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status, captured_at)
            VALUES (${owner}, ${id}, 'activity', 'paynow', 4600, 'captured', now())`;
  const r = await post(admin, `/admin/requests/${id}/book`, { vendor: VENUE });
  expect(r.status).toBe(201);
  return id;
}

/** A plan with no booking, confirmed by its organiser. */
async function noBooking(title: string, days: number) {
  const id = await draft(title, days, { needs_booking: false });
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  const r = await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 3 });
  expect(r.body.data.request.status).toBe("self_serve");
  return id;
}

const upcoming = async (user: string) => {
  const r = await get(user, "/me/upcoming-plans");
  expect(r.status).toBe(200);
  return r.body.data.plans as { id: string; title: string; status: string; group_id: string; group_name: string; start: string; end: string }[];
};

describe("GET /me/upcoming-plans", () => {
  let later: string, sooner: string, picnic: string, past: string, voting: string;

  beforeAll(async () => {
    later = await booked("Later badminton", 9);
    // m2 said out before it was booked; voting is closed once booked.
    sooner = await booked("Sooner badminton", 6, "out");
    picnic = await noBooking("Picnic", 4);
    past = await booked("Past badminton", 8);
    // Its time has now ended: the plan is Completed and leaves Upcoming.
    await sql`UPDATE activity_requests SET preferred_windows = ${JSON.stringify([{ start: daysFromNow(-2), end: daysFromNow(-1.9), preference: 0 }])}::jsonb WHERE id = ${past}`;
    voting = await draft("Still voting", 5);
    await put(owner, `/requests/${voting}/vote`, { vote: "in" });
  });

  it("lists booked and confirmed no-booking plans you said in to, soonest first", async () => {
    const plans = await upcoming(owner);
    expect(plans.map((p) => p.id)).toEqual([picnic, sooner, later]);
    expect(plans[0]).toMatchObject({ title: "Picnic", status: "self_serve", group_id: groupId, group_name: "Upcoming plans" });
    expect(Date.parse(plans[1]!.end)).toBeGreaterThan(Date.parse(plans[1]!.start));
  });

  it("says where it is, what it is and who is going", async () => {
    const plans = await upcoming(owner);
    const later_ = plans.find((p) => p.title === "Later badminton") as Record<string, unknown>;
    expect(later_).toMatchObject({ activity_type: "badminton", location: VENUE, going_count: 2 });
    const going = later_.going as { id: string; display_name: string }[];
    expect(going.map((p) => p.id).sort()).toEqual([owner, m2].sort());
    const picnic_ = plans.find((p) => p.title === "Picnic") as Record<string, unknown>;
    expect(picnic_).toMatchObject({ location: null, going_count: 1 });
  });

  it("counts only current members as going", async () => {
    await sql`UPDATE group_members SET left_at = NOW() WHERE group_id = ${groupId} AND user_id = ${m2}`;
    try {
      const later_ = (await upcoming(owner)).find((p) => p.title === "Later badminton") as Record<string, unknown>;
      expect(later_.going_count).toBe(1);
    } finally {
      await sql`UPDATE group_members SET left_at = NULL WHERE group_id = ${groupId} AND user_id = ${m2}`;
    }
  });

  it("leaves out plans still being organised and plans whose time has ended", async () => {
    const ids = (await upcoming(owner)).map((p) => p.id);
    expect(ids).not.toContain(voting);
    expect(ids).not.toContain(past);
  });

  it("only shows plans you said in to", async () => {
    const ids = (await upcoming(m2)).map((p) => p.id);
    expect(ids).toContain(later);
    expect(ids).not.toContain(sooner);
    expect(ids).not.toContain(picnic); // m2 never voted on it
  });

  it("shows nothing from a group you are not in", async () => {
    expect(await upcoming(outsider)).toEqual([]);
  });

  it("drops a group you left", async () => {
    await sql`UPDATE group_members SET left_at = NOW() WHERE group_id = ${groupId} AND user_id = ${m2}`;
    expect(await upcoming(m2)).toEqual([]);
    await sql`UPDATE group_members SET left_at = NULL WHERE group_id = ${groupId} AND user_id = ${m2}`;
  });

  it("requires a signed-in caller", async () => {
    expect((await get(null, "/me/upcoming-plans")).status).toBe(401);
  });
});
