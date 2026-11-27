/**
 * Planning engine parameters — docs/PLANNING-ENGINE.md.
 *
 * Every number here is an uncalibrated default. They are reasoned from the
 * brainstorm (docs/WIBEZ hidden constraint decision matrix.md) and the
 * literature it cites, not fitted to any WIBEZ data. Bump `version` whenever a
 * value changes so a stored trace can be replayed against the params that
 * produced it.
 */

import type { Vote } from "../schemas/activity-request";

/** One row of the size-scaled compromise-cost table. */
export interface CompromiseThreshold {
  /** Applies to groups of at least this many members, until the next row. */
  readonly minMembers: number;
  readonly lower: number;
  readonly upper: number;
}

export interface PlanningParams {
  readonly version: number;
  /** Floor for every soft factor, so a bad factor drags a cell down without zeroing it. */
  readonly eps: number;
  /** Minimum cell for a member to count as able to attend an option. */
  readonly theta: number;
  /** Exponent on Fun in W = Fun^alpha · Fit^(1−alpha). */
  readonly alpha: number;
  /** Prior mean that Fun shrinks toward, worth `funPriorWeight` pseudo-votes. */
  readonly funPriorMean: number;
  readonly funPriorWeight: number;
  /** Logistic steepness of the travel curve, in minutes. */
  readonly travelK: number;
  /** Budget fit exactly at the member's limit. */
  readonly budgetFloorAtLimit: number;
  /** Time-of-week factor for a late weekday finish when the member is not ok with it. */
  readonly lateWeekdayPenalty: number;
  readonly voteScore: Readonly<Record<Vote, number>>;
  /** Middle band flips to include when an excluded member has at least this debt… */
  readonly middleBandDebtTrigger: number;
  /** …or at least this many consecutive exclusions. */
  readonly middleBandExclusionTrigger: number;
  /** Consecutive exclusions at which the dry-spell guard protects a member. */
  readonly drySpellExclusions: number;
  /** Sorted ascending by `minMembers`; the first row must start at 2. */
  readonly compromiseThresholds: readonly CompromiseThreshold[];
  /** Budget factor for an option with no verified price, for a member who stated a budget. */
  readonly unknownPriceBudgetFactor: number;
  /** Multiplies the time factor when opening hours were not verified. */
  readonly unknownHoursFactor: number;
  /** Multiplies the travel factor when the option ends after the last train and the member relies on transit. */
  readonly lastTrainTravelFactor: number;
  /** Multiplies W(o) when the option's travel is uneven (`travelSpreadUneven`). 1 = off. */
  readonly travelSpreadPenalty: number;
}

/**
 * Version 1 defaults.
 *
 * The compromise thresholds follow the brainstorm's table, which sits near the
 * Bertsimas–Farias–Trichakis price-of-fairness bounds for each group size.
 * n = 2 reuses the n = 3 row. It is never decisive: in a pair a majority
 * (|A| > 1) is everyone, so o_maj is also inclusive, CC is 0 and the decision
 * is always `include` when any viable option exists.
 */
export const PLANNING_PARAMS: PlanningParams = Object.freeze({
  version: 1,
  eps: 0.05,
  theta: 0.35,
  alpha: 0.5,
  funPriorMean: 0.5,
  funPriorWeight: 1,
  travelK: 7,
  budgetFloorAtLimit: 0.3,
  lateWeekdayPenalty: 0.6,
  voteScore: Object.freeze({ in: 1, maybe: 0.5, out: 0 }),
  middleBandDebtTrigger: 0.5,
  middleBandExclusionTrigger: 2,
  drySpellExclusions: 3,
  compromiseThresholds: Object.freeze([
    Object.freeze({ minMembers: 2, lower: 0.2, upper: 0.3 }),
    Object.freeze({ minMembers: 4, lower: 0.25, upper: 0.4 }),
    Object.freeze({ minMembers: 5, lower: 0.3, upper: 0.5 }),
    Object.freeze({ minMembers: 6, lower: 0.35, upper: 0.55 }),
    Object.freeze({ minMembers: 8, lower: 0.4, upper: 0.6 }),
  ]),
  // Read only when a round passes the optional facts below (priceKnown,
  // hoursKnown, endsAfterLastTrain); rounds without them score exactly as before.
  unknownPriceBudgetFactor: 0.6,
  unknownHoursFactor: 0.8,
  lastTrainTravelFactor: 0.5,
  // Version 1 never penalised travel spread; kept at 1 so stored traces replay unchanged.
  travelSpreadPenalty: 1,
});

/**
 * Version 2 (docs: ranking engine and booking review plan, additions 1, 2, 3, 7).
 * The only changed number is the travel curve: k = 12 instead of 7, because
 * 40 to 60 minute trips are normal in Singapore and k = 7 scored a member 10
 * minutes past comfort at about 0.2. Still uncalibrated. Version 1 stays the
 * default so stored traces and the attribution gate replay unchanged.
 */
