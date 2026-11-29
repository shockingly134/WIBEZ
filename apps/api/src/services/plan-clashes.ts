import { CONFIRMED_STATUSES, chosenTime, overlapsPlanWindow, timeOptions, withDefaultEnd, type PlanClashQuery, type PlanClashResult } from "@wibez/core";
import type { Actor } from "../middleware/auth";
import { sql } from "../db";

const MAX_RESULTS = 100;

/** No caller-supplied user identity; current membership and current explicit yes votes only. */
export async function privatePlanClashes(actor: Actor, query: PlanClashQuery): Promise<PlanClashResult> {
  const rows = await sql`SELECT r.id, r.status, r.preferred_windows, r.selected_window_index, r.decided_at
    FROM activity_requests r
    JOIN request_votes v ON v.request_id=r.id AND v.user_id=${actor.id}::uuid AND v.vote='in' AND v.plan_version=r.version
    JOIN group_members gm ON gm.group_id=r.group_id AND gm.user_id=${actor.id}::uuid AND gm.left_at IS NULL
    JOIN groups g ON g.id=r.group_id AND g.archived_at IS NULL
    WHERE r.status IN ('voting','queued','under_review','info_needed','quoted','accepted','booked','self_serve','held')
      ${query.exclude_request_id ? sql`AND r.id<>${query.exclude_request_id}::uuid` : sql``}`;
  const start = Date.parse(query.start);
  const proposed = withDefaultEnd({ start, end: query.end ? Date.parse(query.end) : null });
  const clashes: PlanClashResult["clashes"] = [];
  let unknown = 0;
  for (const row of rows) {
    // A plan with a chosen time occupies that time; one still choosing may occupy any of its options.
    const facts = { status: row.status as string, decided_at: row.decided_at, preferred_windows: row.preferred_windows, selected_window_index: row.selected_window_index };
    const chosen = chosenTime(facts);
    const occupied = chosen ? [chosen] : row.decided_at || CONFIRMED_STATUSES.has(facts.status) ? [] : timeOptions(facts);
    if (!occupied.length) { unknown++; continue; }
    for (const time of occupied.map(withDefaultEnd)) {
      if (overlapsPlanWindow(proposed, time)) clashes.push({
        request_id: row.id, start: new Date(time.start).toISOString(), end: new Date(time.end).toISOString(),
        state: CONFIRMED_STATUSES.has(facts.status) ? "confirmed" : "pending",
      });
    }
  }
  // Stable order; repeated equivalent candidate windows do not duplicate warnings.
  const unique = [...new Map(clashes.map(item => [`${item.request_id}:${item.start}:${item.end}`, item])).values()]
    .sort((a, b) => a.start.localeCompare(b.start) || a.request_id.localeCompare(b.request_id));
  return { clashes: unique.slice(0, MAX_RESULTS), has_more: unique.length > MAX_RESULTS, unknown_time_count: unknown };
}
