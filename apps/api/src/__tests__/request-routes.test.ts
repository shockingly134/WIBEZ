import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { priorityScore, type PriorityInput } from "@wibez/core";
import { sql } from "../db";
import { cronTick } from "../services/cron";
import { recomputePriority } from "../services/priority";
import { cleanupUsers, daysFromNow, get, makeUser, patch, post, put } from "./helpers";

/**
 * The request routes — ARCHITECTURE §3 and §4.
 *
 * These are the five claims the queue rests on: the vote gate holds, a plan
 * that needs no booking never reaches the console, an edit cannot rewrite what
 * an admin is already working, the stored score is exactly what the pure
 * function says it is, and the cron moves scores without an event.
 */

let owner: string, m2: string, m3: string, m4: string, m5: string, admin: string;
let groupId: string;
const created: string[] = [];

const ACTIVITY = "rr-badminton";

const window = (days: number) => [{
  start: daysFromNow(days), end: daysFromNow(days + 0.1), preference: 0,
}];

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser();
  m4 = await makeUser(); m5 = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, m2, m3, m4, m5, admin);

  const g = await post(owner, "/groups", { name: "Route Group" });
  groupId = g.body.data.id;
  const token = g.body.data.invite.token;
  for (const u of [m2, m3, m4, m5]) await post(u, `/invites/${token}/accept`);

  // Its own activity type: `simplicity` reads the shared venues table, and a
  // type another test file owns would make this file's scores depend on
  // whether that file had run yet.
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Route Hall', '2 Route Rd', ${ACTIVITY}, TRUE)`;
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql`DELETE FROM venues WHERE activity_type = ${ACTIVITY}`;
  await sql.end();
});

async function newRequest(overrides: Record<string, unknown> = {}) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: ACTIVITY,
    title: "Badminton on Saturday",
    preferred_windows: window(7),
    headcount_requested: 4,
    budget_per_head_cents: 1500,
    ...overrides,
  });
  return r.body.data;
}

const voteIn = (users: string[], id: string) =>
  Promise.all(users.map((u) => post(u, `/requests/${id}/votes`, { vote: "in" })));

describe("POST /requests/:id/submit", () => {
  it("refuses to queue a request at 40% confirmed", async () => {
    // Two of five is 0.4 — under MIN_COMMITMENT_TO_QUEUE, so the host chases.
    const req = await newRequest({ headcount_requested: 5 });
    await voteIn([owner, m2], req.id);

    const r = await post(owner, `/requests/${req.id}/submit`);
    expect(r.body.data.request.status).toBe("voting");
    expect(r.body.data.request.queued_at).toBeNull();
    expect(r.body.data.priority.override.rule).toBe("insufficient_commitment");
  });

  it("never lets a needs_booking=false plan enter the queue", async () => {
    const req = await newRequest({ needs_booking: false });
    await voteIn([owner, m2, m3, m4], req.id);

    const r = await post(owner, `/requests/${req.id}/submit`);
    expect(r.body.data.request.status).toBe("self_serve");
    expect(r.body.data.request.queued_at).toBeNull();

    // And it is absent from the console, which is the claim that matters.
    const queue = await get(admin, "/admin/queue");
    expect(queue.body.data.map((row: { id: string }) => row.id)).not.toContain(req.id);
  });

  it("stores exactly what priority.ts returns for the same fixture", async () => {
    const req = await newRequest({ headcount_requested: 4, budget_per_head_cents: 1500 });
    await voteIn([owner, m2, m3, m4], req.id);
    await post(owner, `/requests/${req.id}/submit`);

    // Pin the clock. Both `urgency` and `staleness` move continuously, so two
    // evaluations a second apart legitimately disagree in the 5th decimal.
    const now = new Date();
    await recomputePriority(req.id, now);

    const [row] = await sql`
      SELECT priority_score::float8 AS score, queued_at, status
      FROM activity_requests WHERE id = ${req.id}::uuid`;
    expect(row!.status).toBe("queued");

    // Built by hand from what the fixture is, not from what the API gathered —
    // a second call through `priorityInputFor` would only prove it agrees with
    // itself.
    const input: PriorityInput = {
      now,
      status: "queued",
      preferred_windows: req.preferred_windows,
      headcount_requested: 4,
      headcount_confirmed: 4,
      member_wibez_scores: [60, 60, 60, 60, 60], // five members, all at the default
      budget_per_head_cents: 1500,
      queued_at: new Date(row!.queued_at as string).toISOString(),
      activity_type: ACTIVITY,
      bookable_activity_types: [ACTIVITY],
      needs_booking: true,
      has_unresolved_report: false,
      quote_expires_at: null,
      quote_answered: false,
    };

    expect(Number(row!.score)).toBeCloseTo(priorityScore(input).score, 5);
  });
});

