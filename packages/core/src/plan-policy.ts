/**
 * Plan policy: pure, read-only answers about a plan, shared by the API and the
 * app. Its stage, its chosen time, whether it is upcoming, and what may happen
 * to it now. See docs/PLAN-LIFECYCLE.md and GLOSSARY.md.
 *
 * It never changes a status. Postgres owns the legal moves through
 * transition_request() (DECISIONS 2026-08-25); the API enforces these answers
 * on top, and the app uses them to decide which buttons to show. A screen
 * loaded before the plan changed can still offer an action the server refuses.
 */

/** Declined and expired plans fall under "cancelled"; screens keep their own labels for them. */
export type PlanStage = "plan" | "review" | "confirmed" | "quote" | "finalised" | "booked" | "completed" | "cancelled";

/** What the policy needs to know about a plan. Rows from the API or the app both fit. */
export type PlanFacts = {
  status: string;
  /** Set when the organiser confirmed the time (/decide). */
  decided_at?: string | Date | null;
  preferred_windows?: unknown;
  selected_window_index?: number | null;
  /** Whether the admin has captured the payment. Unknown counts as not yet. */
  paid?: boolean;
};

/** Milliseconds since the epoch. `end` is null when the time has no readable end. */
export type PlanInterval = { start: number; end: number | null };

/** The one default length for a time with no end (the composer's options are 2 hours). */
export const PLAN_DEFAULT_DURATION_MS = 2 * 60 * 60_000;

const set = (...statuses: string[]): ReadonlySet<string> => new Set(statuses);

const REVIEW = set("queued", "under_review", "info_needed", "held");
const CLOSED = set("cancelled", "declined", "expired");

/** Committed to a time: reminders, calendar and confirmed clashes key on these. */
export const CONFIRMED_STATUSES = set("accepted", "booked", "self_serve");
/** Members may still vote (today's rule: the group can change its mind until review starts). */
export const VOTABLE_STATUSES = set("draft", "voting", "queued", "info_needed");
/** The organiser may still edit the plan or confirm its time. */
export const EDITABLE_STATUSES = set("draft", "voting");
/** A member may cancel from these (the transition table, 0001_queue_guard.sql); a booked plan only through the admin. */
export const CANCELLABLE_STATUSES = set(
  "draft", "voting", "queued", "under_review", "info_needed", "held", "quoted", "accepted", "self_serve",
);
/**
 * The statuses a plan can be done again from, for narrowing a query. canRebook
 * decides: booked and no-booking plans qualify only once their time has ended.
 */
export const REBOOKABLE_STATUSES = set("booked", "declined", "expired", "cancelled", "self_serve");

export const canVote = (status: string) => VOTABLE_STATUSES.has(status);
export const canEditPlan = (status: string) => EDITABLE_STATUSES.has(status);
export const canCancel = (status: string) => CANCELLABLE_STATUSES.has(status);

/**
 * Plans still being organised, whose "in" headcount follows the group as it is
 * now. A booked, no-booking or closed plan keeps its number as history
 * (DECISIONS 2026-11-27).
 */
export const HEADCOUNT_STATUSES = set(
  "draft", "voting", "queued", "under_review", "info_needed", "held", "quoted", "accepted",
);
export const countsCurrentMembers = (status: string) => HEADCOUNT_STATUSES.has(status);

/** Cancelling and accepting a quote: the plan's organiser, or the group's owner or an admin. */
export const isStewardRole = ({ isOrganiser, role }: { isOrganiser: boolean; role: string | null | undefined }) =>
  isOrganiser || role === "owner" || role === "admin";

function readWindow(value: unknown): PlanInterval | null {
  if (!value || typeof value !== "object") return null;
  const { start, end } = value as { start?: unknown; end?: unknown };
  const from = typeof start === "string" ? Date.parse(start) : NaN;
  if (!Number.isFinite(from)) return null;
  const to = typeof end === "string" ? Date.parse(end) : NaN;
  return { start: from, end: Number.isFinite(to) && to > from ? to : null };
}

