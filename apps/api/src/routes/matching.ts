import { Hono } from "hono";
import { z } from "zod";
import {
  MAX_GROUP_SIZE, MIN_GROUP_SIZE, QUIZ, QUIZ_VERSION,
  formGroups, quizComplete, scoreQuiz, suggestGroupName,
  type Candidate,
} from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, ok } from "../http";
import { requireAdmin, requireAuth } from "../middleware/auth";
import { matchmakingEnabled } from "../env";
import {
  DEFAULT_INVITE_MAX_USES, DEFAULT_INVITE_TTL_DAYS, inviteToken,
} from "../services/groups";

/**
 * Matchmaking — the one path where strangers meet strangers.
 *
 * PRODUCT §8 is unambiguous that the safety layer ships before this does, so
 * every precondition is a check here rather than a line in a document:
 *
 *   - the whole router is behind a flag that is off by default
 *   - phone verification is mandatory on this path, unlike the invite path
 *   - blocks are a hard constraint inside group formation
 *   - a group is never formed below four people
 *   - a matched group's first meet must be somewhere a stranger can leave
 *
 * The invite path is much lower risk — those people already know each other —
 * which is why it opened first and why none of this applies to it.
 */
export const matchingRoutes = new Hono();

/**
 * Scoped to this router's own paths, NOT `*`.
 *
 * These routers are mounted at "/", so `use("*")` would attach the middleware to
 * every path in the application — the flag would close the whole API rather
 * than this feature. That is exactly what happened on the first pass here, and
 * `chatRoutes` had the same shape hidden behind a flag that happened to be on
 * in tests.
 */
const MATCHING_PATHS = ["/matching/*", "/admin/matching/*"] as const;

for (const path of MATCHING_PATHS) {
  matchingRoutes.use(path, async (c, next) => {
    if (!matchmakingEnabled()) {
      throw forbidden(
        "matchmaking_closed",
        "Matchmaking isn't open yet. Start a group and send the link instead.",
      );
    }
    await next();
  });
  matchingRoutes.use(path, requireAuth);
}

/** Everything that must be true before someone can be matched with a stranger. */
async function eligibility(userId: string) {

  const [phone] = await sql`
    SELECT 1 FROM verifications
    WHERE user_id = ${userId}::uuid AND kind = 'phone' AND status = 'verified'`;

  const [quiz] = await sql`
    SELECT answers FROM personality WHERE user_id = ${userId}::uuid`;

  const [openReport] = await sql`
    SELECT 1 FROM reports
    WHERE reported_user_id = ${userId}::uuid AND status IN ('open', 'investigating')`;

  return {
    phone_verified: Boolean(phone),
    quiz_done: Boolean(quiz) && quizComplete((quiz!.answers ?? {}) as Record<string, number>),
    no_open_report: !openReport,
  };
}

const blockingReason = (e: Awaited<ReturnType<typeof eligibility>>) =>
  !e.phone_verified ? ["phone_not_verified",
      "Verify your phone number first. Meeting strangers is the one place we insist on it."]
  : !e.quiz_done ? ["quiz_incomplete", "Finish the quiz so we know who to put you with."]
  : !e.no_open_report ? ["report_open",
      "There's an open report involving you. We'll come back to you once it's been looked at."]
  : null;

matchingRoutes.get("/matching/quiz", async (c) => {
  const actor = c.get("actor");
  const [saved] = await sql`
    SELECT answers, traits, quiz_version FROM personality WHERE user_id = ${actor.id}`;
  return ok(c, {
    version: QUIZ_VERSION,
    questions: QUIZ,
    answers: saved?.answers ?? {},
    /** Stale answers still show, but the quiz asks again when it has changed. */
    needs_retake: saved ? saved.quiz_version !== QUIZ_VERSION : true,
  });
});

