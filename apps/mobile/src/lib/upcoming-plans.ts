import { isActivePlan, isUpcoming, chosenTime, type PlanFacts } from "@wibez/core";
import { sgClock, sgCompactRange, sgParts } from "./format";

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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** The Upcoming card's date tile ("Dec" over 5) and the weekday with the times, all in Singapore time. */
export function dateTile(time: { start: string; end: string }): { month: string; day: number; when: string } {
  const a = sgParts(time.start), b = sgParts(time.end);
  return { month: MONTHS[a.month - 1]!, day: a.day, when: `${WEEKDAYS[a.weekday]}, ${sgClock(a)}–${sgClock(b)}` };
}

export type ActivityCoverKey = "cafe" | "dinner" | "bowling" | "karaoke";

/**
 * Which activity photo fits a plan, or null when none does. There are only a
 * few photos, so a plan with no good match gets none rather than a wrong one.
 */
export function activityCoverKey(title: string, activity = ""): ActivityCoverKey | null {
  const text = `${title} ${activity}`.toLowerCase();
  if (/bowl/.test(text)) return "bowling";
  if (/karaoke|ktv|sing/.test(text)) return "karaoke";
  if (/dinner|dining|food|omakase|kaiseki|restaurant|hawker|supper/.test(text)) return "dinner";
  if (/board.?game|meeple|cafe|coffee|brunch/.test(text)) return "cafe";
  return null;
}

export const goingLabel = (count: number) => `${count} going`;
