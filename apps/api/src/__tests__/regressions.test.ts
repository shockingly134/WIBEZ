import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, patch, post, put, quotePlan } from "./helpers";

/**
 * One test per bug found in the 2026-08-26 hunt. Grouped by what went wrong
 * rather than by route, because the same mistake showed up in several places
 * and the pattern is the thing worth remembering.
 */

let a: string, b: string, outsider: string, admin: string, groupId: string, inviteToken: string;
/** Quote requests are capped per organiser per day, so each priced plan gets its own organiser. */
const organiserOf = new Map<string, string>();
const created: string[] = [];

const WINDOW = { start: daysFromNow(7), end: daysFromNow(7.1) };

beforeAll(async () => {
  a = await makeUser(); b = await makeUser();
  outsider = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(a, b, outsider, admin);
  const g = await post(a, "/groups", { name: "Regression Group" });
  groupId = g.body.data.id;
  inviteToken = g.body.data.invite.token;
  await post(b, `/invites/${g.body.data.invite.token}/accept`);
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Regression Hall', '8 Test Rd', 'badminton', TRUE)
            ON CONFLICT DO NOTHING`;
});

afterAll(async () => {
  await sql`DELETE FROM posts WHERE author_id = ANY(${created}::uuid[])`;
  await sql`DELETE FROM venues WHERE name = 'Regression Hall'`;
  await cleanupUsers(created);
  await sql.end();
});

async function newRequest(over: Record<string, unknown> = {}, by = a) {
  const r = await post(by, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Regression",
    preferred_windows: [{ ...WINDOW, preference: 0 }],
    headcount_requested: 2, budget_per_head_cents: 1500, ...over,
  });
  return r.body.data.id as string;
}

async function underReview() {
  const o = await makeUser();
  created.push(o);
  await post(o, `/invites/${inviteToken}/accept`);
  const id = await newRequest({ venue_preference: "Regression Hall" }, o);
  organiserOf.set(id, o);
  await put(a, `/requests/${id}/vote`, { vote: "in" });
  await put(b, `/requests/${id}/vote`, { vote: "in" });
  await post(o, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
  await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
  return id;
}

async function quoted() {
  const id = await underReview();
  await quotePlan(organiserOf.get(id)!, admin, id, {
    line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
  });
  return id;
}

/** The organiser asks for a quote, and gets back the request the admin must price. */
const askQuote = (id: string) =>
  post(organiserOf.get(id)!, `/requests/${id}/quote-requests`, { idempotency_key: randomUUID() });

/** A second price for a plan already quoted goes through an approved change request (a new headcount). */
async function requote(id: string, line_items: { label: string; qty: number; unit_cents: number }[]) {
  const sent = await post(organiserOf.get(id)!, `/requests/${id}/change-suggestions`, { idempotency_key: randomUUID(), headcount: 3 });
  const approved = await post(admin, `/admin/change-suggestions/${sent.body.data.id}/approve`, {});
  const change = approved.body.data.quote_request;
  return post(admin, `/admin/requests/${id}/quote`, {
    line_items, chosen_window: change.snapshot.chosen_window, quote_request_id: change.id,
  });
}

/** The activity payment the console needs to see before it will book (4200 + S$2 x 2 heads). */
const paid = (id: string) => sql`
  INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status, captured_at)
  VALUES (${a}, ${id}, 'activity', 'paynow', 4600, 'captured', now())`;

// ── Actions people repeat ────────────────────────────────────────────────────
// Buttons a real person taps twice must not answer with a state-machine error.

describe("repeated actions are idempotent", () => {
  it("submitting again while still gathering votes returns the request", async () => {
    // 1 of 4 confirmed, so it stays in voting rather than queueing.
    const id = await newRequest({ headcount_requested: 4 });
    await put(a, `/requests/${id}/vote`, { vote: "in" });
    await post(a, `/requests/${id}/submit`);
    const again = await post(a, `/requests/${id}/submit`);
    expect(again.status).toBe(200);
    expect(again.body.data.request.status).toBe("voting");
  });

  it("accepting the same quote twice is not an error for a permitted caller", async () => {
    const id = await quoted();
    await post(organiserOf.get(id)!, `/requests/${id}/accept-quote`);
    const again = await post(organiserOf.get(id)!, `/requests/${id}/accept-quote`);
    expect(again.status).toBe(200);
    expect(again.body.data.status).toBe("accepted");
  });
});

// ── Blocking ─────────────────────────────────────────────────────────────────
// Filtering the feed query was not enough: every route reachable by post id had
// to enforce it too, or blocking only hid the contact from the person who asked
// for it.

describe("a block is enforced on every route, not only the feed", () => {
  async function blockedPost() {
    const p = await post(b, "/posts", { kind: "recap", caption: "hidden" });
    await post(a, "/blocks", { user_id: b });
    return p.body.data.id as string;
  }
  const unblock = () => del(a, `/blocks/${b}`);

  it("hides the post itself", async () => {
    const id = await blockedPost();
    expect((await get(a, `/posts/${id}`)).status).toBe(404);
    await unblock();
  });

  it("refuses a like", async () => {
    const id = await blockedPost();
    expect((await post(a, `/posts/${id}/like`)).status).toBe(404);
    await unblock();
  });

  it("refuses an unlike", async () => {
    const p = await post(b, "/posts", { kind: "recap", caption: "x" });
    await post(a, `/posts/${p.body.data.id}/like`);
    await post(a, "/blocks", { user_id: b });
    expect((await del(a, `/posts/${p.body.data.id}/like`)).status).toBe(404);
    await unblock();
  });

  it("refuses a comment", async () => {
    const id = await blockedPost();
    expect((await post(a, `/posts/${id}/comments`, { body: "hi" })).status).toBe(404);
    await unblock();
  });

  it("refuses registering and withdrawing interest", async () => {
    const p = await post(b, "/posts", {
      kind: "open_event", caption: "e", activity_type: "bowling",
      event_at: daysFromNow(5), capacity: 5,
    });
    await put(a, `/posts/${p.body.data.id}/interest`, { status: "joined" });
    await post(a, "/blocks", { user_id: b });
    expect((await put(a, `/posts/${p.body.data.id}/interest`, {})).status).toBe(404);
    expect((await del(a, `/posts/${p.body.data.id}/interest`)).status).toBe(404);
    await unblock();
  });

  it("refuses blocking an account that has been deleted", async () => {
    const doomed = await makeUser();
    created.push(doomed);
    await del(doomed, "/me");
    expect((await post(a, "/blocks", { user_id: doomed })).status).toBe(404);
  });
});

// ── Authorisation ────────────────────────────────────────────────────────────

describe("authorisation gaps", () => {
  it("a report naming a group requires the reporter to be in it", async () => {
    // Otherwise anyone could stall any group's queue through the §4 hard rule.
    const r = await post(outsider, "/reports", {
      reported_user_id: b, reason: "conduct", group_id: groupId,
    });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("not_a_member");
  });

  it("a report naming a group requires the reported person to be in it too", async () => {
    const r = await post(a, "/reports", {
      reported_user_id: outsider, reason: "conduct", group_id: groupId,
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("not_in_group");
  });

  it("a platform admin cannot vote and inflate a group's headcount", async () => {
    // An admin may read any group, but commitment feeds the queue ranking.
    const id = await newRequest();
    await put(a, `/requests/${id}/vote`, { vote: "in" });
    const v = await put(admin, `/requests/${id}/vote`, { vote: "in" });
    expect(v.status).toBe(403);
    const detail = await get(a, `/requests/${id}`);
    expect(detail.body.data.headcount_confirmed).toBe(1);
  });

  it("a comment can only be deleted through the post it belongs to", async () => {
    const p1 = await post(a, "/posts", { kind: "recap", caption: "p1" });
    const p2 = await post(a, "/posts", { kind: "recap", caption: "p2" });
    const cm = await post(a, `/posts/${p1.body.data.id}/comments`, { body: "on p1" });
    expect((await del(a, `/posts/${p2.body.data.id}/comments/${cm.body.data.id}`)).status)
      .toBe(404);
  });
});

// ── Archived groups ──────────────────────────────────────────────────────────

describe("an archived group is closed for writes", () => {
  async function archived() {
    const g = await post(a, "/groups", { name: "Archived" });
    await post(a, `/groups/${g.body.data.id}/archive`);
    return g.body.data.id as string;
  }

  it("refuses a new request", async () => {
    const id = await archived();
    const r = await post(a, `/groups/${id}/requests`, {
      activity_type: "badminton", title: "Too late",
      preferred_windows: [{ ...WINDOW, preference: 0 }], headcount_requested: 2,
    });
    expect(r.body.error.code).toBe("group_archived");
  });

  it("refuses a new invite link", async () => {
    const id = await archived();
    expect((await post(a, `/groups/${id}/invites`, {})).body.error.code).toBe("group_archived");
  });

  it("refuses a post on its behalf", async () => {
    const id = await archived();
    const r = await post(a, "/posts", { kind: "recap", caption: "x", group_id: id });
    expect(r.body.error.code).toBe("group_archived");
  });
});

// ── Money ────────────────────────────────────────────────────────────────────
// Every one of these left a row behind that said something untrue.

describe("money records stay consistent", () => {
  it("a quote the state machine rejects leaves no quote row behind", async () => {
    const id = await underReview();
    const asked = await askQuote(id);
    await post(admin, `/admin/requests/${id}/transition`, { to: "declined", reason: "x" });
    await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
      chosen_window: asked.body.data.snapshot.chosen_window, quote_request_id: asked.body.data.id,
    });
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM quotes WHERE request_id = ${id}`;
    expect(n).toBe(0);
  });

  it("re-quoting supersedes the old price instead of leaving two live", async () => {
    const id = await quoted();
    await requote(id, [{ label: "Second", qty: 1, unit_cents: 5000 }]);
    const rows = await sql`SELECT status FROM quotes WHERE request_id = ${id}`;
    expect(rows.filter((r) => r.status === "sent")).toHaveLength(1);
    expect(rows.filter((r) => r.status === "superseded")).toHaveLength(1);
  });

  it("a stale quote does not expire a request that has a live newer one", async () => {
    const id = await quoted();

    // The replacement is issued first, and only the superseded quote is aged.
    // Doing it the other way round leaves a moment where the newest quote on
    // the request is the expired one, and `/admin/cron/tick` is global — a tick
    // from another test file landing in that gap expired the request and made
    // this fail only when the whole suite ran.
    await requote(id, [{ label: "New", qty: 1, unit_cents: 5000 }]);
    await sql`
      UPDATE quotes SET expires_at = NOW() - interval '1 hour'
      WHERE request_id = ${id} AND status = 'superseded'`;

    await post(admin, "/admin/cron/tick");
    const [row] = await sql`SELECT status FROM activity_requests WHERE id = ${id}`;
    expect(row!.status).toBe("quoted");
  });

  it("booking twice leaves one booking, not two", async () => {
    const id = await quoted();
    await post(organiserOf.get(id)!, `/requests/${id}/accept-quote`);
    await paid(id);
    await post(admin, `/admin/requests/${id}/book`, { vendor: "Regression Hall" });
    await post(admin, `/admin/requests/${id}/book`, { vendor: "Regression Hall" });
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM bookings WHERE request_id = ${id}`;
    expect(n).toBe(1);
  });

  it("refuses a total that could not fit the column", async () => {
    const id = await underReview();
    const asked = await askQuote(id);
    const q = await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Huge", qty: 1000000, unit_cents: 2000000000 }],
      chosen_window: asked.body.data.snapshot.chosen_window, quote_request_id: asked.body.data.id,
    });
    expect(q.status).toBe(400);
    expect(q.body.error.code).toBe("total_out_of_range");
  });

  it("refuses a quote window that ends before it starts", async () => {
    const id = await underReview();
    const asked = await askQuote(id);
    const q = await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
      chosen_window: { start: daysFromNow(9), end: daysFromNow(7) }, quote_request_id: asked.body.data.id,
    });
    // A backwards window can no longer get past the confirmed-time check, which runs first.
    expect(q.status).toBe(409);
    expect(q.body.error.code).toBe("quote_time_mismatch");
    expect((await sql`SELECT 1 FROM quotes WHERE request_id = ${id}`)).toHaveLength(0);
  });

  it("refuses a venue that does not do the requested activity", async () => {
    await sql`INSERT INTO venues (name, address, activity_type, bookable)
              VALUES ('Wrong Sport', '9 Test Rd', 'kayaking', TRUE) ON CONFLICT DO NOTHING`;
    const [v] = await sql`SELECT id FROM venues WHERE name = 'Wrong Sport'`;
    const id = await quoted();
    await post(organiserOf.get(id)!, `/requests/${id}/accept-quote`);
    const r = await post(admin, `/admin/requests/${id}/book`, {
      vendor: "Wrong Sport", venue_id: v!.id,
    });
    await sql`DELETE FROM venues WHERE name = 'Wrong Sport'`;
    expect(r.body.error.code).toBe("venue_activity_mismatch");
  });
});

// ── Concurrency ──────────────────────────────────────────────────────────────

describe("limits hold when everyone acts at once", () => {
  it("an invite cannot be used past its cap", async () => {
    const g = await post(a, "/groups", { name: "Invite Race" });
    const token = g.body.data.invite.token;
    await sql`UPDATE group_invites SET max_uses = 1 WHERE token = ${token}`;
    const racers = await Promise.all([makeUser(), makeUser(), makeUser()]);
    created.push(...racers);
    const results = await Promise.all(racers.map((u) => post(u, `/invites/${token}/accept`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it("an open event cannot be joined past capacity", async () => {
    const p = await post(a, "/posts", {
      kind: "open_event", caption: "race", activity_type: "bowling",
      event_at: daysFromNow(5), capacity: 2,
    });
    const racers = await Promise.all([makeUser(), makeUser(), makeUser()]);
    created.push(...racers);
    const results = await Promise.all(
      racers.map((u) => put(u, `/posts/${p.body.data.id}/interest`, { status: "joined" })),
    );
    // Capacity 2, and the host holds one of the seats.
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });
});

// ── Bad input is the caller's fault, not a server error ──────────────────────

describe("malformed input answers 400, never 500", () => {
  it("a path id that is not a uuid", async () => {
    const r = await get(a, "/groups/not-a-uuid");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_id");
  });

  it("a queue filter that is not a status", async () => {
    const r = await get(admin, "/admin/queue?status=nonsense");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("unknown_status");
  });

  it("a non-numeric limit, on the feed and on the console", async () => {
    expect((await get(a, "/feed?limit=abc")).body.error.code).toBe("invalid_limit");
    expect((await get(admin, "/admin/queue?limit=abc")).body.error.code).toBe("invalid_limit");
  });

  it("a feed cursor that is not a timestamp", async () => {
    expect((await get(a, "/feed?before=not-a-date")).body.error.code).toBe("invalid_cursor");
  });

  it("a vote preferring a window that does not exist", async () => {
    const id = await newRequest();
    const v = await put(a, `/requests/${id}/vote`, { vote: "in", window_prefs: [0, 99] });
    expect(v.body.error.code).toBe("unknown_window");
  });

  it("a proposed window that ends before it starts", async () => {
    const r = await post(a, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Backwards",
      preferred_windows: [{ start: daysFromNow(9), end: daysFromNow(7), preference: 0 }],
      headcount_requested: 2,
    });
    expect(r.status).toBe(400);
  });
});

// ── Text that is only whitespace is not text ─────────────────────────────────

describe("whitespace-only text is rejected everywhere", () => {
  it("a group name", async () => {
    expect((await post(a, "/groups", { name: "   " })).status).toBe(400);
  });

  it("a request title", async () => {
    const r = await post(a, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "  ",
      preferred_windows: [{ ...WINDOW, preference: 0 }], headcount_requested: 2,
    });
    expect(r.status).toBe(400);
  });

  it("a comment body", async () => {
    const p = await post(a, "/posts", { kind: "recap", caption: "x" });
    expect((await post(a, `/posts/${p.body.data.id}/comments`, { body: "   " })).status)
      .toBe(400);
  });

  it("a display name", async () => {
    expect((await patch(a, "/me/profile", { display_name: "  " })).status).toBe(400);
  });
});

// ── Votes and attendance ─────────────────────────────────────────────────────

describe("voting and attendance windows", () => {
  it("voting closes once the request is resolved", async () => {
    const id = await newRequest();
    await post(a, `/requests/${id}/cancel`);
    const v = await put(a, `/requests/${id}/vote`, { vote: "in" });
    expect(v.body.error.code).toBe("voting_closed");
  });

  it("attendance can still be recorded for someone who left afterwards", async () => {
    // They attended. Leaving the group later does not change that, and their
    // meter should say so.
    const id = await quoted();
    await post(organiserOf.get(id)!, `/requests/${id}/accept-quote`);
    await paid(id);
    await post(admin, `/admin/requests/${id}/book`, { vendor: "Regression Hall" });
    await sql`UPDATE group_members SET left_at = NOW()
              WHERE group_id = ${groupId} AND user_id = ${b}`;
    const r = await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: b, outcome: "attended" }],
    });
    await sql`UPDATE group_members SET left_at = NULL
              WHERE group_id = ${groupId} AND user_id = ${b}`;
    expect(r.status).toBe(201);
  });
});
