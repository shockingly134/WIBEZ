/**
 * Request priority scoring — ARCHITECTURE §4.
 *
 * Pure. No DB access, no clock access, no I/O. `now` is always passed in.
 * The queue only has value if the hours go to the right requests, so this file
 * has to stay inspectable and tunable without a migration.
 */

import type { RequestStatus } from "./schemas/activity-request";

/** Tunable weekly once real requests arrive. Must sum to 1. */
export const PRIORITY_WEIGHTS = {
  urgency:     0.30,
  commitment:  0.20,
  reliability: 0.20,
  value:       0.15,
  staleness:   0.10,
  simplicity:  0.05,
} as const;

/** A group with no completed activities has no meter yet. */
export const NEW_GROUP_RELIABILITY = 0.6;

/** Horizon beyond which a request carries no urgency at all. */
export const URGENCY_HORIZON_DAYS = 21;
/** Hours in queue at which staleness is maxed out. */
export const STALENESS_HORIZON_HOURS = 72;
/** headcount × budget at which `value` saturates: 50000 cents = S$500. */
export const VALUE_SATURATION_CENTS = 50_000;
/** An activity type nobody has booked before is worth less of your day. */
export const UNKNOWN_ACTIVITY_SIMPLICITY = 0.3;
/** Below this, the request is not ready to be worked. */
export const MIN_COMMITMENT_TO_QUEUE = 0.5;
/** Inside this window there is no realistic chance of booking it. */
export const TOO_LATE_HOURS = 24;

export type PriorityWindow = {
  /** ISO 8601 with offset */
  start: string;
  end: string;
};

export type PriorityInput = {
  now: Date;
  status: RequestStatus;
  preferred_windows: readonly PriorityWindow[];
  headcount_requested: number;
  headcount_confirmed: number;
  /** Wibez scores (0–100) of the group's active members. Empty = new group. */
  member_wibez_scores: readonly number[];
  budget_per_head_cents: number | null;
  /** null until the request enters the queue */
  queued_at: string | null;
  activity_type: string;
  /** venues.bookable drives this list — PRODUCT §6 */
  bookable_activity_types: readonly string[];
  needs_booking: boolean;
  /** any open or investigating report against a member of this group */
  has_unresolved_report: boolean;
  /** the live quote, if one has been sent */
  quote_expires_at: string | null;
  quote_answered: boolean;
};

export type PriorityComponents = {
  urgency: number;
  commitment: number;
  reliability: number;
  value: number;
  staleness: number;
  simplicity: number;
};

export type OverrideRule =
  | "self_serve"
  | "unresolved_report"
  | "quote_expired"
  | "too_late"
  | "insufficient_commitment";

export type PriorityOverride = {
  rule: OverrideRule;
  /** where the request must go, regardless of score */
  forced_status: RequestStatus;
  reason: string;
};

export type PriorityResult = {
  /** 0–1, rounded to 5dp to match the numeric(6,5) column */
  score: number;
  components: PriorityComponents;
  /**
   * When set, the score is advisory only — the hard rule wins. An admin may
   * still override `too_late` manually in the console.
   */
  override: PriorityOverride | null;
};

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

/** Earliest window start, or null when the group has proposed none yet. */
function earliestWindowStart(windows: readonly PriorityWindow[]): number | null {
  let earliest: number | null = null;
  for (const w of windows) {
    const t = Date.parse(w.start);
    if (Number.isNaN(t)) continue;
    if (earliest === null || t < earliest) earliest = t;
  }
  return earliest;
}

export function priorityComponents(input: PriorityInput): PriorityComponents {
  const nowMs = input.now.getTime();

  const earliest = earliestWindowStart(input.preferred_windows);
  const urgency =
    earliest === null
      ? 0
      : 1 - clamp01((earliest - nowMs) / DAY_MS / URGENCY_HORIZON_DAYS);

  const commitment =
    input.headcount_requested > 0
      ? clamp01(input.headcount_confirmed / input.headcount_requested)
      : 0;

  const reliability =
    input.member_wibez_scores.length === 0
      ? NEW_GROUP_RELIABILITY
      : clamp01(median(input.member_wibez_scores) / 100);

  const value = clamp01(
    (input.headcount_requested * (input.budget_per_head_cents ?? 0)) /
      VALUE_SATURATION_CENTS,
  );

  const staleness =
    input.queued_at === null
      ? 0
      : clamp01((nowMs - Date.parse(input.queued_at)) / HOUR_MS / STALENESS_HORIZON_HOURS);

  const simplicity = input.bookable_activity_types.includes(input.activity_type)
    ? 1
    : UNKNOWN_ACTIVITY_SIMPLICITY;

  return { urgency, commitment, reliability, value, staleness, simplicity };
}

/**
 * Hard rules that override the score entirely — ARCHITECTURE §4.
 *
 * Evaluated in this order, and the order is the point:
 *   1. `needs_booking = false` — it never belonged in the queue at all
 *   2. unresolved report — safety outranks throughput, always
 *   3. quote expired — the seat is gone, nothing else matters
 *   4. too_late — no realistic chance of booking it
 *   5. commitment below 50% — not ready to be worked yet
 */
export function priorityOverride(input: PriorityInput): PriorityOverride | null {
  if (!input.needs_booking) {
    return {
      rule: "self_serve",
      forced_status: "self_serve",
      reason: "This plan needs no booking — the host helps them organise it themselves.",
    };
  }

  if (input.has_unresolved_report) {
    return {
      rule: "unresolved_report",
      forced_status: "held",
      reason: "An unresolved report involves a member of this group.",
    };
  }

  if (input.quote_expires_at !== null && !input.quote_answered) {
    const expiresAt = Date.parse(input.quote_expires_at);
    if (!Number.isNaN(expiresAt) && expiresAt <= input.now.getTime()) {
      return {
        rule: "quote_expired",
        forced_status: "expired",
        reason: "The quote was not answered before it expired; the seat is released.",
      };
    }
  }

  const earliest = earliestWindowStart(input.preferred_windows);
  if (earliest !== null && earliest - input.now.getTime() < TOO_LATE_HOURS * HOUR_MS) {
    return {
      rule: "too_late",
      forced_status: "declined",
      reason: "The earliest window is under 24 hours away — too late to book honestly.",
    };
  }

  if (
    input.headcount_requested > 0 &&
    input.headcount_confirmed / input.headcount_requested < MIN_COMMITMENT_TO_QUEUE
  ) {
    return {
      rule: "insufficient_commitment",
      forced_status: "voting",
      reason: "Fewer than half the group has confirmed; the host chases before it queues.",
    };
  }

  return null;
}

export function priorityScore(input: PriorityInput): PriorityResult {
  const components = priorityComponents(input);

  const raw =
    PRIORITY_WEIGHTS.urgency * components.urgency +
    PRIORITY_WEIGHTS.commitment * components.commitment +
    PRIORITY_WEIGHTS.reliability * components.reliability +
    PRIORITY_WEIGHTS.value * components.value +
    PRIORITY_WEIGHTS.staleness * components.staleness +
    PRIORITY_WEIGHTS.simplicity * components.simplicity;

  return {
    score: Math.round(clamp01(raw) * 1e5) / 1e5,
    components,
    override: priorityOverride(input),
  };
}
