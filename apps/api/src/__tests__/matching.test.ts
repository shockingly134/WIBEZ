import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { MIN_GROUP_SIZE, QUIZ } from "@wibez/core";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, post, put } from "./helpers";

/**
 * Matchmaking is the one path where strangers meet strangers, so most of what
 * is worth testing here is what it refuses to do.
 */
const FULL_QUIZ = Object.fromEntries(QUIZ.map((q) => [q.id, 2]));

let admin: string;
const created: string[] = [];

/** Someone who clears every gate: verified, quiz done, in the pool. */
async function eligible(over: Record<string, unknown> = {}) {
  const id = await makeUser();
  created.push(id);
  await sql`INSERT INTO verifications (user_id, kind, status, verified_at)
            VALUES (${id}, 'phone', 'verified', NOW())`;
  await put(id, "/matching/quiz", { answers: FULL_QUIZ });
  await post(id, "/matching/pool", {
    activity_types: ["badminton"], availability: ["sat-evening"],
    neighbourhood: "Tampines", ...over,
  });
  return id;
}

beforeAll(async () => {
  process.env.MATCHMAKING_ENABLED = "true";
  admin = await makeUser({ role: "admin" });
  created.push(admin);
});

/**
 * Matched groups are only ever created by this file, so clearing them between
 * tests keeps assertions about "how many exist" about this test rather than
 * about whatever ran before it.
 */
async function clearMatched() {
  await sql`DELETE FROM match_results`;
  await sql`DELETE FROM match_runs`;
  await sql`DELETE FROM match_pool`;
  await sql`DELETE FROM request_votes WHERE request_id IN (
              SELECT id FROM activity_requests WHERE group_id IN
                (SELECT id FROM groups WHERE kind = 'matched'))`;
  await sql`DELETE FROM activity_requests WHERE group_id IN
              (SELECT id FROM groups WHERE kind = 'matched')`;
  await sql`DELETE FROM group_invites WHERE group_id IN
              (SELECT id FROM groups WHERE kind = 'matched')`;
  await sql`DELETE FROM threads WHERE group_id IN
              (SELECT id FROM groups WHERE kind = 'matched')`;
  await sql`DELETE FROM group_members WHERE group_id IN
              (SELECT id FROM groups WHERE kind = 'matched')`;
  await sql`DELETE FROM groups WHERE kind = 'matched'`;
}

beforeEach(async () => {
  process.env.MATCHMAKING_ENABLED = "true";
  await clearMatched();
});

afterAll(async () => {
  delete process.env.MATCHMAKING_ENABLED;
  await clearMatched();
  await sql`DELETE FROM personality WHERE user_id = ANY(${created}::uuid[])`;
  await sql`DELETE FROM verifications WHERE user_id = ANY(${created}::uuid[])`;
  await cleanupUsers(created);
  await sql.end();
});

describe("the flag", () => {
  it("closes matchmaking, and only matchmaking", async () => {
    // The gate is scoped to this router's paths. Mounted at "/", a `use("*")`
    // would have closed the entire API instead.
    process.env.MATCHMAKING_ENABLED = "false";
    const u = await makeUser();
    created.push(u);

    const closed = await get(u, "/matching/pool");
    expect(closed.status).toBe(403);
    expect(closed.body.error.code).toBe("matchmaking_closed");

    // Everything else still works.
    expect((await get(u, "/groups")).status).toBe(200);
    expect((await get(u, "/me/profile")).status).toBe(200);
    expect((await post(u, "/groups", { name: "Still Works" })).status).toBe(201);
  });
});

