/**
 * The attribution gate — docs/PLANNING-ENGINE.md, "Attribution gate".
 *
 * Pure and deterministic: no clock, no randomness, no I/O. Members and
 * options are sorted by id before anything is enumerated, so input order
 * never changes a result.
 */

import { ATTRIBUTION_PARAMS, PLANNING_PARAMS, type AttributionParams, type PlanningParams } from "../params";
import type { MemberId, PlanDecision, PlanRoundInput } from "../types";
import { AttributionInputError } from "./errors";
import { applyLedgerDelta, EMPTY_LEDGER, ledgerAllows, validateLedger } from "./ledger";
import {
  buildRoundModel,
  decideWorld,
  enumerate,
  headlineOf,
  viewLifts,
  worldCount,
  type Enumeration,
  type PredicateLift,
  type RoundModel,
} from "./model";
import {
  RELEASE_VIEWS,
  type GateMethod,
  type GateResult,
  type LeakLedger,
  type LeakLedgerEntry,
  type LiftWitness,
  type ProtectedPredicate,
  type ReleaseViewName,
  type RoundPriors,
  type ViewEvaluation,
} from "./types";
import { distinctPricesDesc, tierCount, tierFeasible } from "./tiers";
import { viewKey, viewPayload, type DecisionHeadline } from "./views";

export interface GateOptions {
  attribution?: AttributionParams;
  planning?: PlanningParams;
}

function validateParams(p: AttributionParams): void {
  const ok =
    p.liftMax >= 0 &&
    !Number.isNaN(p.liftMax) &&
    p.leakBudget >= 0 &&
    !Number.isNaN(p.leakBudget) &&
    p.maxExactWorlds >= 0 &&
    !Number.isNaN(p.maxExactWorlds) &&
    (p.liftDirection === "both" || p.liftDirection === "increase") &&
    p.decreaseLiftMax >= 0 &&
    !Number.isNaN(p.decreaseLiftMax);
  if (!ok) {
    throw new AttributionInputError(
      "invalid_params",
      "liftMax, leakBudget, maxExactWorlds and decreaseLiftMax must be non-negative, and liftDirection must be \"both\" or \"increase\"",
    );
  }
}

/** The real world: every member at their real class. */
function realClasses(model: RoundModel): Int32Array {
  return Int32Array.from(model.memberModels.map((mm) => mm.actualClass));
}

function zeroDelta(model: RoundModel): Record<MemberId, MutableEntry> {
  const out: Record<MemberId, MutableEntry> = {};
  for (const mm of model.memberModels) out[mm.id] = { halal: 0, budget: 0 };
  return out;
}

/**
 * Members whose hard-gate facts alone change the full view: replacing their
 * real type by "no halal requirement, can afford every option" (everything
 * else unchanged, others at their real types) gives a different mode, chosen
 * option or shortlist. Leave-one-out only.
 *
 * A diagnostic, not a certificate: an empty result does not mean a release is
 * safe. Two members can each be non-pivotal alone and jointly decisive (a
 * majority that fails only when both are priced out), and a release can move
 * an attacker's odds about a non-pivotal member through other members' types.
 */
export function pivotalMembers(input: PlanRoundInput, params: PlanningParams = PLANNING_PARAMS): MemberId[] {
  const model = buildRoundModel(input, permissivePriors(input), params);
  const real = realClasses(model);
  const realKey = viewKey("full", headlineOf(decideWorld(model, real)));
  const out: MemberId[] = [];
  model.memberModels.forEach((mm, i) => {
    // Classes are built in type order starting at (no halal, tier 0), which has
    // positive prior under permissivePriors, so the unconstrained type is class 0.
    if (mm.actualClass === 0) return;
    const world = Int32Array.from(real);
    world[i] = 0;
    if (viewKey("full", headlineOf(decideWorld(model, world))) !== realKey) out.push(mm.id);
  });
  return out;
}

