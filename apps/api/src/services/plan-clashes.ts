import { PLAN_CLASH_DEFAULT_DURATION_MS, overlapsPlanWindow, type PlanClashQuery, type PlanClashResult } from "@wibez/core";
import type { Actor } from "../middleware/auth";
import { sql } from "../db";

const CONFIRMED = new Set(["accepted", "booked", "self_serve"]);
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
  const proposed = { start, end: query.end ? Date.parse(query.end) : start + PLAN_CLASH_DEFAULT_DURATION_MS };
  const clashes: PlanClashResult["clashes"] = [];
  let unknown = 0;
  for (const row of rows) {
    const windows: unknown[] = Array.isArray(row.preferred_windows) ? row.preferred_windows : [];
    const selected = row.decided_at || CONFIRMED.has(row.status) ? [windows[row.selected_window_index ?? 0]] : windows;
    let valid = 0;
    for (const value of selected) {
      const window = value as { start?: unknown; end?: unknown } | undefined;
      if (!window || typeof window.start !== "string") continue;
      const from = Date.parse(window.start);
      const missingEnd = window.end === undefined || window.end === null || window.end === "";
      const to = missingEnd ? from + PLAN_CLASH_DEFAULT_DURATION_MS : typeof window.end === "string" ? Date.parse(window.end) : NaN;
      if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue;
      valid++;
      if (overlapsPlanWindow(proposed, { start: from, end: to })) clashes.push({
        request_id: row.id, start: new Date(from).toISOString(), end: new Date(to).toISOString(),
        state: CONFIRMED.has(row.status) ? "confirmed" : "pending",
      });
    }
    if (!valid) unknown++;
  }
  // Stable order; repeated equivalent candidate windows do not duplicate warnings.
  const unique = [...new Map(clashes.map(item => [`${item.request_id}:${item.start}:${item.end}`, item])).values()]
    .sort((a, b) => a.start.localeCompare(b.start) || a.request_id.localeCompare(b.request_id));
  return { clashes: unique.slice(0, MAX_RESULTS), has_more: unique.length > MAX_RESULTS, unknown_time_count: unknown };
}
