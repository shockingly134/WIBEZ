/** Everything is stored UTC and shown in Singapore time — CLAUDE.md rule 3. */
export const sgTime = (iso: string | Date, opts: Intl.DateTimeFormatOptions = {}) =>
  new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore", day: "numeric", month: "short",
    hour: "numeric", minute: "2-digit", ...opts,
  });

export const sgDate = (iso: string | Date) =>
  sgTime(iso, { weekday: "short", hour: undefined, minute: undefined });

/** Money is integer cents — CLAUDE.md rule 2. Never build one from a float. */
export const money = (cents: number) => `S$${(Math.trunc(cents) / 100).toFixed(2)}`;

export function relative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 7 ? `${days}d ago` : sgDate(iso);
}

/** The queue statuses a member is ever shown, in their words rather than ours. */
export const REQUEST_STATUS_COPY: Record<string, string> = {
  draft:        "Plan",
  voting:       "Review",
  queued:       "Confirmed · quote pending",
  under_review: "Confirmed · admin review",
  info_needed:  "We need a bit more",
  quoted:       "Quote",
  // Screens that know whether money has arrived say so (statusCopy in plan-card.ts).
  accepted:     "Quote accepted · not booked yet",
  booked:       "Booked",
  declined:     "Couldn't book this one",
  expired:      "Expired",
  self_serve:   "Confirmed",
  cancelled:    "Cancelled",
  held:         "On hold",
};

/* ── Singapore wall clock, by arithmetic ─────────────────────────────────────
 * Singapore is UTC+8 all year with no daylight saving, so shifting the instant
 * by eight hours and reading the UTC fields gives the Singapore wall clock on
 * any device, in any timezone, without depending on ICU data. */

export const SG_OFFSET_MS = 8 * 3_600_000;
const SG_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SG_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** The Singapore calendar date and clock time of an instant. `weekday` is 0 for Sunday. */
export function sgParts(at: number | string | Date) {
  const d = new Date(new Date(at).getTime() + SG_OFFSET_MS);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    weekday: d.getUTCDay(), hour: d.getUTCHours(), minute: d.getUTCMinutes(),
  };
}

/** The instant at which the Singapore wall clock reads the given date and time. */
export const sgInstant = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  Date.UTC(year, month - 1, day, hour, minute) - SG_OFFSET_MS;

/** "7pm", "7:30pm", "12am": a Singapore wall-clock time as people say it. */
export const sgClock = (p: { hour: number; minute: number }) => {
  const h = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h}${p.minute === 0 ? "" : `:${String(p.minute).padStart(2, "0")}`}${p.hour < 12 ? "am" : "pm"}`;
};
const dayLabel = (p: ReturnType<typeof sgParts>) => `${SG_WEEKDAYS[p.weekday]} ${p.day} ${SG_MONTHS[p.month - 1]}`;

/** "Sat 21 Nov, 7pm" in Singapore time. */
export function sgCompactStart(at: string | number | Date): string {
  const p = sgParts(at);
  return `${dayLabel(p)}, ${sgClock(p)}`;
}

/**
 * A time option on one line: "Thu 1 Oct, 11:28am–1:28pm", or with both dates
 * when it runs past midnight: "Sat 5 Dec, 10pm – Sun 6 Dec, 1am".
 */
export function sgCompactRange(startIso: string | number | Date, endIso: string | number | Date): string {
  const a = sgParts(startIso);
  const b = sgParts(endIso);
  if (a.year === b.year && a.month === b.month && a.day === b.day) {
    return `${dayLabel(a)}, ${sgClock(a)}–${sgClock(b)}`;
  }
  return `${dayLabel(a)}, ${sgClock(a)} – ${dayLabel(b)}, ${sgClock(b)}`;
}