describe("PATCH /requests/:id", () => {
  it("edits a draft", async () => {
    const req = await newRequest();
    const r = await patch(owner, `/requests/${req.id}`, {
      title: "Badminton, moved",
      budget_per_head_cents: 2500,
    });
    expect(r.status).toBe(200);
    expect(r.body.data.request.title).toBe("Badminton, moved");
    expect(r.body.data.request.budget_per_head_cents).toBe(2500);
    // Value is a priority component, so an edit has to rescore.
    expect(Number(r.body.data.request.priority_score))
      .toBeGreaterThan(Number(req.priority_score));
  });

  it("refuses to edit a queued request, with a typed 409", async () => {
    const req = await newRequest();
    await voteIn([owner, m2, m3, m4], req.id);
    await post(owner, `/requests/${req.id}/submit`);

    const r = await patch(owner, `/requests/${req.id}`, { title: "Too late" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("request_not_editable");

    // Not a silent no-op: the row is untouched.
    const after = await get(owner, `/requests/${req.id}`);
    expect(after.body.data.title).toBe("Badminton on Saturday");
  });

  it("rejects an empty body rather than reporting success", async () => {
    const req = await newRequest();
    expect((await patch(owner, `/requests/${req.id}`, {})).status).toBe(400);
  });

  // A changed time is a material edit (migration 0016): the votes cast on the
  // old windows are superseded rather than trimmed and kept, because a yes to
  // Saturday is not a yes to Sunday.
  it("asks for fresh votes when the windows change", async () => {
    const req = await newRequest({
      preferred_windows: [...window(7), ...window(9)],
    });
    await post(m2, `/requests/${req.id}/votes`, { vote: "in", window_prefs: [0, 1] });

    await patch(owner, `/requests/${req.id}`, { preferred_windows: window(7) });

    const r = await get(owner, `/requests/${req.id}`);
    expect(r.body.data.version).toBe(2);
    expect(r.body.data.votes).toEqual([]);
    expect(r.body.data.headcount_confirmed).toBe(0);
    expect(r.body.data.window_tallies).toHaveLength(1);
  });
});

describe("GET /requests/:id", () => {
  it("returns per-window tallies and the confirmed headcount", async () => {
    const req = await newRequest({ preferred_windows: [...window(7), ...window(9)] });
    await post(owner, `/requests/${req.id}/votes`, { vote: "in", window_prefs: [0] });
    await post(m2, `/requests/${req.id}/votes`, { vote: "in", window_prefs: [0, 1] });
    await post(m3, `/requests/${req.id}/votes`, { vote: "maybe", window_prefs: [1] });
    await post(m4, `/requests/${req.id}/votes`, { vote: "out", window_prefs: [0, 1] });

    const r = await get(owner, `/requests/${req.id}`);
    expect(r.body.data.window_tallies).toEqual([
      { index: 0, in: 2, maybe: 0, out: 0 },
      { index: 1, in: 1, maybe: 1, out: 0 },
    ]);
    expect(r.body.data.vote_tally).toEqual({ in: 2, maybe: 1, out: 1 });
    // The derived count and the stored column must never disagree.
    expect(r.body.data.confirmed).toBe(r.body.data.headcount_confirmed);
    expect(r.body.data.headcount_confirmed).toBe(2);
  });
});

describe("GET /admin/queue", () => {
  it("ranks by priority_score descending", async () => {
    const r = await get(admin, "/admin/queue");
    expect(r.status).toBe(200);
    const scores = r.body.data.map((row: { priority_score: string }) => Number(row.priority_score));
    expect([...scores].sort((a: number, b: number) => b - a)).toEqual(scores);
  });

  it("403s a member — the guard is on the route, not the routing", async () => {
    expect((await get(owner, "/admin/queue")).status).toBe(403);
  });
});

/**
 * expiry.test.ts ticks the same cron from another worker, and the advisory
 * lock turns the loser of that race into a skipped tick. Wait for the lock
 * rather than read someone else's tick as a failure of this one.
 */
async function tickWhenFree() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const tick = await cronTick();
    if (!tick.skipped) return tick;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The cron lock never came free");
}

describe("the 15-minute cron", () => {
  it("moves an aged request's score and leaves closed ones alone", async () => {
    const aged = await newRequest();
    await voteIn([owner, m2, m3, m4], aged.id);
    await post(owner, `/requests/${aged.id}/submit`);

    // A draft is not an open status, so the cron must not rescore it.
    const untouched = await newRequest();

    const before = await sql`
      SELECT priority_score::float8 AS score FROM activity_requests
      WHERE id = ${aged.id}::uuid`;
    const untouchedBefore = await sql`
      SELECT priority_score::float8 AS score, updated_at FROM activity_requests
      WHERE id = ${untouched.id}::uuid`;

    // Two days in the queue. Nothing wrote to the request when that happened,
    // which is exactly why the cron exists.
    await sql`
      UPDATE activity_requests SET queued_at = now() - interval '48 hours'
      WHERE id = ${aged.id}::uuid`;

    const tick = await tickWhenFree();
    expect(tick.skipped).toBe(false);
    expect(tick.recomputed).toBeGreaterThan(0);

    const after = await sql`
      SELECT priority_score::float8 AS score FROM activity_requests
      WHERE id = ${aged.id}::uuid`;
    const untouchedAfter = await sql`
      SELECT priority_score::float8 AS score, updated_at FROM activity_requests
      WHERE id = ${untouched.id}::uuid`;

    // 48 of 72 staleness hours, weighted 0.10 — about +0.067.
    expect(Number(after[0]!.score)).toBeGreaterThan(Number(before[0]!.score));
    expect(Number(untouchedAfter[0]!.score)).toBe(Number(untouchedBefore[0]!.score));
    expect(untouchedAfter[0]!.updated_at).toEqual(untouchedBefore[0]!.updated_at);
  });

  it("is idempotent — a second tick writes the same scores", async () => {
    const req = await newRequest();
    await voteIn([owner, m2, m3, m4], req.id);
    await post(owner, `/requests/${req.id}/submit`);

    await tickWhenFree();
    const first = await sql`
      SELECT priority_score::float8 AS score FROM activity_requests
      WHERE id = ${req.id}::uuid`;
    await tickWhenFree();
    const second = await sql`
      SELECT priority_score::float8 AS score FROM activity_requests
      WHERE id = ${req.id}::uuid`;

    // Only staleness moved, and not enough in a few milliseconds to round up.
    expect(Number(second[0]!.score)).toBe(Number(first[0]!.score));
  });

  it("makes a concurrent tick a no-op rather than a second writer", async () => {
    const reserved = await sql.reserve();
    try {
      await reserved`SELECT pg_advisory_lock(${0x5749_425a}::bigint)`;
      const blocked = await cronTick();
      expect(blocked.skipped).toBe(true);
      expect(blocked.recomputed).toBe(0);
    } finally {
      await reserved`SELECT pg_advisory_unlock(${0x5749_425a}::bigint)`;
      reserved.release();
    }
  });
});