const windowsOf = (plan: PlanFacts): unknown[] => (Array.isArray(plan.preferred_windows) ? plan.preferred_windows : []);

/** Every readable time option, in the order offered. */
export function timeOptions(plan: PlanFacts): PlanInterval[] {
  return windowsOf(plan).map(readWindow).filter((w): w is PlanInterval => w !== null);
}

/**
 * The one time the plan happens at, or null while it is still choosing. A time
 * is chosen once the organiser confirmed it, or the plan is accepted, booked or
 * has no booking. selected_window_index alone means nothing: it defaults to 0.
 * A closed plan takes up no time.
 */
export function chosenTime(plan: PlanFacts): PlanInterval | null {
  if (CLOSED.has(plan.status)) return null;
  if (!plan.decided_at && !CONFIRMED_STATUSES.has(plan.status)) return null;
  return readWindow(windowsOf(plan)[plan.selected_window_index ?? 0]);
}

/** Where a length is needed (clash warnings, "has it ended"), fill an unknown end with the default. */
export function withDefaultEnd(interval: PlanInterval): { start: number; end: number } {
  return { start: interval.start, end: interval.end ?? interval.start + PLAN_DEFAULT_DURATION_MS };
}

function hasEnded(plan: PlanFacts, now: number): boolean {
  const time = chosenTime(plan);
  return !!time && withDefaultEnd(time).end <= now;
}

export function planStage(plan: PlanFacts, now: number = Date.now()): PlanStage {
  const { status } = plan;
  if (CLOSED.has(status)) return "cancelled";
  if (status === "booked") return hasEnded(plan, now) ? "completed" : "booked";
  if (status === "self_serve") return hasEnded(plan, now) ? "completed" : "confirmed";
  if (status === "accepted") return "finalised";
  if (status === "quoted") return "quote";
  if (REVIEW.has(status)) return plan.decided_at ? "confirmed" : "review";
  if (status === "voting") return "review";
  // draft, and any status this module does not know yet: never assume commitment.
  return "plan";
}

/** Rebook copies a finished plan forward: completed or cancelled only (DECISIONS 2026-08-27 and 2026-11-27). */
export function canRebook(plan: PlanFacts, now: number = Date.now()): boolean {
  const stage = planStage(plan, now);
  return stage === "completed" || stage === "cancelled";
}

/** The only statuses a plan can be upcoming in. Lets a query narrow first; isUpcoming decides. */
export const UPCOMING_STATUSES = set("booked", "self_serve");

/** Home's Upcoming list: booked plans and confirmed no-booking plans that have not ended. */
export function isUpcoming(plan: PlanFacts, now: number = Date.now()): boolean {
  const stage = planStage(plan, now);
  return stage === "booked" || (stage === "confirmed" && plan.status === "self_serve");
}

/**
 * Still being organised: Plan, Review, Confirmed details, Quote or Finalised before booking.
 * Shown behind the "Active plans" button in its group chat.
 */
export function isActivePlan(plan: PlanFacts, now: number = Date.now()): boolean {
  const stage = planStage(plan, now);
  return stage === "plan" || stage === "review" || stage === "quote" || stage === "finalised" || (stage === "confirmed" && plan.status !== "self_serve");
}

/** One row of Home's Upcoming list (GET /me/upcoming-plans). Times are ISO strings; an unknown end uses the default. */
export type UpcomingPlan = {
  id: string; title: string; status: string; group_id: string; group_name: string; start: string; end: string;
  activity_type: string;
  /** The booked venue, else the confirmed venue; null when neither is known. */
  location: string | null;
  /** Current members who said "in", and the first few of them for avatars. */
  going_count: number;
  going: { id: string; display_name: string; avatar_url: string | null }[];
};
export type UpcomingPlans = { plans: UpcomingPlan[] };