describe("the quiz", () => {
  it("hands back the questions and remembers the answers", async () => {
    const u = await makeUser();
    created.push(u);

    const blank = await get(u, "/matching/quiz");
    expect(blank.body.data.questions).toHaveLength(QUIZ.length);
    expect(blank.body.data.needs_retake).toBe(true);

    await put(u, "/matching/quiz", { answers: FULL_QUIZ });
    const saved = await get(u, "/matching/quiz");
    expect(saved.body.data.needs_retake).toBe(false);
    expect(Object.keys(saved.body.data.answers)).toHaveLength(QUIZ.length);
  });

  it("refuses a half-finished quiz", async () => {
    const u = await makeUser();
    created.push(u);
    const partial = Object.fromEntries(QUIZ.slice(1).map((q) => [q.id, 2]));
    const r = await put(u, "/matching/quiz", { answers: partial });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("quiz_incomplete");
  });

  it("refuses an answer outside the scale", async () => {
    const u = await makeUser();
    created.push(u);
    const r = await put(u, "/matching/quiz", {
      answers: { ...FULL_QUIZ, [QUIZ[0]!.id]: 99 },
    });
    expect(r.status).toBe(400);
  });

  it("stores the raw answers, so a changed quiz can re-score them", async () => {
    const u = await makeUser();
    created.push(u);
    await put(u, "/matching/quiz", { answers: FULL_QUIZ });
    const [row] = await sql`SELECT answers, traits FROM personality WHERE user_id = ${u}`;
    expect(Object.keys(row!.answers as object)).toHaveLength(QUIZ.length);
    expect(Object.keys(row!.traits as object).length).toBeGreaterThan(0);
  });
});

describe("joining the pool", () => {
  it("refuses an unverified phone — the one place we insist", async () => {
    const u = await makeUser();
    created.push(u);
    await put(u, "/matching/quiz", { answers: FULL_QUIZ });
    const r = await post(u, "/matching/pool", {
      activity_types: ["badminton"], availability: ["sat-evening"],
    });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("phone_not_verified");
  });

  it("refuses someone who has not done the quiz", async () => {
    const u = await makeUser();
    created.push(u);
    await sql`INSERT INTO verifications (user_id, kind, status, verified_at)
              VALUES (${u}, 'phone', 'verified', NOW())`;
    const r = await post(u, "/matching/pool", {
      activity_types: ["badminton"], availability: ["sat-evening"],
    });
    expect(r.body.error.code).toBe("quiz_incomplete");
  });

  it("refuses someone with an open report against them", async () => {
    const reporter = await makeUser();
    const u = await eligible();
    created.push(reporter);
    await sql`INSERT INTO reports (reporter_id, reported_user_id, reason, status)
              VALUES (${reporter}, ${u}, 'conduct', 'open')`;
    await sql`DELETE FROM match_pool WHERE user_id = ${u}`;

    const r = await post(u, "/matching/pool", {
      activity_types: ["badminton"], availability: ["sat-evening"],
    });
    expect(r.body.error.code).toBe("report_open");
    await sql`DELETE FROM reports WHERE reported_user_id = ${u}`;
  });

  it("reports exactly which gate is closed", async () => {
    const u = await makeUser();
    created.push(u);
    const r = await get(u, "/matching/pool");
    expect(r.body.data.eligibility.phone_verified).toBe(false);
    expect(r.body.data.eligibility).not.toHaveProperty("over_18");
    expect(r.body.data.blocked_by).toBe("phone_not_verified");
  });

  it("shows how many are waiting, so an empty result reads as a queue", async () => {
    await eligible();
    const u = await eligible();
    const r = await get(u, "/matching/pool");
    expect(r.body.data.pool_size).toBeGreaterThanOrEqual(2);
    expect(r.body.data.min_group_size).toBe(MIN_GROUP_SIZE);
  });

  it("lets someone leave", async () => {
    const u = await eligible();
    await del(u, "/matching/pool");
    expect((await get(u, "/matching/pool")).body.data.entry).toBeNull();
  });

  it("refuses an entry with nothing to match on", async () => {
    const u = await makeUser();
    created.push(u);
    await sql`INSERT INTO verifications (user_id, kind, status, verified_at)
              VALUES (${u}, 'phone', 'verified', NOW())`;
    await put(u, "/matching/quiz", { answers: FULL_QUIZ });
    const r = await post(u, "/matching/pool", { activity_types: [], availability: [] });
    expect(r.status).toBe(400);
  });
});

