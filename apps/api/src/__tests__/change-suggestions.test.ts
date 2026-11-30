/**
 * Change requests (docs/PLAN-LIFECYCLE.md, "Change suggestions"): the organiser
 * asks, code refuses what is impossible, the admin approves or refuses. The
 * quote is withdrawn only on approval, at most three changes per plan, and a
 * request that is only a note changes nothing unless the admin says it needs a
 * new price.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cronTick } from "../services/cron";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

let admin: string, m2: string;
const users: string[] = [];
const lines = { line_items: [{ label: "Court", qty: 1, unit_cents: 8000 }] };

beforeAll(async () => {
  admin = await makeUser({ role: "admin" }); m2 = await makeUser();
  users.push(admin, m2);
});
afterAll(async () => {
  await sql`DELETE FROM plan_organiser_transfers WHERE actor_id = ANY(${users}::uuid[])`;
  await cleanupUsers(users);
  await sql.end();
});

/** A fresh organiser per test: quote requests are capped per organiser per day. */
let owner: string, groupId: string;
beforeEach(async () => {
  owner = await makeUser(); users.push(owner);
  const g = await post(owner, "/groups", { name: "Changes" });
  groupId = g.body.data.id;
  await post(m2, `/invites/${g.body.data.invite.token}/accept`);
});

const windowAt = (days: number) => ({ start: daysFromNow(days), end: daysFromNow(days + 0.1) });

async function reviewPlan() {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Change plan", headcount_requested: 4, venue_preference: "Change Court",
    preferred_windows: [{ ...windowAt(6), preference: 0 }],
  });
  const id = r.body.data.id as string;
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  await put(m2, `/requests/${id}/vote`, { vote: "in" });
  expect((await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 4 })).status).toBe(200);
  return id;
}
async function quotedPlan() {
  const id = await reviewPlan();
  expect((await quotePlan(owner, admin, id, lines)).status).toBe(201);
  return id;
}
const suggest = (id: string, change: Record<string, unknown>, user = owner, key = randomUUID()) =>
  post(user, `/requests/${id}/change-suggestions`, { idempotency_key: key, ...change });
const approve = (sid: string, body: Record<string, unknown> = {}) => post(admin, `/admin/change-suggestions/${sid}/approve`, body);
const refuse = (sid: string, reason = "The venue is full") => post(admin, `/admin/change-suggestions/${sid}/refuse`, { reason });
const plan = async (id: string) => (await get(owner, `/requests/${id}`)).body.data;
const quoteRows = (id: string) => sql`SELECT revision_number, status, requested_by, error FROM quote_requests WHERE request_id=${id} ORDER BY revision_number`;
const expireIn = (id: string, hours: number) =>
  sql`UPDATE quotes SET expires_at = now() + make_interval(secs => ${Math.round(hours * 3600)}) WHERE request_id=${id} AND status='sent'`;
const expiresInHours = async (id: string) => {
  const [q] = await sql`SELECT expires_at FROM quotes WHERE request_id=${id} AND status='sent'`;
  return (new Date(q!.expires_at).getTime() - Date.now()) / 3_600_000;
};

