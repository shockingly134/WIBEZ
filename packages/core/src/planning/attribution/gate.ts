/**
 * The attribution gate — docs/PLANNING-ENGINE.md, "Attribution gate".
 *
 * Pure and deterministic: no clock, no randomness, no I/O. Members and
 * options are sorted by id before anything is enumerated, so input order
 * never changes a result.
 */

import { ATTRIBUTION_PARAMS, PLANNING_PARAMS, type AttributionParams, type PlanningParams } from "../params";
import type { MemberId, PlanDecision, PlanRoundInput } from "../types";
import { directedLift } from "./direction";
import { AttributionInputError } from "./errors";
import { applyLedgerDelta, EMPTY_LEDGER, ledgerAllows, validateLedger } from "./ledger";
import {
  buildRoundModel,
  decideWorld,
  enumerate,
  headlineOf,
  logOddsShift,
  viewLifts,
  worldCount,
  type Accumulator,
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
import { evalKey, selectPublic, type ContentEvaluation, type PublicSelection } from "./public-selection";

export { directedLift };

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
    (p.viewSelection === "actual" || p.viewSelection === "public") &&
    p.decreaseLiftMax >= 0 &&
    !Number.isNaN(p.decreaseLiftMax);
  if (!ok) {
    throw new AttributionInputError(
      "invalid_params",
      "liftMax, leakBudget, maxExactWorlds and decreaseLiftMax must be non-negative, liftDirection must be \"both\" or \"increase\", and viewSelection \"actual\" or \"public\"",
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
 * Under viewSelection "actual": the most informative view whose max lift
 * (over every attacker at their real record, every other member and every
 * protected predicate) is at most liftMax and whose ledger delta keeps every
 * entry at or below leakBudget. `none` always passes.
 *
 * Under "public": the view is chosen by a rule that reads only public
 * information and the released content (public-selection.ts). Each lift is
 * conditioned on the finer views having been refused and is checked for
 * every record each attacker could hold. `none` is checked too.
 *
 * `release` is group-safe; `privateDiagnostics` is not.
 */
export function chooseRelease(
  input: PlanRoundInput,
  decision: PlanDecision,
  priors: RoundPriors,
  ledger: LeakLedger = EMPTY_LEDGER,
  options: GateOptions = {},
): GateResult {
  return runGate(input, decision, priors, ledger, options).result;
}

interface GateRun {
  result: GateResult;
  model: RoundModel;
  /** Public selection with exact enumeration only: the released content's evaluation. */
  released: ContentEvaluation | null;
}

const unevaluated = (view: ReleaseViewName): ViewEvaluation => ({
  view,
  maxLift: null,
  maxDecreaseLift: null,
  attainedBy: null,
  ledgerDelta: null,
  passesLift: false,
  passesBudget: false,
});

function runGate(
  input: PlanRoundInput,
  decision: PlanDecision,
  priors: RoundPriors,
  ledger: LeakLedger,
  options: GateOptions,
): GateRun {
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
  const isPublic = ap.viewSelection === "public";
  let worlds = 0;
  if (isPublic) worlds = worldCount(model, new Set());
  else for (let j = 0; j < n; j += 1) worlds += worldCount(model, new Set([j]));
  const trivial = model.memberModels.every((mm) => mm.classes.length === 1);
  // The method depends only on class counts, which are part of the world
  // model, so the trivial and over_limit branches reveal nothing extra.
  const method: GateMethod = trivial ? "trivial" : worlds > ap.maxExactWorlds ? "over_limit" : "exact";

  if (isPublic && method === "exact") {
    const e = enumerate(model, new Set(), undefined, true);
    const sel: PublicSelection = selectPublic(model, e.outcomes, ap, ledger);
    const realKey = viewKey("full", actual);
    const real: Accumulator = e.outcomes.find((o) => viewKey("full", o.headline) === realKey)!;
    const view = sel.selected.get(real)!;
    // The real world's path down the ladder: it reaches view k only if its
    // content failed at every finer view, so each lookup is its own group.
    const shown = (v: ReleaseViewName): ContentEvaluation | undefined =>
      sel.evaluations.get(evalKey(v, viewKey(v, actual)));
    const evaluations: ViewEvaluation[] = RELEASE_VIEWS.map(unevaluated);
    for (let k = 0; k < RELEASE_VIEWS.length; k += 1) {
      const v = RELEASE_VIEWS[k]!;
      const ev = shown(v);
      if (ev === undefined) {
        if (v === "none") continue;
        break;
      }
      evaluations[k] = {
        view: v,
        maxLift: ev.maxLift,
        maxDecreaseLift: ev.maxDecrease,
        attainedBy: ev.witness,
        ledgerDelta: ev.delta,
        passesLift: ev.passesLift,
        passesBudget: ev.passesBudget,
        ...(ev.withdrawn === true ? { withdrawn: true } : {}),
      };
      if (v !== "none" && ev.passesLift && ev.passesBudget) {
        if (ev.withdrawn !== true) break;
        // Withdrawn: the real world is released as `none`; skip to it.
        k = RELEASE_VIEWS.length - 2;
      }
    }
    const released = sel.evaluations.get(evalKey(view, viewKey(view, actual)))!;
    return {
      model,
      released,
      result: {
        release: { view, payload: viewPayload(view, actual), maxLift: released.maxLift, method },
        privateDiagnostics: {
          attributionParamsVersion: ap.version,
          method,
          worldCount: worlds,
          attainedBy: released.witness,
          ledgerDelta: released.delta,
          nextLedger: applyLedgerDelta(ledger, released.delta),
          evaluations,
          pivotal: pivotalMembers(input, pp),
          viewSelection: ap.viewSelection,
          withdrawnContents: sel.withdrawn,
        },
      },
    };
  }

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
    if (agg === undefined) return unevaluated(view);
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
    model,
    released: null,
    result: {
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
        viewSelection: ap.viewSelection,
        withdrawnContents: 0,
      },
    },
  };
}

export interface ClaimedPosterior {
  attacker: MemberId;
  target: MemberId;
  predicate: ProtectedPredicate;
  prior: number;
  posterior: number;
  /** logit(posterior) − logit(prior). */
  shift: number;
}

/**
 * PRIVATE diagnostic and test hook. For every member as attacker, at their
 * real record: the posterior on each other member's protected facts that the
 * gate's lift calculation assigned to the release it chose.
 *
 * Under "actual" that conditions on the released content alone (on nothing
 * for `none`). Under "public" it conditions on the content and on the finer
 * views having been refused. Comparing it with the attacker's true posterior
 * given the release, computed by re-running the gate in every world, is the
 * soundness test of view selection.
 */
export function claimedPosteriors(
  input: PlanRoundInput,
  decision: PlanDecision,
  priors: RoundPriors,
  ledger: LeakLedger = EMPTY_LEDGER,
  options: GateOptions = {},
): ClaimedPosterior[] {
  const run = runGate(input, decision, priors, ledger, options);
  const { model, released } = run;
  const view = run.result.release.view;
  const out: ClaimedPosterior[] = [];
  const ct = model.classTotal;
  model.memberModels.forEach((mj, j) => {
    if (released === null) {
      for (const r of observerPosteriors(input, priors, mj.id, view, options.planning ?? PLANNING_PARAMS)) {
        out.push({ attacker: mj.id, target: r.target, predicate: r.predicate, prior: r.prior, posterior: r.posterior, shift: r.shift });
      }
      return;
    }
    const row = (mj.offset + mj.actualClass) * ct;
    model.memberModels.forEach((mi, i) => {
      if (i === j) return;
      model.predicates.forEach((predicate, p) => {
        const pT = mi.priorTrue[p]!;
        const pF = mi.priorFalse[p]!;
        const prior = pT / (pT + pF);
        if (pT === 0 || pF === 0) {
          out.push({ attacker: mj.id, target: mi.id, predicate, prior, posterior: prior, shift: 0 });
          return;
        }
        let T = 0;
        let F = 0;
        mi.classes.forEach((c, k) => {
          const w = released.pair[row + mi.offset + k]!;
          T += w * c.trueFrac[p]!;
          F += w * c.falseFrac[p]!;
        });
        out.push({
          attacker: mj.id,
          target: mi.id,
          predicate,
          prior,
          posterior: T / (T + F),
          shift: logOddsShift(T, F, pT, pF),
        });
      });
    });
  });
  return out;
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
