import { isActivePlan, isUpcoming, chosenTime, type PlanFacts } from "@wibez/core";
import { sgCompactRange } from "./format";

/**
 * Pure helpers for where plans show (docs/PLAN-LIFECYCLE.md): Home's Upcoming
 * list and the chat's "Active plans" button. Plan policy decides what is
 * upcoming or active; this only orders and labels.
 */

const DAY_MS = 86_400_000;
const sgDayNumber = (ms: number) => {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(ms).split("-").map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / DAY_MS);
};

/** "Today", "Tomorrow" or "In N days" by Singapore date, plus the time range in Singapore time. */
export function upcomingWhen(time: { start: string; end: string }, now: number = Date.now()): { relative: string; range: string } {
  const days = sgDayNumber(Date.parse(time.start)) - sgDayNumber(now);
  const relative = days <= 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
  return { relative, range: sgCompactRange(time.start, time.end) };
}

/**
 * The plans behind a group chat's "Active plans" button: upcoming plans first,
 * soonest first, then plans still being organised in the order given. Closed
 * and completed plans are left out.
 */
export function stripPlans<T extends PlanFacts & { id: string }>(plans: readonly T[], now: number = Date.now()): T[] {
  const upcoming = plans.filter((p) => isUpcoming(p, now))
    .sort((a, b) => (chosenTime(a)?.start ?? 0) - (chosenTime(b)?.start ?? 0));
  const active = plans.filter((p) => isActivePlan(p, now));
  return [...upcoming, ...active];
}
