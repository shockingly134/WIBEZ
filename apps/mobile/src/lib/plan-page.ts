import { CANCELLABLE_STATUSES, REBOOKABLE_STATUSES, canCancel, isStewardRole, planStage, type PaymentSummary, type PlanFacts, type PlanCardVote, type RequestStatus } from "@wibez/core";

/**
 * Pure logic behind the plan page: where a plan is in its life, what happens
 * next, who may do what, and who has answered. No network, no React.
 *
 * The statuses are the API's own (`request_status`), and the rules below follow
 * `request_transitions` in packages/db/migrations/0001_queue_guard.sql. WIBEZ
 * never says a plan is booked before the status is `booked`.
 */

/* ── timeline ───────────────────────────────────────────────────────────── */

export type StepState = "done" | "current" | "upcoming";

export type TimelineStep = {
  key: string;
  label: string;
  state: StepState;
  /** A short qualifier shown beside the label while this step is current. */
  note: string | null;
};

export type Timeline =
  | {
    kind: "steps";
    flow: "booking" | "self";
    steps: TimelineStep[];
    /** Index of the current step. */
    current: number;
    /** What a screen reader hears for the whole list. */
    summary: string;
  }
  | {
    kind: "ended";
    /** "Cancelled", "Expired", "Couldn't be booked". */
    label: string;
    /** The reason, in plain words. */
    reason: string;
    tone: "bad" | "neutral";
  };

/** Public stages; internal queue statuses remain owned by Postgres. */
const BOOKING_STEPS = [
  { key: "plan", label: "Plan" },
  { key: "review", label: "Review" },
  { key: "confirmed", label: "Confirmed" },
  { key: "quoted", label: "Quote" },
  { key: "accepted", label: "Finalised" },
  { key: "booked", label: "Booked" },
  { key: "completed", label: "Completed" },
] as const;
const SELF_STEPS = [
  { key: "plan", label: "Plan" },
  { key: "review", label: "Review" },
  { key: "confirmed", label: "Confirmed" },
  { key: "completed", label: "Completed" },
] as const;

type Where =
  | { kind: "step"; flow: "booking" | "self"; index: number; note?: string }
  | { kind: "ended"; label: string; tone: "bad" | "neutral" };

function whereIs(plan: TimelinePlan, now = Date.now()): Where {
  const { status, needs_booking: needsBooking } = plan;
  // A quote, acceptance or booking only exists on the booking path, whatever the flag says.
  const bookingOnly = status === "quoted" || status === "accepted" || status === "booked";
  const flow = !bookingOnly && (status === "self_serve" || !needsBooking) ? "self" : "booking";
  if (status === "declined") return { kind: "ended", label: "Couldn't be booked", tone: "bad" };
  if (status === "expired") return { kind: "ended", label: "Expired", tone: "neutral" };
  if (status === "cancelled") return { kind: "ended", label: "Cancelled", tone: "neutral" };
  const stage = planStage(plan, now);
  const index = stage === "completed" ? (flow === "self" ? 3 : 6)
    : stage === "booked" ? 5 : stage === "finalised" ? 4 : stage === "quote" ? 3
    : stage === "confirmed" ? 2 : stage === "review" ? 1 : 0;
  const note = status === "info_needed" ? "More information needed"
    : status === "held" ? "On hold"
    : status === "accepted" ? (plan.paid ? "Payment received · not booked yet" : "Payment happens here · not booked yet")
    : stage === "confirmed" && needsBooking ? "Booking details locked · not booked yet" : undefined;
  return { kind: "step", flow, index, note };
}

export const isEnded = (status: RequestStatus): boolean => whereIs({ status, needs_booking: true }).kind === "ended";

export type TimelinePlan = PlanFacts & {
  status: RequestStatus;
  needs_booking: boolean;
  decline_reason?: string | null;
  /** When the accepted quote stops being payable. */
  pay_by?: string | null;
  payment_summary?: PaymentSummary;
};

/** The reason a plan ended, in plain words. */
function endedReason(plan: TimelinePlan): string {
  switch (plan.status) {
    case "declined":
      return plan.decline_reason?.trim() || "WIBEZ couldn't book this one.";
    case "expired":
      return "It ran out of time before it was booked.";
    default:
      return "This plan was cancelled. Everyone in the group sees it as cancelled.";
  }
}

export function stepSentence(steps: readonly TimelineStep[], index: number): string {
  const step = steps[index]!;
  const state = step.state === "current" ? "current" : step.state === "done" ? "done" : "to come";
  return `Step ${index + 1} of ${steps.length}, ${state}: ${step.label}${step.note ? `, ${step.note.toLowerCase()}` : ""}`;
}