describe("sending a change request", () => {
  it("leaves the quote live and acceptable until the admin decides", async () => {
    const id = await quotedPlan();
    const sent = await suggest(id, { headcount: 6 });
    expect(sent.status).toBe(201);
    expect(sent.body.data).toMatchObject({ status: "awaiting_admin", proposed_headcount: 6, proposed_window: null });
    expect((await plan(id)).status).toBe("quoted");
    expect((await plan(id)).quote.status).toBe("sent");
    expect((await post(owner, `/requests/${id}/accept-quote`)).status).toBe(200);
  });

  it("refuses what is impossible on its face, and anyone but the organiser", async () => {
    const id = await quotedPlan();
    const same = (await plan(id)).quote.chosen_window;
    const soon = { start: new Date(Date.now() + 3_600_000).toISOString(), end: new Date(Date.now() + 7_200_000).toISOString() };
    const past = { start: daysFromNow(-1), end: daysFromNow(-0.9) };
    for (const [change, code] of [
      [{ chosen_window: past }, "suggestion_time_passed"],
      [{ chosen_window: soon }, "quote_time_too_soon"],
      [{ headcount: 0 }, "suggestion_headcount_invalid"],
      [{ headcount: 4, chosen_window: same }, "suggestion_unchanged"],
      [{}, "suggestion_empty"],
      [{ venue: "Elsewhere" }, "invalid_change_suggestion"],
    ] as const) {
      const r = await suggest(id, change);
      expect([r.status, r.body.error.code]).toEqual([400, code]);
    }
    expect((await suggest(id, { headcount: 5 }, m2)).body.error.code).toBe("plan_organiser_required");
    await post(owner, `/requests/${id}/accept-quote`);
    const accepted = await suggest(id, { headcount: 5 });
    expect([accepted.status, accepted.body.error.code]).toEqual([409, "suggestion_wrong_stage"]);
    const voting = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Voting", headcount_requested: 4, preferred_windows: [{ ...windowAt(6), preference: 0 }],
    });
    expect((await suggest(voting.body.data.id, { headcount: 5 })).body.error.code).toBe("suggestion_wrong_stage");
  });

  it("allows one open request at a time and replays the same intent", async () => {
    const id = await quotedPlan();
    const key = randomUUID();
    const first = await suggest(id, { headcount: 6 }, owner, key);
    const again = await suggest(id, { headcount: 6 }, owner, key);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect((await suggest(id, { headcount: 7 }, owner, key)).body.error.code).toBe("suggestion_intent_reused");
    expect((await suggest(id, { headcount: 7 })).body.error.code).toBe("suggestion_in_progress");
    const gone = await post(owner, `/requests/${id}/change-suggestions/${first.body.data.id}/withdraw`);
    expect(gone.body.data.status).toBe("withdrawn");
    expect((await post(owner, `/requests/${id}/change-suggestions/${first.body.data.id}/withdraw`)).body.error.code).toBe("suggestion_not_open");
    expect((await approve(first.body.data.id)).body.error.code).toBe("suggestion_not_open");
    expect((await post(owner, `/requests/${id}/change-suggestions/not-an-id/withdraw`)).body.error.code).toBe("invalid_id");
    expect((await suggest(id, { headcount: 7 })).status).toBe(201);
    await expect(sql`UPDATE plan_change_suggestions SET status='approved' WHERE id=${first.body.data.id}`).rejects.toMatchObject({ code: "P0044" });
  });

  it("shows the admin the open request on the detail page and in the queue", async () => {
    const id = await quotedPlan();
    await suggest(id, { headcount: 6, note: "Admin should see this" });
    const detail = (await get(admin, `/admin/requests/${id}`)).body.data;
    expect(detail.change_suggestions[0]).toMatchObject({ status: "awaiting_admin", note: "Admin should see this" });
    expect(detail.messages.at(-1)).toMatchObject({ kind: "suggestion", author_role: "organiser" });
    const row = (await get(admin, `/admin/queue?group_id=${groupId}`)).body.data.find((r: { id: string }) => r.id === id);
    expect(row.open_suggestions).toBe(1);
  });
});

