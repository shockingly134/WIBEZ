/**
 * The "in" headcount, counting current members only (DECISIONS 2026-11-27).
 *
 * A membership change recounts only plans still being organised: a booked,
 * no-booking or closed plan keeps the number it had as history. Votes themselves
 * are never removed here. Nothing here touches quotes, payments, shares or refunds.
 *
 * Lock order: plan, then group and membership, the order the money paths take.
 */
import { HEADCOUNT_STATUSES } from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { recomputePriority } from "./priority";

/**
 * Confirmed headcount is derived from the votes, never sent by the client.
 *
 * It does not look at the status, so that a vote accepted while the plan was
 * moving on still counts. A caller that has not just recorded a vote checks
 * countsCurrentMembers first.
 */
export async function syncHeadcount(requestId: string, connection: DatabaseSql = sql) {
  await connection`
    UPDATE activity_requests r SET headcount_confirmed = (
      SELECT count(*)::int FROM request_votes v
      JOIN group_members m ON m.group_id = r.group_id AND m.user_id = v.user_id AND m.left_at IS NULL
      WHERE v.request_id = r.id AND v.vote = 'in'
    ), updated_at = NOW()
    WHERE r.id = ${requestId}::uuid`;
}

/**
 * Locks the plans whose count a membership change can move: those still being
 * organised that this person is "in" for, in one group or in all of them. Call
 * it first in the transaction, before locking the group or the account.
 */
export async function lockPlansForRecount(tx: DatabaseSql, userId: string, groupId: string | null = null): Promise<string[]> {
  const rows = await tx`
    SELECT r.id FROM activity_requests r
    WHERE r.status::text = ANY(${[...HEADCOUNT_STATUSES]}::text[])
      AND (${groupId}::uuid IS NULL OR r.group_id = ${groupId}::uuid)
      AND EXISTS (SELECT 1 FROM request_votes v
                  WHERE v.request_id = r.id AND v.user_id = ${userId}::uuid AND v.vote = 'in')
    ORDER BY r.id
    FOR UPDATE OF r`;
  return rows.map((r) => r.id as string);
}

/** Call in the same transaction, after the membership has changed. */
export async function recountPlans(tx: DatabaseSql, planIds: readonly string[]) {
  for (const id of planIds) await syncHeadcount(id, tx);
}

/** After commit: commitment feeds the queue ranking. The change stands if this fails. */
export async function rescorePlans(planIds: readonly string[]) {
  for (const id of planIds) {
    await recomputePriority(id).catch(() => console.error("[headcount] priority recompute failed"));
  }
}