export function planTimeline(plan: TimelinePlan, now = Date.now()): Timeline {
  const at = whereIs(plan, now);
  if (at.kind === "ended") {
    return { kind: "ended", label: at.label, reason: endedReason(plan), tone: at.tone };
  }
  const base = at.flow === "booking" ? BOOKING_STEPS : SELF_STEPS;
  const steps: TimelineStep[] = base.map((s, i) => ({
    key: s.key, label: s.label,
    state: i < at.index ? "done" : i === at.index ? "current" : "upcoming",
    note: i === at.index ? at.note ?? null : null,
  }));
  return {
    kind: "steps", flow: at.flow, steps, current: at.index,
    summary: stepSentence(steps, at.index),
  };
}

/* ── what happens next ──────────────────────────────────────────────────── */

export type NextStepViewer = {
  isOrganiser: boolean;
  /** The plan organiser's name, for "Priya finalises once…". */
  organiserName: string | null;
  /** The viewer may accept a quote: the organiser, or a group owner or admin. */
  canAccept: boolean;
};

/** One sentence: what happens next, and who acts. */
export function nextStep(plan: TimelinePlan, viewer: NextStepViewer, now = Date.now()): string {
  const organiser = viewer.organiserName?.trim() || "The organiser";
  switch (plan.status) {
    case "draft":
      return viewer.isOrganiser ? "Review the plan with your group, then confirm the booking details." : `${organiser} reviews the plan and confirms the details.`;
    case "voting":
      return viewer.isOrganiser ? "Confirm the venue, time and exact number of people before requesting a quote. Votes stay unchanged." : `${organiser} confirms the details before requesting a quote.`;
    case "queued":
    case "under_review":
    case "info_needed":
    case "held":
      if (!plan.decided_at) return viewer.isOrganiser ? "Confirm all booking details before requesting a quote." : `${organiser} must confirm the booking details first.`;
      return "Booking details are confirmed. Cloud AI prepares the requested quote, then an admin checks it before it is shared. Nothing is booked yet.";
    case "quoted":
      return viewer.canAccept ? "Your admin-approved quote is ready. Accept to finalise and pay, reject it, or request a change at the same venue for the same activity. Nothing is booked yet."
        : `An admin-approved quote is ready for ${organiser} to accept or reject. Nothing is booked yet.`;
    case "accepted":
      if (plan.paid) return "Payment received. WIBEZ books next. Not booked yet.";
      if (plan.payment_summary?.claimed_cents) return "A transfer is recorded as sent. WIBEZ checks the account before booking. Not booked yet.";
      if (plan.pay_by && Date.parse(plan.pay_by) <= now) return "The payment deadline has passed, so don't send money for this quote. Not booked yet.";
      return "Quote accepted. Anyone in the group can pay with PayNow below; WIBEZ confirms it before booking. Not booked yet.";
    case "booked":
      if (planStage(plan) === "completed") return "This plan is completed.";
      return plan.paid === false && (plan.payment_summary?.due_cents ?? 0) > (plan.payment_summary?.captured_cents ?? 0)
        ? "WIBEZ has confirmed this booking. An extra cost you agreed to is still to be paid below."
        : "WIBEZ has confirmed this booking.";
    case "self_serve":
      return planStage(plan) === "completed" ? "This plan is completed." : "Confirmed. There is no booking through WIBEZ, so the group sorts out the rest.";
    case "declined":
    case "expired":
    case "cancelled":
      return "Nothing more happens on this plan. You can set up the same plan again.";
    default: {
      const unhandled: never = plan.status;
      throw new Error(`Unhandled plan status: ${String(unhandled)}`);
    }
  }
}

/* ── actions ────────────────────────────────────────────────────────────── */

export type PlanActionKind = "review" | "finalise" | "accept_quote" | "transfer_organiser" | "cancel";

export const ACTION_LABELS: Record<PlanActionKind, string> = {
  review: "Review plan",
  finalise: "Confirm details",
  accept_quote: "Accept quote",
  transfer_organiser: "Transfer organiser",
  cancel: "Cancel plan",
};

export type GroupRole = "owner" | "admin" | "member";

export type ActionInput = {
  status: RequestStatus;
  decided_at?: string | Date | null;
  isOrganiser: boolean;
  /** The viewer's role in the plan's group; null while it is not known. */
  role: GroupRole | null;
  archived: boolean;
  /** False when the organiser is the only member, so there is nobody to hand over to. */
  hasOtherMembers?: boolean;
};

/**
 * Cancel, finalise, rebook and who may steward a plan come from the shared plan
 * policy (packages/core/src/plan-policy.ts), the rules the API enforces. A booked
 * plan can only be cancelled by a WIBEZ admin, so the app never offers it.
 */
export { CANCELLABLE_STATUSES, REBOOKABLE_STATUSES };

export type PlanActions = { primary: PlanActionKind | null; secondary: PlanActionKind[] };

/**
 * What this viewer may do right now. Finalise and transfer are the organiser's;
 * cancelling and accepting a quote are the organiser's, the group owner's and a
 * group admin's (`requireOrganiserOrGroupAdmin` in the API). An archived group
 * is read-only in the app, so it offers nothing.
 */