describe("the admin decides", () => {
  it("on approval withdraws the quote, applies the change, keeps votes and opens the next revision", async () => {
    const id = await quotedPlan();
    const before = await plan(id);
    const next = windowAt(8);
    const sent = await suggest(id, { chosen_window: next, headcount: 6 });
    expect((await post(m2, `/admin/change-suggestions/${sent.body.data.id}/approve`, {})).status).toBe(403);
    expect((await approve(sent.body.data.id, { needs_new_price: false })).body.error.code).toBe("invalid_body");
    const done = await approve(sent.body.data.id);
    expect(done.status).toBe(200);
    expect(done.body.data.suggestion).toMatchObject({ status: "approved", needs_new_price: true });
    expect(done.body.data.quote_request).toMatchObject({ status: "awaiting_admin", revision_number: 1, requested_by: owner });

    const after = await plan(id);
    expect(after.status).toBe("queued");
    expect(after.headcount_requested).toBe(6);
    expect(after.preferred_windows[after.selected_window_index].start).toBe(next.start);
    expect(after.votes.map((v: { vote: string }) => v.vote)).toEqual(["in", "in"]);
    expect(after.headcount_confirmed).toBe(before.headcount_confirmed);
    expect(after.version).toBe(before.version + 1);
    const [old] = await sql`SELECT status FROM quotes WHERE request_id=${id}`;
    expect(old!.status).toBe("superseded");

    const priced = await post(admin, `/admin/requests/${id}/quote`, {
      ...lines, chosen_window: done.body.data.quote_request.snapshot.chosen_window, quote_request_id: done.body.data.quote_request.id,
    });
    expect(priced.status).toBe(201);
    expect((await plan(id)).status).toBe("quoted");
    expect((await approve(sent.body.data.id)).body.error.code).toBe("suggestion_not_open");
  });

  it("does not bump the plan version for a change of number only", async () => {
    const id = await quotedPlan();
    const before = await plan(id);
    const sent = await suggest(id, { headcount: 6 });
    expect((await approve(sent.body.data.id)).status).toBe(200);
    const after = await plan(id);
    expect(after.version).toBe(before.version);
    expect(after.headcount_confirmed).toBe(before.headcount_confirmed);
  });

  it("on refusal keeps the quote live and gives it at least a day when it is about to expire", async () => {
    const id = await quotedPlan();
    await expireIn(id, 2);
    const sent = await suggest(id, { headcount: 6 });
    const no = await refuse(sent.body.data.id, "The court only takes four");
    expect(no.status).toBe(200);
    expect(no.body.data).toMatchObject({ status: "refused", admin_reason: "The court only takes four" });
    expect((await plan(id)).status).toBe("quoted");
    expect((await plan(id)).quote.status).toBe("sent");
    expect(await expiresInHours(id)).toBeGreaterThan(23.9);
    const last = (await get(owner, `/requests/${id}/conversation`)).body.data.messages.at(-1);
    expect(last).toMatchObject({ kind: "decision", author_role: "admin" });
    expect(last.body).toContain("The court only takes four");
    expect((await quoteRows(id)).length).toBe(1);
  });

  it("leaves a quote with plenty of time as it was", async () => {
    const id = await quotedPlan();
    const was = await expiresInHours(id);
    const sent = await suggest(id, { headcount: 6 });
    await refuse(sent.body.data.id);
    expect(Math.abs((await expiresInHours(id)) - was)).toBeLessThan(0.1);
  });

  it("allows three changes, then asks the group to plan again", async () => {
    const id = await quotedPlan();
    for (let n = 1; n <= 3; n++) {
      const sent = await suggest(id, { chosen_window: windowAt(6 + n), headcount: 4 + n });
      const done = await approve(sent.body.data.id);
      expect(done.body.data.quote_request.revision_number).toBe(n);
      const q = await post(admin, `/admin/requests/${id}/quote`, {
        ...lines, chosen_window: done.body.data.quote_request.snapshot.chosen_window, quote_request_id: done.body.data.quote_request.id,
      });
      expect(q.status).toBe(201);
    }
    expect((await plan(id)).headcount_requested).toBe(7);
    const fourth = await suggest(id, { headcount: 9 });
    expect([fourth.status, fourth.body.error.code]).toEqual([409, "quote_revision_limit"]);
    const workflow = (await get(owner, `/requests/${id}/quote-workflow`)).body.data;
    expect(workflow.revisions).toMatchObject({ used: 3, remaining: 0 });

    // A note can still be sent; only asking for a new price is refused.
    const note = await suggest(id, { note: "Is there parking?" });
    expect(note.status).toBe(201);
    expect((await approve(note.body.data.id, { needs_new_price: true })).body.error.code).toBe("quote_revision_limit");
    expect((await approve(note.body.data.id, { needs_new_price: false })).status).toBe(200);
  });

  it("checks the time again on approval", async () => {
    const id = await quotedPlan();
    const start = new Date(Date.now() + 25 * 3_600_000);
    const sent = await suggest(id, { chosen_window: { start: start.toISOString(), end: new Date(start.getTime() + 3_600_000).toISOString() } });
    expect(sent.status).toBe(201);
    // The proposal is immutable, so age it with the guard switched off for this one statement.
    await sql.begin(async (tx) => {
      await tx`SET LOCAL session_replication_role = 'replica'`;
      await tx`UPDATE plan_change_suggestions SET proposed_window = ${JSON.stringify({
        start: new Date(Date.now() + 3_600_000).toISOString(), end: new Date(Date.now() + 7_200_000).toISOString(),
      })} WHERE id=${sent.body.data.id}`;
    });
    expect((await approve(sent.body.data.id)).body.error.code).toBe("quote_time_too_soon");
    expect((await plan(id)).status).toBe("quoted");
  });

  it("rejects a quote request still waiting and opens the next revision", async () => {
    const id = await reviewPlan();
    const asked = await post(owner, `/requests/${id}/quote-requests`, { idempotency_key: randomUUID() });
    const sent = await suggest(id, { headcount: 6 });
    const done = await approve(sent.body.data.id);
    expect(done.body.data.quote_request.revision_number).toBe(1);
    const rows = await quoteRows(id);
    expect(rows[0]).toMatchObject({ status: "rejected", error: "superseded_by_change" });
    expect(rows[1]).toMatchObject({ status: "awaiting_admin", requested_by: owner });
    const stale = await post(admin, `/admin/requests/${id}/quote`, {
      ...lines, chosen_window: asked.body.data.snapshot.chosen_window, quote_request_id: asked.body.data.id,
    });
    expect(stale.body.error.code).toBe("quote_request_not_open");
  });

  it("only updates a plan that was never priced, and uses no change", async () => {
    const id = await reviewPlan();
    const sent = await suggest(id, { headcount: 6 });
    const done = await approve(sent.body.data.id);
    expect(done.status).toBe(200);
    expect(done.body.data.quote_request).toBeNull();
    expect((await plan(id)).headcount_requested).toBe(6);
    expect((await quoteRows(id)).length).toBe(0);
  });
});