describe("a run", () => {
  it("forms nothing below the minimum, and says why", async () => {
    for (let i = 0; i < MIN_GROUP_SIZE - 1; i++) await eligible();
    const r = await post(admin, "/admin/matching/run", {});
    expect(r.body.data.groups).toHaveLength(0);

    const runs = await get(admin, "/admin/matching/runs");
    expect(runs.body.data[0].note).toContain("compatible");
  });

  it("forms a real group once there are enough", async () => {
    const members: string[] = [];
    for (let i = 0; i < MIN_GROUP_SIZE; i++) members.push(await eligible());

    const r = await post(admin, "/admin/matching/run", {});
    expect(r.status).toBe(201);
    expect(r.body.data.groups).toHaveLength(1);
    expect(r.body.data.groups[0].members).toBe(MIN_GROUP_SIZE);

    const groupId = r.body.data.groups[0].id;
    const [group] = await sql`SELECT kind, first_meet_done FROM groups WHERE id = ${groupId}`;
    expect(group!.kind).toBe("matched");
    expect(group!.first_meet_done).toBe(false);

    // It behaves like any other group: a thread, an invite link, real members.
    const [thread] = await sql`SELECT 1 FROM threads WHERE group_id = ${groupId}`;
    expect(thread).toBeTruthy();
    const [invite] = await sql`SELECT 1 FROM group_invites WHERE group_id = ${groupId}`;
    expect(invite).toBeTruthy();
    expect((await get(members[0]!, `/groups/${groupId}`)).status).toBe(200);
  });

  it("takes matched people out of the pool", async () => {
    for (let i = 0; i < MIN_GROUP_SIZE; i++) await eligible();
    await post(admin, "/admin/matching/run", {});
    const [{ waiting }] = await sql`
      SELECT count(*)::int AS waiting FROM match_pool WHERE status = 'waiting'`;
    expect(waiting).toBe(0);
  });

  it("never puts two people who blocked each other in the same group", async () => {
    const a = await eligible();
    const b = await eligible();
    for (let i = 0; i < 4; i++) await eligible();
    await post(a, "/blocks", { user_id: b });

    const r = await post(admin, "/admin/matching/run", {});
    for (const g of r.body.data.groups) {
      const [rows] = await sql`
        SELECT array_agg(user_id) AS members FROM match_results WHERE group_id = ${g.id}`;
      const members = (rows!.members ?? []) as string[];
      expect(members.includes(a) && members.includes(b)).toBe(false);
    }
    await sql`DELETE FROM blocks WHERE blocker_id = ${a}`;
  });

  it("skips someone whose phone verification is missing at run time", async () => {
    const members: string[] = [];
    for (let i = 0; i < MIN_GROUP_SIZE; i++) members.push(await eligible());
    // Eligibility can lapse while waiting in the pool.
    await sql`DELETE FROM verifications WHERE user_id = ${members[0]}`;

    const r = await post(admin, "/admin/matching/run", { dry_run: true });
    expect(r.body.data.pool_size).toBe(MIN_GROUP_SIZE - 1);
    expect(r.body.data.groups).toHaveLength(0);
  });

  it("skips someone who picked up a report while waiting", async () => {
    const reporter = await makeUser();
    created.push(reporter);
    const members: string[] = [];
    for (let i = 0; i < MIN_GROUP_SIZE; i++) members.push(await eligible());
    await sql`INSERT INTO reports (reporter_id, reported_user_id, reason, status)
              VALUES (${reporter}, ${members[0]}, 'safety', 'open')`;

    const r = await post(admin, "/admin/matching/run", { dry_run: true });
    expect(r.body.data.pool_size).toBe(MIN_GROUP_SIZE - 1);
    await sql`DELETE FROM reports WHERE reported_user_id = ${members[0]}`;
  });

  it("a dry run changes nothing", async () => {
    for (let i = 0; i < MIN_GROUP_SIZE; i++) await eligible();
    const r = await post(admin, "/admin/matching/run", { dry_run: true });
    expect(r.body.data.dry_run).toBe(true);
    expect(r.body.data.groups.length).toBeGreaterThan(0);

    const [{ n }] = await sql`SELECT count(*)::int AS n FROM groups WHERE kind = 'matched'`;
    expect(n).toBe(0);
  });

  // B30: the pool used to be read outside the run's transaction, so two
  // overlapping runs could both see the same waiting people.
  it("places nobody twice when runs overlap", async () => {
    for (let i = 0; i < MIN_GROUP_SIZE * 2; i++) await eligible();
    const runs = await Promise.all(
      Array.from({ length: 4 }, () => post(admin, "/admin/matching/run", {})),
    );
    expect(runs.every((r) => r.status === 201)).toBe(true);

    const placements = await sql`
      SELECT user_id, count(*)::int AS n FROM match_results
      WHERE group_id IS NOT NULL GROUP BY user_id`;
    expect(placements.length).toBeGreaterThan(0);
    expect(placements.every((p) => p.n === 1)).toBe(true);
    const [{ groups }] = await sql`
      SELECT count(DISTINCT gm.group_id)::int AS groups FROM group_members gm
      JOIN groups g ON g.id = gm.group_id AND g.kind = 'matched'`;
    const [{ memberships }] = await sql`
      SELECT count(*)::int AS memberships FROM group_members gm
      JOIN groups g ON g.id = gm.group_id AND g.kind = 'matched'`;
    expect(memberships).toBe(placements.length);
    expect(groups).toBeGreaterThan(0);
  });

  it("is admin-only", async () => {
    const u = await eligible();
    expect((await post(u, "/admin/matching/run", {})).status).toBe(403);
  });
});