export function planActions({ status, decided_at, isOrganiser, role, archived, hasOtherMembers = true }: ActionInput): PlanActions {
  if (archived) return { primary: null, secondary: [] };
  const steward = isStewardRole({ isOrganiser, role });
  const primary: PlanActionKind | null =
    status === "draft" && isOrganiser ? "review"
    : isOrganiser && (status === "voting" || (!decided_at && ["queued", "under_review", "info_needed", "held"].includes(status))) ? "finalise"
    : status === "quoted" && isOrganiser ? "accept_quote"
    : null;
  const secondary: PlanActionKind[] = [];
  if (isOrganiser && !isEnded(status) && hasOtherMembers) secondary.push("transfer_organiser");
  if (steward && canCancel(status)) secondary.push("cancel");
  return { primary, secondary };
}

export const hasActions = (a: PlanActions): boolean => a.primary !== null || a.secondary.length > 0;


export const CANCEL_CONFIRM = {
  title: "Cancel this plan?",
  message: "Everyone in the group will see it as cancelled. This can't be undone.",
} as const;

/* ── who's in ───────────────────────────────────────────────────────────── */

export type Person = { id: string; display_name: string; avatar_url: string | null };
export type MemberLike = { user_id: string; display_name: string; avatar_url?: string | null };

export type Attendance = {
  in: Person[]; maybe: Person[]; out: Person[];
  /** Current members with no vote. Silence is never shown as a vote. */
  none: Person[];
};

/**
 * Sorts the group as it is now by answer. Members who left are not shown (a
 * vote from someone no longer in the group does not count). When the member
 * list is not known yet, only people with a vote from a current member appear
 * and nobody is listed as unanswered, because that cannot be told yet.
 */
export function attendanceGroups(votes: readonly PlanCardVote[], members: readonly MemberLike[] | null): Attendance {
  const out: Attendance = { in: [], maybe: [], out: [], none: [] };
  const place = (person: Person, vote: PlanCardVote["vote"] | null) => {
    (vote === null ? out.none : out[vote]).push(person);
  };
  if (members === null) {
    for (const v of votes) {
      if (v.current_member) place({ id: v.user_id, display_name: v.display_name, avatar_url: v.avatar_url }, v.vote);
    }
    return out;
  }
  const byUser = new Map(votes.map((v) => [v.user_id, v]));
  for (const m of members) {
    const v = byUser.get(m.user_id);
    place({ id: m.user_id, display_name: m.display_name, avatar_url: m.avatar_url ?? null }, v ? v.vote : null);
  }
  return out;
}

export type AttendanceSection = {
  key: "in" | "maybe" | "out" | "none";
  title: string;
  people: Person[];
  /** "In, 3 people" for screen readers. */
  label: string;
};

/** The sections worth showing, in order. Empty ones are left out. */
export function attendanceSections(groups: Attendance, { open }: { open: boolean }): AttendanceSection[] {
  const titles: Record<AttendanceSection["key"], string> = {
    in: "In", maybe: "Maybe", out: "Can't", none: open ? "Not answered yet" : "Didn't answer",
  };
  return (["in", "maybe", "out", "none"] as const)
    .filter((key) => groups[key].length > 0)
    .map((key) => ({
      key, title: titles[key], people: groups[key],
      label: `${titles[key]}, ${groups[key].length} ${groups[key].length === 1 ? "person" : "people"}`,
    }));
}

/** The time most people picked; the earliest wins a tie. The organiser's starting point for finalising. */
export function popularWindow(counts: readonly number[]): number {
  let best = 0;
  counts.forEach((n, i) => { if (n > counts[best]!) best = i; });
  return best;
}

/* ── opening a plan's card from a link ──────────────────────────────────── */

export const REVEAL_MAX_OLDER_PAGES = 20;

export type RevealInput = {
  /** Messages, the member and the plan cards have all loaded. */
  ready: boolean;
  /** The card is in the stream now. */
  cardShown: boolean;
  /** The group's plans include this one (it may be older than the loaded history). */
  planKnown: boolean;
  /** A plan just made may take one more refresh to appear; keep waiting for it. */
  awaitingNewPlan: boolean;
  reachedStart: boolean;
  olderPagesLoaded: number;
  loadingOlder: boolean;
};

export type RevealStep = "wait" | "scroll" | "older" | "open_plan";

/**
 * What a pending reveal should do next. Nothing happens until everything it
 * needs has loaded, so a cold load cannot act on half the data; once the card
 * is there it scrolls to it; a card older than the loaded history pulls older
 * pages; and a plan that cannot be found opens its own page instead.
 */
export function revealStep(i: RevealInput): RevealStep {
  if (!i.ready) return "wait";
  if (i.cardShown) return "scroll";
  if (!i.planKnown) return i.awaitingNewPlan ? "wait" : "open_plan";
  if (i.reachedStart || i.olderPagesLoaded >= REVEAL_MAX_OLDER_PAGES) return "open_plan";
  return i.loadingOlder ? "wait" : "older";
}
