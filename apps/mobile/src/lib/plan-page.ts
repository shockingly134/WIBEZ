import type { PlanCardVote, RequestStatus } from "@wibez/core";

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

/** Plans that need booking, in order. Voting is step 0. */
const BOOKING_STEPS = [
  { key: "voting", label: "Voting" },
  { key: "sent", label: "Finalised and sent to WIBEZ" },
  { key: "review", label: "Being looked at" },
  { key: "quoted", label: "Quoted" },
  { key: "accepted", label: "Accepted" },
  { key: "booked", label: "Booked" },
] as const;

/** Plans the group sorts out itself. */
const SELF_STEPS = [
  { key: "voting", label: "Voting" },
  { key: "finalised", label: "Finalised, sorted by the group" },
] as const;

type Where =
  | { kind: "step"; flow: "booking" | "self"; index: number; note?: string }
  | { kind: "ended"; label: string; tone: "bad" | "neutral" };

/**
 * Every status the API has, placed on its path. The `never` check makes
 * adding a status to the API a compile error here until it is placed.
 */
function whereIs(status: RequestStatus, needsBooking: boolean): Where {
  const flow = needsBooking ? "booking" : "self";
  switch (status) {
    case "draft":
    case "voting":      return { kind: "step", flow, index: 0 };
    case "queued":      return { kind: "step", flow: "booking", index: 1 };
    case "under_review": return { kind: "step", flow: "booking", index: 2 };
    case "info_needed": return { kind: "step", flow: "booking", index: 2, note: "More information needed" };
    case "held":        return { kind: "step", flow: "booking", index: 2, note: "On hold" };
    case "quoted":      return { kind: "step", flow: "booking", index: 3 };
    case "accepted":    return { kind: "step", flow: "booking", index: 4, note: "Not booked yet" };
    case "booked":      return { kind: "step", flow: "booking", index: 5 };
    case "self_serve":  return { kind: "step", flow: "self", index: 1 };
    case "declined":    return { kind: "ended", label: "Couldn't be booked", tone: "bad" };
    case "expired":     return { kind: "ended", label: "Expired", tone: "neutral" };
    case "cancelled":   return { kind: "ended", label: "Cancelled", tone: "neutral" };
    default: {
      const unhandled: never = status;
      throw new Error(`Unhandled plan status: ${String(unhandled)}`);
    }
  }
}

export const isEnded = (status: RequestStatus): boolean => whereIs(status, true).kind === "ended";

export type TimelinePlan = {
  status: RequestStatus;
  needs_booking: boolean;
  decline_reason?: string | null;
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

export function planTimeline(plan: TimelinePlan): Timeline {
  const at = whereIs(plan.status, plan.needs_booking);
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
export function nextStep(plan: TimelinePlan, viewer: NextStepViewer): string {
  const organiser = viewer.organiserName?.trim() || "The organiser";
  switch (plan.status) {
    case "draft":
    case "voting":
      if (!plan.needs_booking) {
        return viewer.isOrganiser
          ? "Finalise once enough people have said yes. The group then sorts out the rest."
          : `${organiser} finalises once enough people have said yes. The group then sorts out the rest.`;
      }
      return viewer.isOrganiser
        ? "Finalise once enough people have said yes. WIBEZ then looks at it. Only explicit yes votes count."
        : `${organiser} finalises once enough people have said yes. WIBEZ then looks at it.`;
    case "queued":
      return "A person at WIBEZ looks at it next. You'll get a price or a clear no.";
    case "under_review":
      return "Someone at WIBEZ is working on it. You'll get a price or a clear no.";
    case "info_needed":
      return "WIBEZ needs a bit more from the group before it can price this. Answers are still open.";
    case "held":
      return "WIBEZ has paused this plan for now. Nothing is needed from you yet.";
    case "quoted":
      return viewer.canAccept
        ? "A price is ready. Accept it to move on to payment. Nothing is booked yet."
        : `A price is ready. ${organiser} or a group admin accepts it for the group. Nothing is booked yet.`;
    case "accepted":
      return "Accepted, but not booked yet. WIBEZ is making the booking and it counts only once it is confirmed here.";
    case "booked":
      return "WIBEZ has confirmed this booking.";
    case "self_serve":
      return "Finalised. There is no booking through WIBEZ, so the group sorts out the rest.";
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

export type PlanActionKind = "finalise" | "accept_quote" | "transfer_organiser" | "cancel";

export const ACTION_LABELS: Record<PlanActionKind, string> = {
  finalise: "Finalise plan",
  accept_quote: "Accept quote",
  transfer_organiser: "Transfer organiser",
  cancel: "Cancel plan",
};

export type GroupRole = "owner" | "admin" | "member";

export type ActionInput = {
  status: RequestStatus;
  isOrganiser: boolean;
  /** The viewer's role in the plan's group; null while it is not known. */
  role: GroupRole | null;
  archived: boolean;
  /** False when the organiser is the only member, so there is nobody to hand over to. */
  hasOtherMembers?: boolean;
};

/**
 * Statuses the API lets a plan be cancelled from: every `cancelled` row in
 * `request_transitions` whose actor_scope is `member`. A booked plan can only
 * be cancelled by a WIBEZ admin (refund path), so the app never offers it.
 */
export const CANCELLABLE_STATUSES: ReadonlySet<RequestStatus> = new Set<RequestStatus>([
  "draft", "voting", "queued", "under_review", "info_needed", "held", "quoted", "accepted", "self_serve",
]);

/** Statuses where finalising is possible (the API's `/decide`). */
const FINALISABLE: ReadonlySet<RequestStatus> = new Set<RequestStatus>(["draft", "voting"]);

export type PlanActions = { primary: PlanActionKind | null; secondary: PlanActionKind[] };

/**
 * What this viewer may do right now. Finalise and transfer are the organiser's;
 * cancelling and accepting a quote are the organiser's, the group owner's and a
 * group admin's (`requireOrganiserOrGroupAdmin` in the API). An archived group
 * is read-only in the app, so it offers nothing.
 */
export function planActions({ status, isOrganiser, role, archived, hasOtherMembers = true }: ActionInput): PlanActions {
  if (archived) return { primary: null, secondary: [] };
  const steward = isOrganiser || role === "owner" || role === "admin";
  const primary: PlanActionKind | null =
    FINALISABLE.has(status) && isOrganiser ? "finalise"
    : status === "quoted" && steward ? "accept_quote"
    : null;
  const secondary: PlanActionKind[] = [];
  if (isOrganiser && !isEnded(status) && hasOtherMembers) secondary.push("transfer_organiser");
  if (steward && CANCELLABLE_STATUSES.has(status)) secondary.push("cancel");
  return { primary, secondary };
}

export const hasActions = (a: PlanActions): boolean => a.primary !== null || a.secondary.length > 0;

/** Statuses where "Do it again" is offered, as the page already did. */
export const REBOOKABLE_STATUSES: ReadonlySet<string> = new Set([
  "booked", "declined", "expired", "cancelled", "self_serve",
]);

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
