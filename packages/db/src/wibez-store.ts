import type { Sql } from "postgres";
import { streaks, wibezScore, type AttendanceOutcome } from "@wibez/core";

/**
 * The SQL half of the Wibez meter. Shared by the API and the seed for the same
 * reason `priority-store.ts` is: a score computed one way in dev and another
 * way in production is worse than no score.
 *
 * Always recomputed from the source rows rather than incremented in place, so
 * correcting an attendance record fixes the score instead of skewing it.
 */
export async function recomputeWibez(sql: Sql, userId: string) {
  const [counts] = await sql`
    SELECT
      count(*) FILTER (WHERE outcome = 'attended')::int AS attended_count,
      count(*) FILTER (WHERE outcome = 'no_show')::int  AS no_show_count
    FROM attendance WHERE user_id = ${userId}::uuid`;

  const [{ conduct_flags }] = await sql`
    SELECT count(*)::int AS conduct_flags FROM reports
    WHERE reported_user_id = ${userId}::uuid AND status = 'resolved'`;

  // Oldest-first, because a streak is a run through time.
  const history = await sql`
    SELECT outcome FROM attendance
    WHERE user_id = ${userId}::uuid ORDER BY recorded_at ASC`;
  const run = streaks(history.map((h) => h.outcome as AttendanceOutcome));

  const score = wibezScore({
    attended_count: counts!.attended_count,
    no_show_count: counts!.no_show_count,
    conduct_flags,
  });

  const [row] = await sql`
    INSERT INTO wibez_scores (user_id, score, attended_count, no_show_count,
                              conduct_flags, current_streak, best_streak)
    VALUES (${userId}::uuid, ${score}, ${counts!.attended_count},
            ${counts!.no_show_count}, ${conduct_flags}, ${run.current}, ${run.best})
    ON CONFLICT (user_id) DO UPDATE SET
      score = EXCLUDED.score,
      attended_count = EXCLUDED.attended_count,
      no_show_count = EXCLUDED.no_show_count,
      conduct_flags = EXCLUDED.conduct_flags,
      current_streak = EXCLUDED.current_streak,
      best_streak = EXCLUDED.best_streak,
      updated_at = NOW()
    RETURNING *`;
  return row!;
}

export async function recomputeWibezForGroup(sql: Sql, groupId: string) {
  const members = await sql`
    SELECT user_id FROM group_members WHERE group_id = ${groupId}::uuid AND left_at IS NULL`;
  for (const m of members) await recomputeWibez(sql, m.user_id as string);
  return members.length;
}

export async function recomputeAllWibez(sql: Sql) {
  const users = await sql`SELECT id FROM users WHERE deleted_at IS NULL`;
  for (const u of users) await recomputeWibez(sql, u.id as string);
  return users.length;
}
