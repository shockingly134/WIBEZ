import { z } from "zod";
import { PLAN_DEFAULT_DURATION_MS } from "./plan-policy";

export const PLAN_CLASH_BUFFER_MS = 30 * 60_000;
/** One default length for a time with no end (docs/PLAN-LIFECYCLE.md); was 3 hours here. */
export const PLAN_CLASH_DEFAULT_DURATION_MS = PLAN_DEFAULT_DURATION_MS;
export const PlanClashQuerySchema = z.object({
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }).optional(),
  exclude_request_id: z.string().uuid().optional(),
}).strict().refine(value => {
  const start = Date.parse(value.start);
  const end = value.end ? Date.parse(value.end) : start + PLAN_CLASH_DEFAULT_DURATION_MS;
  return Number.isFinite(start) && Number.isFinite(end) && end > start && end - start <= 31 * 86400_000;
}, { message: "Choose a valid time window of up to 31 days." });
export type PlanClashQuery = z.infer<typeof PlanClashQuerySchema>;
export const PlanClashResultSchema = z.object({
  clashes: z.array(z.object({
    request_id: z.string().uuid(), start: z.string().datetime(), end: z.string().datetime(),
    state: z.enum(["pending", "confirmed"]),
  })),
  has_more: z.boolean(),
  unknown_time_count: z.number().int().nonnegative(),
});
export type PlanClashResult = z.infer<typeof PlanClashResultSchema>;

/** Half-open intervals. Apply the travel buffer once, around the proposed window. */
export function overlapsPlanWindow(proposed: { start: number; end: number }, existing: { start: number; end: number }): boolean {
  return existing.start < proposed.end + PLAN_CLASH_BUFFER_MS && existing.end > proposed.start - PLAN_CLASH_BUFFER_MS;
}