matchingRoutes.put("/matching/quiz", async (c) => {
  const actor = c.get("actor");
  const parsed = z.object({
    answers: z.record(z.number().int().min(0).max(4)),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "Answers are 0 to 4 per question");

  if (!quizComplete(parsed.data.answers)) {
    throw badRequest("quiz_incomplete", "Answer every question");
  }

  const traits = scoreQuiz(parsed.data.answers);
  const [row] = await sql`
    INSERT INTO personality (user_id, quiz_version, traits, answers)
    VALUES (${actor.id}, ${QUIZ_VERSION}, ${JSON.stringify(traits)},
            ${JSON.stringify(parsed.data.answers)})
    ON CONFLICT (user_id) DO UPDATE SET
      quiz_version = EXCLUDED.quiz_version,
      traits = EXCLUDED.traits,
      answers = EXCLUDED.answers,
      completed_at = NOW()
    RETURNING traits, quiz_version, completed_at`;
  return ok(c, row);
});

matchingRoutes.get("/matching/pool", async (c) => {
  const actor = c.get("actor");
  const [entry] = await sql`
    SELECT activity_types, neighbourhood, availability, status, joined_at
    FROM match_pool WHERE user_id = ${actor.id}`;
  const elig = await eligibility(actor.id);

  const [{ waiting }] = await sql`
    SELECT count(*)::int AS waiting FROM match_pool WHERE status = 'waiting'`;

  return ok(c, {
    entry: entry ?? null,
    eligibility: elig,
    blocked_by: blockingReason(elig)?.[0] ?? null,
    /** So "nothing has happened" reads as a queue rather than as a failure. */
    pool_size: waiting,
    min_group_size: MIN_GROUP_SIZE,
  });
});

matchingRoutes.post("/matching/pool", async (c) => {
  const actor = c.get("actor");

  const elig = await eligibility(actor.id);
  const blocked = blockingReason(elig);
  if (blocked) throw forbidden(blocked[0]!, blocked[1]!);

  const parsed = z.object({
    activity_types: z.array(z.string().min(1).max(50)).min(1).max(10),
    availability: z.array(z.string().min(1).max(30)).min(1).max(21),
    neighbourhood: z.string().max(100).nullable().optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", "Pick at least one activity and one time you're free");
  }

  const [row] = await sql`
    INSERT INTO match_pool (user_id, activity_types, neighbourhood, availability, status)
    VALUES (${actor.id}, ${parsed.data.activity_types},
            ${parsed.data.neighbourhood ?? null},
            ${JSON.stringify(parsed.data.availability)}, 'waiting')
    ON CONFLICT (user_id) DO UPDATE SET
      activity_types = EXCLUDED.activity_types,
      neighbourhood = EXCLUDED.neighbourhood,
      availability = EXCLUDED.availability,
      status = 'waiting',
      joined_at = NOW()
    RETURNING *`;
  return ok(c, row, 201);
});

matchingRoutes.delete("/matching/pool", async (c) => {
  const actor = c.get("actor");
  await sql`DELETE FROM match_pool WHERE user_id = ${actor.id}`;
  return ok(c, { left: true });
});

/**
 * A batched run, not a live match.
 *
 * Matching one person the moment they join would mean the first four people in
 * the pool always become a group regardless of fit. Batching lets the pool fill
 * enough for the scoring to mean something, and it keeps a human in the loop on
 * the one path where strangers meet.
 */
matchingRoutes.post("/admin/matching/run", requireAdmin, async (c) => {
  const parsed = z.object({
    dry_run: z.boolean().default(false),
    min_score: z.number().min(0).max(1).default(0),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "dry_run and min_score are optional");

  /**
   * The pool is read inside the transaction that places people, under a lock
   * that one run holds at a time (B30). Read outside it, two overlapping runs
   * saw the same waiting people and could put one person in two groups. A dry
   * run writes nothing, so it neither takes nor waits for the lock.
   */
  const run = async (tx: typeof sql) => {
    if (!parsed.data.dry_run) {
      await tx`SELECT pg_advisory_xact_lock(hashtext('wibez.match_run'))`;
    }

    // Only people who still clear every gate. Eligibility can lapse while waiting:
    // a report opened yesterday takes someone out of today's run.
    const rows = await tx`
      SELECT mp.user_id, mp.activity_types, mp.availability, mp.neighbourhood, mp.joined_at,
             coalesce(p.traits, '{}') AS traits,
             coalesce((
               SELECT array_agg(x) FROM (
                 SELECT blocked_id AS x FROM blocks WHERE blocker_id = mp.user_id
                 UNION
                 SELECT blocker_id FROM blocks WHERE blocked_id = mp.user_id
               ) b
             ), '{}') AS blocked
      FROM match_pool mp
      JOIN users u ON u.id = mp.user_id AND u.deleted_at IS NULL
      JOIN personality p ON p.user_id = mp.user_id
      JOIN verifications v ON v.user_id = mp.user_id
        AND v.kind = 'phone' AND v.status = 'verified'
      WHERE mp.status = 'waiting'
        AND NOT EXISTS (
          SELECT 1 FROM reports r
          WHERE r.reported_user_id = mp.user_id AND r.status IN ('open', 'investigating')
        )
      ORDER BY mp.joined_at
      ${parsed.data.dry_run ? tx`` : tx`FOR UPDATE OF mp`}`;

    const pool: Candidate[] = rows.map((r) => ({
      user_id: r.user_id as string,
      activity_types: (r.activity_types ?? []) as string[],
      availability: (r.availability ?? []) as string[],
      neighbourhood: r.neighbourhood as string | null,
      traits: r.traits as Candidate["traits"],
      blocked: (r.blocked ?? []) as string[],
      joined_at: new Date(r.joined_at as string).toISOString(),
    }));

    const result = formGroups(pool, {
      minSize: MIN_GROUP_SIZE,
      maxSize: MAX_GROUP_SIZE,
      minScore: parsed.data.min_score,
    });

    if (parsed.data.dry_run) return { dry: true as const, result, pool };

    const [matchRun] = await tx`
      INSERT INTO match_runs (pool_size, groups_formed, unmatched, note)
      VALUES (${pool.length}, ${result.groups.length}, ${result.unmatched.length},
              ${result.groups.length === 0
                ? `Pool of ${pool.length}; nobody reached ${MIN_GROUP_SIZE} compatible people.`
                : null})
      RETURNING id`;

    const groups: { id: string; name: string; members: number }[] = [];

    for (const formed of result.groups) {
      // Claimed before anything is built on them: a person already placed is
      // not 'waiting', and a short claim aborts the whole run.
      const claimed = await tx`
        UPDATE match_pool SET status = 'matched'
        WHERE user_id = ANY(${formed.members}::uuid[]) AND status = 'waiting'
        RETURNING user_id`;
      if (claimed.length !== formed.members.length) {
        throw conflict("match_pool_changed", "The pool changed during the run. Run it again.");
      }

      const neighbourhood = pool.find((p) => p.user_id === formed.members[0])?.neighbourhood;
      const name = suggestGroupName(formed.shared_activities, neighbourhood);

      const [group] = await tx`
        INSERT INTO groups (name, kind, created_by, neighbourhood)
        VALUES (${name}, 'matched', ${formed.members[0]}, ${neighbourhood ?? null})
        RETURNING id, name`;

      await tx`INSERT INTO group_members ${tx(
        formed.members.map((user_id) => ({
          group_id: group!.id, user_id, role: "member" as const,
        })),
      )}`;
      await tx`INSERT INTO threads (group_id, firestore_path)
               VALUES (${group!.id}, ${`groups/${group!.id}/messages`})`;
      // A matched group still gets a link — people bring friends once they click.
      await tx`INSERT INTO group_invites (group_id, token, created_by, expires_at, max_uses)
               VALUES (${group!.id}, ${inviteToken()}, ${formed.members[0]},
                       ${new Date(Date.now() + DEFAULT_INVITE_TTL_DAYS * 86_400_000).toISOString()},
                       ${DEFAULT_INVITE_MAX_USES})`;

      await tx`INSERT INTO match_results ${tx(
        formed.members.map((user_id) => ({
          run_id: matchRun!.id, user_id, group_id: group!.id, score: String(formed.score),
        })),
      )}`;

      groups.push({ id: group!.id, name: group!.name, members: formed.members.length });
    }

    return { dry: false as const, result, pool, run_id: matchRun!.id as string, groups };
  };

  const outcome = await sql.begin((tx) => run(tx as unknown as typeof sql));

  if (outcome.dry) {
    return ok(c, { ...outcome.result, pool_size: outcome.pool.length, dry_run: true });
  }
  return ok(c, {
    run_id: outcome.run_id,
    groups: outcome.groups,
    pool_size: outcome.pool.length,
    unmatched: outcome.result.unmatched.length,
  }, 201);
});

matchingRoutes.get("/admin/matching/runs", requireAdmin, async (c) => {
  const rows = await sql`
    SELECT r.*, (SELECT count(*)::int FROM match_results mr WHERE mr.run_id = r.id) AS placed
    FROM match_runs r ORDER BY r.ran_at DESC LIMIT 30`;
  return ok(c, rows);
});
