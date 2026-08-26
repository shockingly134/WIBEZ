import type { Sql } from "postgres";
import { priorityScore, type PriorityInput, type PriorityResult } from "@wibez/core";

/**
 * The SQL half of priority scoring.
 *
 * `packages/core/src/priority.ts` stays pure — this file gathers the facts it
 * needs. It lives here rather than in `apps/api` so the seed script and the API
 * compute scores exactly the same way; two implementations would drift and the
 * queue would rank differently depending on how a row was created.
 *
 * Takes the `sql` instance as an argument so the caller owns the connection.
 */

export async function bookableActivityTypes(sql: Sql): Promise<string[]> {
  const rows = await sql`
    SELECT DISTINCT activity_type FROM venues WHERE bookable = TRUE ORDER BY 1`;
  return rows.map((r) => r.activity_type as string);
}

export async function priorityInputFor(
  sql: Sql,
  requestId: string,
  now = new Date(),
  bookable?: string[],
): Promise<PriorityInput | null> {
  const [req] = await sql`
    SELECT r.*,
      (SELECT coalesce(array_agg(w.score), '{}')
         FROM group_members gm
         JOIN wibez_scores w ON w.user_id = gm.user_id
        WHERE gm.group_id = r.group_id AND gm.left_at IS NULL) AS scores,
      EXISTS (
        SELECT 1 FROM reports rep
         JOIN group_members gm2 ON gm2.user_id = rep.reported_user_id
        WHERE gm2.group_id = r.group_id AND gm2.left_at IS NULL
          AND rep.status IN ('open', 'investigating')
      ) AS has_unresolved_report,
      (SELECT expires_at FROM quotes q
        WHERE q.request_id = r.id ORDER BY created_at DESC LIMIT 1) AS quote_expires_at,
      (SELECT status FROM quotes q
        WHERE q.request_id = r.id ORDER BY created_at DESC LIMIT 1) AS quote_status
    FROM activity_requests r WHERE r.id = ${requestId}::uuid`;
  if (!req) return null;

  return {
    now,
    status: req.status,
    preferred_windows: (req.preferred_windows ?? []) as PriorityInput["preferred_windows"],
    headcount_requested: req.headcount_requested,
    headcount_confirmed: req.headcount_confirmed,
    member_wibez_scores: (req.scores ?? []) as number[],
    budget_per_head_cents: req.budget_per_head_cents,
    queued_at: req.queued_at ? new Date(req.queued_at).toISOString() : null,
    activity_type: req.activity_type,
    bookable_activity_types: bookable ?? (await bookableActivityTypes(sql)),
    needs_booking: req.needs_booking,
    has_unresolved_report: req.has_unresolved_report,
    quote_expires_at: req.quote_expires_at
      ? new Date(req.quote_expires_at).toISOString()
      : null,
    quote_answered: req.quote_status !== null && req.quote_status !== "sent",
  };
}

/**
 * Recomputes and stores `priority_score`. Returns the full result so callers
 * can act on the hard-rule override. Never changes status itself — that goes
 * through `transition_request()`.
 */
export async function recomputePriority(
  sql: Sql,
  requestId: string,
  now = new Date(),
  bookable?: string[],
): Promise<PriorityResult | null> {
  const input = await priorityInputFor(sql, requestId, now, bookable);
  if (!input) return null;
  const result = priorityScore(input);
  await sql`
    UPDATE activity_requests SET priority_score = ${result.score}, updated_at = NOW()
    WHERE id = ${requestId}::uuid`;
  return result;
}

/** Statuses whose score can still change, and therefore still needs recomputing. */
export const OPEN_STATUSES = [
  "voting", "queued", "under_review", "info_needed", "quoted", "held",
] as const;

/**
 * The 15-minute cron. Staleness moves without any event, so open scores drift
 * out of date on their own.
 */
export async function recomputeOpenRequests(sql: Sql, now = new Date()): Promise<number> {
  const bookable = await bookableActivityTypes(sql);
  const rows = await sql`
    SELECT id FROM activity_requests WHERE status::text = ANY(${[...OPEN_STATUSES]})`;
  for (const r of rows) await recomputePriority(sql, r.id as string, now, bookable);
  return rows.length;
}

/** Every request, whatever its status — used by the seed after it builds the queue. */
export async function recomputeAllRequests(sql: Sql, now = new Date()): Promise<number> {
  const bookable = await bookableActivityTypes(sql);
  const rows = await sql`SELECT id FROM activity_requests`;
  for (const r of rows) await recomputePriority(sql, r.id as string, now, bookable);
  return rows.length;
}
