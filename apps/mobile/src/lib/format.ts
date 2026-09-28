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
  draft:        "Draft",
  voting:       "Waiting on votes",
  queued:       "In the queue",
  under_review: "Being looked at",
  info_needed:  "We need a bit more",
  quoted:       "Quoted — your call",
  accepted:     "Booking it now",
  booked:       "Booked",
  declined:     "Couldn't book this one",
  expired:      "Expired",
  self_serve:   "You've got this one",
  cancelled:    "Cancelled",
  held:         "On hold",
};