describe("a request that is only a note", () => {
  it("is accepted whether or not the conversation is open", async () => {
    const id = await quotedPlan();
    const closed = await suggest(id, { note: "Can we bring a cake?" });
    expect(closed.status).toBe(201);
    expect(closed.body.data).toMatchObject({ proposed_window: null, proposed_headcount: null, note: "Can we bring a cake?" });
    await refuse(closed.body.data.id);
    await post(admin, `/admin/requests/${id}/conversation/open`, {});
    expect((await suggest(id, { note: "And candles?" })).status).toBe(201);
  });

  it("needs the admin's explicit choice, and keeping the quote changes nothing and uses no change", async () => {
    const id = await quotedPlan();
    await expireIn(id, 2);
    const before = await plan(id);
    const sent = await suggest(id, { note: "Wheelchair access, please" });
    expect((await approve(sent.body.data.id)).body.error.code).toBe("price_choice_required");
    const done = await approve(sent.body.data.id, { needs_new_price: false });
    expect(done.status).toBe(200);
    expect(done.body.data.suggestion).toMatchObject({ status: "approved", needs_new_price: false, quote_request_id: null });
    expect(done.body.data.quote_request).toBeNull();
    const after = await plan(id);
    expect(after.status).toBe("quoted");
    expect(after.quote.id).toBe(before.quote.id);
    expect(after.quote.status).toBe("sent");
    expect(after.version).toBe(before.version);
    expect(await expiresInHours(id)).toBeGreaterThan(23.9);
    expect((await get(owner, `/requests/${id}/quote-workflow`)).body.data.revisions.used).toBe(0);
  });

  it("follows the change path when the admin says it needs a new price", async () => {
    const id = await quotedPlan();
    const before = await plan(id);
    const sent = await suggest(id, { note: "Add shuttlecocks" });
    const done = await approve(sent.body.data.id, { needs_new_price: true });
    expect(done.status).toBe(200);
    expect(done.body.data.quote_request).toMatchObject({ revision_number: 1, status: "awaiting_admin", snapshot: { headcount: 4 } });
    const after = await plan(id);
    expect(after.status).toBe("queued");
    expect(after.version).toBe(before.version);
    expect(after.headcount_confirmed).toBe(2);
    const priced = await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Court and shuttlecocks", qty: 1, unit_cents: 9000 }],
      chosen_window: done.body.data.quote_request.snapshot.chosen_window, quote_request_id: done.body.data.quote_request.id,
    });
    expect(priced.status).toBe(201);
    expect(priced.body.data.total_cents).toBe(9800);
    expect((await get(owner, `/requests/${id}/quote-workflow`)).body.data.revisions.used).toBe(1);
  });

  it("is how a rejected quote is asked for again", async () => {
    const id = await quotedPlan();
    await post(owner, `/requests/${id}/reject-quote`, { quote_id: (await plan(id)).quote.id });
    const sent = await suggest(id, { note: "Please try a cheaper slot length" });
    const done = await approve(sent.body.data.id, { needs_new_price: true });
    expect(done.body.data.quote_request.revision_number).toBe(1);
  });
});