/** Every feasible type, the real one included, gets positive prior. Only used to build classes. */
function permissivePriors(input: PlanRoundInput): RoundPriors {
  const prices = distinctPricesDesc(input);
  const tiers = tierCount(prices);
  const feasible = Array.from({ length: tiers }, (_, t) => tierFeasible(t, prices));
  const count = feasible.filter(Boolean).length;
  const row = feasible.map((f) => (f ? 1 / count : 0));
  const out: Record<MemberId, { halalRequired: number; budgetTiers: number[] }> = {};
  for (const m of input.members) out[m.id] = { halalRequired: 0.5, budgetTiers: row };
  return out;
}

type MutableEntry = { -readonly [K in keyof LeakLedgerEntry]: LeakLedgerEntry[K] };

interface Aggregate {
  maxLift: number;
  /** Largest downward shift max(0, −Δ logit); only checked under "increase". */
  maxDecrease: number;
  witness: LiftWitness | null;
  delta: Record<MemberId, MutableEntry>;
}

function predicateOf(model: RoundModel, p: number): ProtectedPredicate {
  return model.predicates[p]!;
}

/**
 * The lift that counts under the direction rule. "both": |shift|.
 * "increase": max(0, shift), so a posterior of 1 is infinite and a posterior
 * of 0 is 0. Predicates are all phrased as "has the constraint".
 */
export function directedLift(shift: number, direction: AttributionParams["liftDirection"]): number {
  return direction === "both" ? Math.abs(shift) : Math.max(0, shift);
}

function absorb(
  model: RoundModel,
  agg: Aggregate,
  attacker: number,
  lifts: PredicateLift[],
  direction: AttributionParams["liftDirection"],
): void {
  for (const l of lifts) {
    const lift = directedLift(l.shift, direction);
    agg.maxDecrease = Math.max(agg.maxDecrease, -l.shift);
    const target = model.memberModels[l.target]!.id;
    const predicate = predicateOf(model, l.predicate);
    const entry = agg.delta[target]!;
    if (predicate.kind === "halal") entry.halal = Math.max(entry.halal, lift);
    else entry.budget = Math.max(entry.budget, lift);
    if (agg.witness === null ? lift > 0 : lift > agg.maxLift) {
      agg.maxLift = lift;
      agg.witness = {
        attacker: model.memberModels[attacker]!.id,
        target,
        predicate,
        prior: l.prior,
        posterior: l.posterior,
        lift,
      };
    }
  }
}

/**
 * Decide what part of a solver decision may be shown to the group.
 *
 * Returns the most informative view whose max lift (over every attacker,
 * every other member and every protected predicate) is at most liftMax and
 * whose ledger delta keeps every entry at or below leakBudget. `none` always
 * passes. `release` is group-safe; `privateDiagnostics` is not.
 */
