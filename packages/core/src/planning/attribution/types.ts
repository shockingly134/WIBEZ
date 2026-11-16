/**
 * Public types for the attribution gate — docs/PLANNING-ENGINE.md,
 * "Attribution gate".
 *
 * Two kinds of output, kept in separate objects on purpose:
 * - `GroupRelease` is what may be shown to the group: the released payload
 *   plus aggregate numbers. It never names a member.
 * - `GatePrivateDiagnostics` names members (who could learn what about whom)
 *   and is for server logs and the admin console only, under the same rule as
 *   the solver trace: never shown to members or to the group-facing model.
 */

import type { MemberId, OptionId, PlanMode } from "../types";

/**
 * A member's protected type: whether they require halal, and their budget
 * tier relative to the distinct option prices of this round. Tier t means the
 * member is priced out of exactly the t most expensive distinct prices; tier 0
 * can afford every option.
 */
export interface MemberType {
  halalRequired: boolean;
  tier: number;
}

/**
 * Designer-set prior for one member. Uncalibrated. Halal and budget tier are
 * independent under the prior, and members are independent of each other.
 */
export interface MemberPrior {
  /** P(member requires halal), in [0, 1]. */
  readonly halalRequired: number;
  /**
   * P(tier = t) for t = 0..D, where D is the number of distinct option prices
   * in the round. Must sum to 1. When the cheapest price is 0 the last tier is
   * impossible (a ceiling cannot be negative) and must have probability 0.
   */
  readonly budgetTiers: readonly number[];
}

export type RoundPriors = Readonly<Record<MemberId, MemberPrior>>;

/**
 * Release views, most informative first. Each is a deterministic function of
 * the solver's decision.
 * - full: mode word, chosen option, shortlist in order.
 * - chosen_and_shortlist: chosen option and ordered shortlist, no mode word.
 * - chosen_only: the chosen option alone.
 * - shortlist_set: the shortlist as an unordered set (sorted by id), with no
 *   marker of which option the solver chose ("here are a few options").
 * - none: nothing this round.
 */
export type ReleaseViewName =
  | "full"
  | "chosen_and_shortlist"
  | "chosen_only"
  | "shortlist_set"
  | "none";

export const RELEASE_VIEWS: readonly ReleaseViewName[] = Object.freeze([
  "full",
  "chosen_and_shortlist",
  "chosen_only",
  "shortlist_set",
  "none",
]);

/** Group-safe payloads: option ids and the mode word only, never a member id. */
export type ReleasedPayload =
  | { view: "full"; mode: PlanMode; chosen: OptionId | null; shortlist: OptionId[] }
  | { view: "chosen_and_shortlist"; chosen: OptionId | null; shortlist: OptionId[] }
  | { view: "chosen_only"; chosen: OptionId | null }
  | { view: "shortlist_set"; options: OptionId[] }
  | { view: "none" };

/**
 * How the lifts were computed.
 * - exact: every world with positive prior was enumerated.
 * - trivial: no member's protected type can change any cell, so every lift is 0.
 * - over_limit: too many worlds to enumerate; nothing was evaluated and the
 *   gate released `none`.
 */
export type GateMethod = "exact" | "trivial" | "over_limit";

/** A protected predicate about a target member. */
export type ProtectedPredicate =
  | { kind: "halal" }
  /** The member's ceiling is below this option price (they are priced out of it). */
  | { kind: "budget"; priceCents: number };

/** Ledger entries are keyed per member by these two stable names. */
export type LedgerPredicate = "halal" | "budget";

export interface LeakLedgerEntry {
  readonly halal: number;
  readonly budget: number;
}

/**
 * Accumulated lift per (member, predicate) across releases to one group.
 * PRIVATE: it shows which members were close to being identified.
 */
export type LeakLedger = Readonly<Record<MemberId, LeakLedgerEntry>>;

/** What may be handed to code that talks to the group. */
export interface GroupRelease {
  view: ReleaseViewName;
  payload: ReleasedPayload;
  /** Largest lift any member could get about any other member's protected fact from this release. */
  maxLift: number;
  method: GateMethod;
}

export interface LiftWitness {
  attacker: MemberId;
  /**
   * Only under public view selection, where the check covers every record an
   * attacker could hold: whether the attaining record is the attacker's real
   * one or a hypothetical one.
   */
  attackerRecord?: "real" | "hypothetical";
  target: MemberId;
  predicate: ProtectedPredicate;
  prior: number;
  posterior: number;
  lift: number;
}

export interface ViewEvaluation {
  view: ReleaseViewName;
  /** Largest lift under the direction rule; null when the view was not evaluated (over_limit). */
  maxLift: number | null;
  /**
   * Largest downward shift max(0, logit(prior) − logit(posterior)) on any
   * "has the constraint" predicate. Checked against decreaseLiftMax only under
   * "increase"; under "both" it is already part of maxLift.
   */
  maxDecreaseLift: number | null;
  attainedBy: LiftWitness | null;
  /** Per-member lift this view would add to the ledger. */
  ledgerDelta: LeakLedger | null;
  passesLift: boolean;
  passesBudget: boolean;
  /**
   * Only under "public": this content passed its own check but was withdrawn
   * into `none`, because releasing it would have made `none` fail.
   */
  withdrawn?: boolean;
}

/**
 * PRIVATE GATE OUTPUT. Names members and the facts they were at risk on.
 * Logs and admin only; never shown to members or the group-facing model.
 */
export interface GatePrivateDiagnostics {
  attributionParamsVersion: number;
  method: GateMethod;
  /** Solver replays enumerated, summed over attackers. */
  worldCount: number;
  attainedBy: LiftWitness | null;
  ledgerDelta: LeakLedger;
  nextLedger: LeakLedger;
  evaluations: ViewEvaluation[];
  /** Members whose hard-gate facts alone, replaced by "no constraint", change the full view. */
  pivotal: MemberId[];
  /** Which selection rule produced the release (the params' viewSelection). */
  viewSelection: "actual" | "public";
  /**
   * Under "public": how many contents (over all worlds, not just the real
   * one) passed their own check but were withdrawn so that `none` could
   * pass. Always 0 under "actual".
   */
  withdrawnContents: number;
}

export interface GateResult {
  release: GroupRelease;
  privateDiagnostics: GatePrivateDiagnostics;
}