describe("what else closes or protects an open request", () => {
  const status = async (sid: string) => (await sql`SELECT status FROM plan_change_suggestions WHERE id=${sid}`)[0]!.status;

  it("accepting the quote withdraws it", async () => {
    const id = await quotedPlan();
    const sent = await suggest(id, { headcount: 6 });
    expect((await post(owner, `/requests/${id}/accept-quote`)).status).toBe(200);
    expect(await status(sent.body.data.id)).toBe("withdrawn");
    expect((await approve(sent.body.data.id)).body.error.code).toBe("suggestion_not_open");
  });

  it("cancelling the plan, or the admin declining it, withdraws it", async () => {
    const cancelled = await quotedPlan();
    const a = await suggest(cancelled, { headcount: 6 });
    expect((await post(owner, `/requests/${cancelled}/cancel`)).status).toBe(200);
    expect(await status(a.body.data.id)).toBe("withdrawn");
    const declined = await quotedPlan();
    const b = await suggest(declined, { headcount: 6 });
    expect((await post(admin, `/admin/requests/${declined}/transition`, { to: "declined", reason: "Closed" })).status).toBe(200);
    expect(await status(b.body.data.id)).toBe("withdrawn");
  });

  it("the expiry cron leaves a quoted plan alone while a request waits", async () => {
    const id = await quotedPlan();
    const sent = await suggest(id, { headcount: 6 });
    await expireIn(id, -1);
    await cronTick();
    expect((await plan(id)).status).toBe("quoted");
    await refuse(sent.body.data.id);
    await cronTick();
    expect((await plan(id)).status).toBe("quoted");
    expect(await expiresInHours(id)).toBeGreaterThan(23.9);
  });

  it("the expiry cron also leaves a queued plan whose time passed while a request waits", async () => {
    const id = await reviewPlan();
    const sent = await suggest(id, { chosen_window: windowAt(9) });
    expect(sent.status).toBe(201);
    // Age only this plan: a future clock would expire other test files' plans too.
    await sql`UPDATE activity_requests SET preferred_windows=${JSON.stringify([{ ...windowAt(-2), preference: 0 }])} WHERE id=${id}`;
    await cronTick();
    expect((await plan(id)).status).toBe("queued");
  });
});

describe("the old direct revision", () => {
  it("is replaced by a change request", async () => {
    const id = await quotedPlan();
    const r = await post(owner, `/requests/${id}/quote-requests`, {
      idempotency_key: randomUUID(), revision: { chosen_window: windowAt(8), headcount: 5 },
    });
    expect([r.status, r.body.error.code]).toEqual([409, "change_suggestion_required"]);
    expect((await plan(id)).status).toBe("quoted");
  });
});
