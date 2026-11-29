/**
 * Review: the organiser confirms a plan (POST /requests/:id/decide) with the
 * time and the exact number of people, both required, plus an optional
 * booking note for the admin (docs/PLAN-LIFECYCLE.md, PR 2a).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, patch, post, put } from "./helpers";

let owner: string, m2: string, m3: string, admin: string, groupId: string;

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser(); admin = await makeUser({ role: "admin" });
  await sql`INSERT INTO venues(name,address,activity_type,bookable) VALUES ('Review Court','Test','badminton',true)`;
  const g = await post(owner, "/groups", { name: "Review confirm" });
  groupId = g.body.data.id;
  for (const u of [m2, m3]) await post(u, `/invites/${g.body.data.invite.token}/accept`);
  await sql`UPDATE group_members SET role='admin' WHERE group_id=${groupId} AND user_id=${m3}`;
});

afterAll(async () => {
  await sql`DELETE FROM plan_organiser_transfers WHERE request_id IN
    (SELECT id FROM activity_requests WHERE group_id = ${groupId})`;
  await cleanupUsers([owner, m2, m3, admin]);
  await sql`DELETE FROM venues WHERE name = 'Review Court'`;
  await sql.end();
});

async function votedPlan(booking = false) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Review plan", headcount_requested: 4, budget_per_head_cents: 1500, needs_booking: booking, ...(booking ? { venue_preference: "Review Court" } : {}),
    preferred_windows: [
      { start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 },
      { start: daysFromNow(8), end: daysFromNow(8.1), preference: 1 },
    ],
  });
  const id = r.body.data.id as string;
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  await put(m2, `/requests/${id}/vote`, { vote: "in" });
  return id;
}

describe("confirming a plan at Review", () => {
  it("requires the time", async () => {
    const id = await votedPlan();
    const r = await post(owner, `/requests/${id}/decide`, { headcount: 3 });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("time_required");
  });

  it("requires the exact number of people, a whole number of at least one", async () => {
    const id = await votedPlan();
    for (const body of [{ window_index: 0 }, { window_index: 0, headcount: 0 }, { window_index: 0, headcount: 2.5 }]) {
      const r = await post(owner, `/requests/${id}/decide`, body);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("headcount_required");
    }
  });

  it("records the stated number as the plan's number, apart from the 'in' count", async () => {
    const id = await votedPlan();
    const r = await post(owner, `/requests/${id}/decide`, { window_index: 1, headcount: 3 });
    expect(r.status).toBe(200);
    expect(r.body.data.request).toMatchObject({ headcount_requested: 3, headcount_confirmed: 2, selected_window_index: 1 });
  });

  it("stores an optional booking note, trimmed, up to 500 characters", async () => {
    const id = await votedPlan();
    const r = await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 2, note: "  Two vegetarians, please.  " });
    expect(r.status).toBe(200);
    const [row] = await sql`SELECT notes FROM activity_requests WHERE id = ${id}`;
    expect(row!.notes).toBe("Two vegetarians, please.");
  });

  it("treats a blank note as none and refuses one over 500 characters", async () => {
    const blank = await votedPlan();
    expect((await post(owner, `/requests/${blank}/decide`, { window_index: 0, headcount: 2, note: "   " })).status).toBe(200);
    const [row] = await sql`SELECT notes FROM activity_requests WHERE id = ${blank}`;
    expect(row!.notes).toBeNull();
    const long = await votedPlan();
    const r = await post(owner, `/requests/${long}/decide`, { window_index: 0, headcount: 2, note: "x".repeat(501) });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("note_too_long");
  });
});

describe("the booking note is for the organiser and the admin only", () => {
  it("is left out of what other members receive", async () => {
    const id = await votedPlan();
    await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 2, note: "One of us uses a wheelchair." });
    expect((await get(owner, `/requests/${id}`)).body.data.notes).toBe("One of us uses a wheelchair.");
    const member = await get(m2, `/requests/${id}`);
    expect(member.status).toBe(200);
    expect(member.body.data.notes).toBeNull();
    const cards = await get(m3, `/groups/${groupId}/plan-cards`);
    const card = cards.body.data.plans.find((p: { id: string }) => p.id === id);
    expect(card.notes).toBeNull();
    const list = await get(m2, `/groups/${groupId}/requests`);
    expect(list.body.data.find((p: { id: string }) => p.id === id).notes).toBeNull();
    const transferred = await post(owner, `/requests/${id}/organiser`, { user_id: m2 });
    expect(transferred.status).toBe(200);
    expect(transferred.body.data.notes).toBeNull();
    expect((await get(owner, `/requests/${id}`)).body.data.notes).toBeNull();
    expect((await get(m2, `/requests/${id}`)).body.data.notes).toBe("One of us uses a wheelchair.");
  });
});


describe("Review privacy on mutation responses", () => {
  it("keeps the note private on votes and group-admin cancellation, but visible to platform admin", async () => {
    const id = await votedPlan(true);
    await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 3, note: "Private booking detail" });
    expect((await get(admin, `/admin/requests/${id}`)).body.data.request.notes).toBe("Private booking detail");
    const vote = await put(m2, `/requests/${id}/vote`, { vote: "in" });
    expect(vote.status).toBe(200);
    expect(vote.body.data.request.notes).toBeNull();
    await sql`UPDATE group_members SET role='admin' WHERE group_id=${groupId} AND user_id=${m3}`;
    const cancelled = await post(m3, `/requests/${id}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.notes).toBeNull();
  });

  it("does not supersede votes or bump the plan version when confirming number and note", async () => {
    const id = await votedPlan();
    const before = await get(owner, `/requests/${id}`);
    await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 7, note: "Private" });
    const after = await get(owner, `/requests/${id}`);
    expect(after.body.data.version).toBe(before.body.data.version);
    expect(after.body.data.votes).toHaveLength(2);
    expect(after.body.data.votes.map((v: { vote: string }) => v.vote)).toEqual(["in", "in"]);
  });
});

describe("confirming the venue at Review", () => {
  it("keeps everyone's votes when the organiser names the venue at confirmation", async () => {
    const r = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "No venue yet", headcount_requested: 2, budget_per_head_cents: 1500,
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
    });
    const id = r.body.data.id as string;
    await put(owner, `/requests/${id}/vote`, { vote: "in" });
    await put(m2, `/requests/${id}/vote`, { vote: "in" });
    const d = await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 2, venue_name: "Review Court" });
    expect(d.status).toBe(200);
    const after = (await get(owner, `/requests/${id}`)).body.data;
    expect(after.venue_preference).toBe("Review Court");
    expect(after.votes).toHaveLength(2);
    expect(after.headcount_confirmed).toBe(2);
  });

  it("still supersedes votes when a plan is edited while voting", async () => {
    const id = await votedPlan();
    expect((await patch(owner, `/requests/${id}`, { budget_per_head_cents: 2500 })).status).toBe(200);
    expect((await get(owner, `/requests/${id}`)).body.data.votes).toHaveLength(0);
  });
});

describe("private account-wide headcount warning preference", () => {
  it("defaults to showing the warning, persists per organiser and can be restored", async () => {
    expect((await get(owner, "/me/plan-review-settings")).body.data.skip_headcount_confirmation).toBe(false);
    expect((await put(owner, "/me/plan-review-settings", { skip_headcount_confirmation: true })).status).toBe(200);
    expect((await get(owner, "/me/plan-review-settings")).body.data.skip_headcount_confirmation).toBe(true);
    expect((await get(m2, "/me/plan-review-settings")).body.data.skip_headcount_confirmation).toBe(false);
    const id = await votedPlan();
    expect((await post(owner, `/requests/${id}/decide`, { window_index: 0 })).body.error.code).toBe("headcount_required");
    expect((await put(owner, "/me/plan-review-settings", { skip_headcount_confirmation: false })).status).toBe(200);
    expect((await get(owner, "/me/plan-review-settings")).body.data.skip_headcount_confirmation).toBe(false);
    expect((await put(owner, "/me/plan-review-settings", { skip_headcount_confirmation: "yes" })).status).toBe(400);
    expect((await get(null, "/me/plan-review-settings")).status).toBe(401);
  });
});

describe("quotes use the organiser's confirmed booking", () => {
  it("rejects a different time or number and prices the stated number even after votes change", async () => {
    const id = await votedPlan(true);
    const confirmed = await post(owner, `/requests/${id}/decide`, { window_index: 1, headcount: 5, note: "Private" });
    expect(confirmed.status).toBe(200);
    const plan = confirmed.body.data.request;
    const chosen = plan.preferred_windows[1];
    const quote = { line_items: [{ label: "Court", qty: 1, unit_cents: 10000 }], chosen_window: chosen };
    const asked = await post(owner, `/requests/${id}/quote-requests`, { idempotency_key: randomUUID() });
    expect(asked.status).toBe(201);
    Object.assign(quote, { quote_request_id: asked.body.data.id });
    const wrongTime = await post(admin, `/admin/requests/${id}/quote`, { ...quote, chosen_window: plan.preferred_windows[0] });
    expect(wrongTime.status).toBe(409);
    expect(wrongTime.body.error.code).toBe("quote_time_mismatch");
    const wrongNumber = await post(admin, `/admin/requests/${id}/quote`, { ...quote, headcount: 2 });
    expect(wrongNumber.status).toBe(409);
    expect(wrongNumber.body.error.code).toBe("quote_headcount_mismatch");
    await put(m2, `/requests/${id}/vote`, { vote: "out" });
    const priced = await post(admin, `/admin/requests/${id}/quote`, quote);
    expect(priced.status).toBe(201);
    expect(priced.body.data.platform_fee_cents).toBe(1000);
    expect(priced.body.data.total_cents).toBe(11000);
    expect(priced.body.data.per_head_cents).toBe(2200);
    expect((await get(m3, `/requests/${id}`)).body.data.notes).toBeNull();
    // Accepting is the organiser's alone now, so a group admin gets 403 and the organiser sees their own note.
    expect((await post(m3, `/requests/${id}/accept-quote`)).status).toBe(403);
    const accepted = await post(owner, `/requests/${id}/accept-quote`);
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.notes).toBe("Private");
  });
});