export const PLANNING_PARAMS_V2: PlanningParams = Object.freeze({
  ...PLANNING_PARAMS,
  version: 2,
  travelK: 12,
  // Travel fairness (addition 5). Read only when a round sets travelSpreadUneven.
  travelSpreadPenalty: 0.8,
});

/**
 * Attribution gate parameters — docs/PLANNING-ENGINE.md, "Attribution gate".
 *
 * Kept apart from PLANNING_PARAMS on purpose: none of these change what the
 * solver decides, so adding them must not change the solver's
 * `paramsVersion` or invalidate stored solver traces. The gate carries its own
 * `version`, bumped whenever one of these values changes. Every value is an
 * uncalibrated, designer-set default.
 */
export interface AttributionParams {
  readonly version: number;
  /** Largest allowed |Δ logit| on any protected fact from one release. ln 2: odds at most double or halve. */
  readonly liftMax: number;
  /** Largest accumulated lift per (member, predicate) ledger entry across releases. ln 4. */
  readonly leakBudget: number;
  /**
   * Exact enumeration runs only when the number of solver replays (summed over
   * attackers) is at most this. Above it the gate releases nothing and says so.
   */
  readonly maxExactWorlds: number;
  /** Default P(member requires halal). Roughly Singapore's Muslim resident share; not fitted to WIBEZ. */
  readonly defaultHalalPrior: number;
  /** Default P(member's ceiling binds on at least the most expensive option). */
  readonly defaultBindingPrior: number;
  /** Default tier shape: each deeper budget tier gets this fraction of the previous tier's mass. */
  readonly tierDecay: number;
  /**
   * Which belief shifts count as lift. Every protected predicate is phrased
   * as "has the constraint" (requires halal; priced out of price p).
   * - "both": |Δ logit|; learning that someone does NOT have a constraint
   *   counts the same as learning that they do.
   * - "increase": max(0, Δ logit); only movement toward "has the constraint"
   *   counts against liftMax and the ledger. Downward movement is capped
   *   separately by decreaseLiftMax.
   */
  readonly liftDirection: "both" | "increase";
  /** Under "increase", the cap on max(0, −Δ logit) from one release. Infinity = uncapped. Ignored under "both". */
  readonly decreaseLiftMax: number;
  /**
   * How the gate picks the released view.
   * - "actual": the most informative view whose check passes for the real
   *   members' records. The choice itself depends on private records, so
   *   the lift bound covers the released content only.
   * - "public": the choice is a function of public information and the
   *   released content alone, and each view's lift is computed conditioned
   *   on the finer views having been refused. The bound then covers the
   *   view and its content together. docs/PLANNING-ENGINE.md, "Public view
   *   selection".
   */
  readonly viewSelection: "actual" | "public";
}

/**
 * Version 1, kept so a release made under it can be replayed: symmetric
 * lift, ln 2, view chosen from the real records.
 */
export const ATTRIBUTION_PARAMS_V1: AttributionParams = Object.freeze({
  version: 1,
  liftMax: Math.LN2,
  leakBudget: Math.log(4),
  maxExactWorlds: 60_000,
  defaultHalalPrior: 0.15,
  defaultBindingPrior: 0.3,
  tierDecay: 0.5,
  liftDirection: "both",
  decreaseLiftMax: Number.POSITIVE_INFINITY,
  viewSelection: "actual",
});

/**
 * Version 2 defaults (docs/PLANNING-ENGINE.md, "Defaults, version 2"):
 * - liftDirection "increase": the product owner accepted counting only
 *   inferences that a member HAS a limit.
 * - viewSelection "public": the bound covers the choice of view as well as
 *   its content (proof sketch and test in the doc).
 * - liftMax ln 3: from one release, another member's odds of having any one
 *   protected constraint can at most triple. Chosen over ln 2 because public
 *   selection at ln 2 almost never releases a plan; still uncalibrated.
 */
export const ATTRIBUTION_PARAMS: AttributionParams = Object.freeze({
  version: 2,
  liftMax: Math.log(3),
  leakBudget: Math.log(4),
  // Under "public" this caps the joint world count; ~1–1.5 µs of CPU per world
  // was measured for large rounds (docs/PLANNING-ENGINE.md).
  maxExactWorlds: 60_000,
  defaultHalalPrior: 0.15,
  defaultBindingPrior: 0.3,
  tierDecay: 0.5,
  liftDirection: "increase",
  decreaseLiftMax: Number.POSITIVE_INFINITY,
  viewSelection: "public",
});

/** Lower/upper compromise thresholds for a group of `n` members. */
export function compromiseThresholds(
  n: number,
  params: PlanningParams = PLANNING_PARAMS,
): { lower: number; upper: number } {
  let row = params.compromiseThresholds[0]!;
  for (const t of params.compromiseThresholds) {
    if (n >= t.minMembers) row = t;
  }
  return { lower: row.lower, upper: row.upper };
}