describe("a matched group's first meet", () => {
  async function matchedGroup() {
    const members: string[] = [];
    for (let i = 0; i < MIN_GROUP_SIZE; i++) members.push(await eligible());
    const r = await post(admin, "/admin/matching/run", {});
    return { groupId: r.body.data.groups[0].id as string, members };
  }

  const planFor = (groupId: string, owner: string, over: Record<string, unknown> = {}) =>
    post(owner, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "First meet",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: MIN_GROUP_SIZE, budget_per_head_cents: 1500, ...over,
    });

  it("must be somewhere public that we book", async () => {
    // Not someone's flat. These people have never met.
    const { groupId, members } = await matchedGroup();
    const req = await planFor(groupId, members[0]!, { needs_booking: false });
    for (const m of members) await put(m, `/requests/${req.body.data.id}/vote`, { vote: "in" });

    const r = await post(members[0]!, `/requests/${req.body.data.id}/submit`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("first_meet_must_be_public");
  });

  it("must have at least four people going", async () => {
    const { groupId, members } = await matchedGroup();
    const req = await planFor(groupId, members[0]!);
    await put(members[0]!, `/requests/${req.body.data.id}/vote`, { vote: "in" });

    const r = await post(members[0]!, `/requests/${req.body.data.id}/submit`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("first_meet_needs_four");
  });

  it("goes through once both hold", async () => {
    const { groupId, members } = await matchedGroup();
    const req = await planFor(groupId, members[0]!);
    for (const m of members) await put(m, `/requests/${req.body.data.id}/vote`, { vote: "in" });

    const r = await post(members[0]!, `/requests/${req.body.data.id}/submit`);
    expect(r.status).toBe(200);
    expect(r.body.data.request.status).toBe("queued");
  });

  it("applies to deciding as well as submitting", async () => {
    // Deciding bypasses the vote gate; it does not bypass this.
    const { groupId, members } = await matchedGroup();
    await sql`UPDATE group_members SET role = 'owner'
              WHERE group_id = ${groupId} AND user_id = ${members[0]}`;
    const req = await planFor(groupId, members[0]!, { needs_booking: false });

    const r = await post(members[0]!, `/requests/${req.body.data.id}/decide`, { window_index: 0, headcount: 3 });
    expect(r.body.error.code).toBe("first_meet_must_be_public");
  });

  it("lifts once the group has actually met", async () => {
    const { groupId, members } = await matchedGroup();
    await sql`UPDATE groups SET first_meet_done = TRUE WHERE id = ${groupId}`;

    const req = await planFor(groupId, members[0]!, { needs_booking: false });
    await put(members[0]!, `/requests/${req.body.data.id}/vote`, { vote: "in" });
    const r = await post(members[0]!, `/requests/${req.body.data.id}/submit`);
    expect(r.status).toBe(200);
  });

  it("never applies to an invite group", async () => {
    // Those people already know each other; the rules would be theatre.
    const owner = await makeUser();
    created.push(owner);
    const g = await post(owner, "/groups", { name: "Friends Already" });
    const req = await planFor(g.body.data.id, owner, {
      needs_booking: false, headcount_requested: 1,
    });
    await put(owner, `/requests/${req.body.data.id}/vote`, { vote: "in" });
    const r = await post(owner, `/requests/${req.body.data.id}/submit`);
    expect(r.body.data.request.status).toBe("self_serve");
  });
});