export function chooseRelease(
  input: PlanRoundInput,
  decision: PlanDecision,
  priors: RoundPriors,
  ledger: LeakLedger = EMPTY_LEDGER,
  options: GateOptions = {},
): GateResult {
  const ap = options.attribution ?? ATTRIBUTION_PARAMS;
  const pp = options.planning ?? PLANNING_PARAMS;
  validateParams(ap);
  validateLedger(ledger);
  const model = buildRoundModel(input, priors, pp);
  const actual: DecisionHeadline = headlineOf(decision);

  const replay = headlineOf(decideWorld(model, realClasses(model)));
  if (viewKey("full", replay) !== viewKey("full", actual)) {
    throw new AttributionInputError("decision_mismatch", "the decision is not the solver's decision for this input");
  }

  const n = model.memberModels.length;
  let worlds = 0;
  for (let j = 0; j < n; j += 1) worlds += worldCount(model, new Set([j]));
  const trivial = model.memberModels.every((mm) => mm.classes.length === 1);
  const method: GateMethod = trivial ? "trivial" : worlds > ap.maxExactWorlds ? "over_limit" : "exact";

  const informative = RELEASE_VIEWS.filter((v) => v !== "none");
  const aggregates = new Map<ReleaseViewName, Aggregate>();
  if (method !== "over_limit") {
    for (const v of informative) {
      aggregates.set(v, { maxLift: 0, maxDecrease: 0, witness: null, delta: zeroDelta(model) });
    }
  }
  if (method === "exact") {
    for (let j = 0; j < n; j += 1) {
      const e: Enumeration = enumerate(model, new Set([j]));
      for (const v of informative) {
        absorb(model, aggregates.get(v)!, j, viewLifts(model, e, v, actual), ap.liftDirection);
      }
    }
  }

  const evaluations: ViewEvaluation[] = RELEASE_VIEWS.map((view): ViewEvaluation => {
    if (view === "none") {
      return {
        view,
        maxLift: 0,
        maxDecreaseLift: 0,
        attainedBy: null,
        ledgerDelta: zeroDelta(model),
        passesLift: true,
        passesBudget: true,
      };
    }
    const agg = aggregates.get(view);
    if (agg === undefined) {
      return {
        view,
        maxLift: null,
        maxDecreaseLift: null,
        attainedBy: null,
        ledgerDelta: null,
        passesLift: false,
        passesBudget: false,
      };
    }
    const decreaseOk = ap.liftDirection === "both" || agg.maxDecrease <= ap.decreaseLiftMax;
    return {
      view,
      maxLift: agg.maxLift,
      maxDecreaseLift: agg.maxDecrease,
      attainedBy: agg.witness,
      ledgerDelta: agg.delta,
      passesLift: agg.maxLift <= ap.liftMax && decreaseOk,
      passesBudget: ledgerAllows(ledger, agg.delta, ap.leakBudget),
    };
  });

  const chosen = evaluations.find((e) => e.passesLift && e.passesBudget)!;
  const delta = chosen.ledgerDelta!;
  return {
    release: {
      view: chosen.view,
      payload: viewPayload(chosen.view, actual),
      maxLift: chosen.maxLift!,
      method,
    },
    privateDiagnostics: {
      attributionParamsVersion: ap.version,
      method,
      worldCount: method === "exact" ? worlds : 0,
      attainedBy: chosen.attainedBy,
      ledgerDelta: delta,
      nextLedger: applyLedgerDelta(ledger, delta),
      evaluations,
      pivotal: pivotalMembers(input, pp),
    },
  };
}

/**
 * Diagnostic: an observer's posterior on every protected predicate of every
 * member they do not know, after seeing `view` of the real decision.
 * `observer` null is an outsider who knows no member's record; otherwise the
 * observer is a member who knows their own. Exact enumeration, no limit.
 */
export function observerPosteriors(
  input: PlanRoundInput,
  priors: RoundPriors,
  observer: MemberId | null,
  view: ReleaseViewName,
  params: PlanningParams = PLANNING_PARAMS,
): { target: MemberId; predicate: ProtectedPredicate; prior: number; posterior: number; lift: number; shift: number }[] {
  const model = buildRoundModel(input, priors, params);
  const fixed = new Set<number>();
  if (observer !== null) {
    const i = model.memberModels.findIndex((mm) => mm.id === observer);
    if (i < 0) throw new AttributionInputError("missing_prior", `unknown observer "${observer}"`);
    fixed.add(i);
  }
  const actual = headlineOf(decideWorld(model, realClasses(model)));
  if (view === "none") {
    return model.memberModels.flatMap((mm, i) =>
      fixed.has(i)
        ? []
        : model.predicates.map((predicate, p) => {
            const prior = mm.priorTrue[p]! / (mm.priorTrue[p]! + mm.priorFalse[p]!);
            return { target: mm.id, predicate, prior, posterior: prior, lift: 0, shift: 0 };
          }),
    );
  }
  return viewLifts(model, enumerate(model, fixed), view, actual).map((l) => ({
    target: model.memberModels[l.target]!.id,
    predicate: predicateOf(model, l.predicate),
    prior: l.prior,
    posterior: l.posterior,
    lift: l.lift,
    shift: l.shift,
  }));
}
