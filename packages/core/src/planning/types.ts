/**
 * Public types for the planning engine — docs/PLANNING-ENGINE.md.
 *
 * Money is integer cents, durations are integer minutes, scores are floats in
 * [0, 1]. Debt and consecutive exclusions are inputs: the fairness ledger that
 * will maintain them is not built yet, so callers pass zero for now.
 */

import type { Vote } from "../schemas/activity-request";

/**
 * The same `in | out | maybe` enum as `request_votes.vote`. Re-exported rather
 * than redeclared so there is one definition (CLAUDE.md rule 1).
 */
export type { Vote };

export type MemberId = string;
export type OptionId = string;

export type SoftFactor = "budget" | "travel" | "time" | "workload";

/** Order is fixed so traces and products are computed the same way every time. */
export const SOFT_FACTORS: readonly SoftFactor[] = Object.freeze([
  "budget",
  "travel",
  "time",
  "workload",
]);

/** A member's private constraints. Only the solver may read these. */
export interface PlanningConstraints {
  halalRequired: boolean;
  /** Hard ceiling per head. null = no gate. */
  budgetLimitCents: number | null;
  /** Price per head the member is fully happy with. null = not stated. */
  budgetComfortCents: number | null;
  /** Door-to-door minutes the member considers comfortable. */
  travelComfortMin: number;
  weekdayLateOk: boolean;
  /** "Matters most" — doubles that factor's weight before renormalising. */
  priorityFactor: SoftFactor | null;
  /**
   * Several "matters most" picks (the first-run questions allow more than
   * one). When present it replaces `priorityFactor`: each listed factor is
   * doubled before renormalising.
   */
  priorityFactors?: readonly SoftFactor[];
  /**
   * Gets home by public transport (no car). Only read by the last-train rule;
   * absent = false, so rounds built before the rule existed score as before.
   */
  reliesOnTransit?: boolean;
}

export interface MemberInput {
  id: MemberId;
  constraints: PlanningConstraints;
  /** Fairness debt, >= 0. Weight in Fit is 1 + debt. */
  debt: number;
  /** Plans in a row this member could not attend. Non-negative integer. */
  consecutiveExclusions: number;
}

export interface CandidateOption {
  id: OptionId;
  /** All-in per head (service charge and GST included when known). 0 when `priceKnown` is false. */
  pricePerHeadCents: number;
  halalOk: boolean;
  endsLateOnWeekday: boolean;
  /**
   * false = no verified price. The limit gate passes (nothing proves the option
   * is over anyone's limit) and the budget factor becomes `unknownPriceBudgetFactor`
   * for members who stated a budget. Absent = true.
   */
  priceKnown?: boolean;
  /** false = opening hours were not verified for the plan's window. Absent = true. */
  hoursKnown?: boolean;
  /** Ends after the last MRT train (about 23:30). Absent = false. */
  endsAfterLastTrain?: boolean;
  /**
   * The longest checked trip to this option is more than twice the median
   * (travel fairness: one member at 70 minutes must not hide behind four at 15).
   * Multiplies W by `travelSpreadPenalty`. Absent = false.
   */
  travelSpreadUneven?: boolean;
}

export interface PlanRoundInput {
  members: readonly MemberInput[];
  options: readonly CandidateOption[];
  /** Explicit per-plan votes only. A missing entry is silence, never a vote. */
  votes: Readonly<Record<OptionId, Readonly<Record<MemberId, Vote>>>>;
  /** Door-to-door minutes. Every (option, member) pair must be present. */
  travelMin: Readonly<Record<OptionId, Readonly<Record<MemberId, number>>>>;
  /** Missing entry = available. */
  available?: Readonly<Record<OptionId, Readonly<Record<MemberId, boolean>>>>;
  /** Workload factor in [0, 1]. Missing entry = 1. */
  workload?: Readonly<Record<OptionId, Readonly<Record<MemberId, number>>>>;
}

export type PlanMode = "include" | "majority" | "insufficient_options";

/** Raw per-option, per-member facts a cell is computed from. */
export interface CellInput {
  pricePerHeadCents: number;
  halalOk: boolean;
  endsLateOnWeekday: boolean;
  travelMin: number;
  available: boolean;
  workload: number;
  /** See CandidateOption. Absent = true / true / false. */
  priceKnown?: boolean;
  hoursKnown?: boolean;
  endsAfterLastTrain?: boolean;
}

export interface GateResults {
  halal: boolean;
  availability: boolean;
  budgetLimit: boolean;
}

export interface FactorTrace {
  /** Raw soft-factor value in [0, 1], before the floor. */
  value: number;
  /** Normalised weight; the four weights sum to 1. */
  weight: number;
  /** max(value, eps) ^ weight. */
  contribution: number;
}

export interface CellResult {
  gates: GateResults;
  /** 1 when every gate passes, else 0. */
  gate: 0 | 1;
  factors: Record<SoftFactor, FactorTrace>;
  cell: number;
}

export interface CellTrace extends CellResult {
  memberId: MemberId;
  optionId: OptionId;
  attendable: boolean;
}

export interface OptionTrace {
  optionId: OptionId;
  /** A(o), sorted by member id. */
  attendable: MemberId[];
  /** Members in A(o) who cast a vote on o — the only votes Fun counts. */
  funVoters: number;
  fun: number;
  fit: number;
  /** W(o) = Fun^alpha · Fit^(1−alpha). */
  score: number;
  /** A(o) = N. */
  inclusive: boolean;
  /** |A(o)| > n/2. */
  majorityViable: boolean;
}

export type CompromiseBand = "below_lower" | "middle" | "above_upper";

export type DecisionReason =
  | "no_majority_option"
  | "no_inclusive_option"
  | "compromise_below_lower"
  | "middle_band_debt_include"
  | "middle_band_majority"
  | "compromise_above_upper";

export interface DrySpellTrace {
  /** Members with consecutiveExclusions >= drySpellExclusions outside A(chosen before the guard). */
  protectedMembers: MemberId[];
  /** Best majority-viable option attendable by every protected member, if any. */
  candidate: OptionId | null;
  /** (W(o_maj) − W(candidate)) / W(o_maj). */
  candidateCompromiseCost: number | null;
  applied: boolean;
}

/**
 * Full numeric record of a decision, enough to replay and explain it.
 *
 * PRIVATE SOLVER OUTPUT. It contains every member's gates and factor values,
 * which reveal private constraints. It must never be sent to group members or
 * to the group-facing model; only `mode`, `chosen` and `shortlist` may leave
 * the server, and only after the (future) attribution gate.
 */
export interface PlanTrace {
  paramsVersion: number;
  memberCount: number;
  thresholds: { lower: number; upper: number };
  /** Sorted by option id, then member id. */
  cells: CellTrace[];
  /** Sorted by option id. */
  options: OptionTrace[];
  inclusiveBest: OptionId | null;
  majorityBest: OptionId | null;
  compromiseCost: number | null;
  band: CompromiseBand | null;
  /** Excluded members whose debt or exclusion streak met the middle-band trigger. */
  middleBandTriggeredBy: MemberId[];
  reason: DecisionReason;
  drySpell: DrySpellTrace;
}

export interface PlanDecision {
  mode: PlanMode;
  chosen: OptionId | null;
  /** Up to 3 majority-viable options, chosen first, then W descending, ties by id. */
  shortlist: OptionId[];
  /** CC between o_maj and o_inc; null when either does not exist. */
  compromiseCost: number | null;
  /** Private — see PlanTrace. */
  trace: PlanTrace;
}
