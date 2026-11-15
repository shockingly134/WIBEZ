/**
 * The gate's world model and exact enumeration.
 *
 * For each member, every protected type with positive prior is turned into a
 * row of cells with the solver's own memberCell. Types whose rows the solver
 * cannot tell apart are merged into one class: the decision depends on a row
 * only through which options are attendable (cell >= theta) and the cell
 * value where they are, so two types with the same such signature produce the
 * same decision in every world. Merging is exact, and it is what keeps
 * enumeration small: halal is one class wherever every option is halal-ok,
 * and budget tiers collapse where the extra gate does not change attendance.
 *
 * Worlds are enumerated over classes, and each world is decided by
 * decideFromCells, the code path decidePlan itself runs.
 */

import { memberCell } from "../cells";
import { cellInputFor, decideFromCells, decideFromOptionTraces, scoreOption } from "../decide";
import type { PlanningParams } from "../params";
import type {
  CandidateOption,
  CellResult,
  MemberInput,
  OptionId,
  OptionTrace,
  PlanDecision,
  PlanMode,
  PlanRoundInput,
} from "../types";
import { validatePlanRound } from "../validate";
import { AttributionInputError } from "./errors";
import { actualType, constraintsForType, distinctPricesDesc, tierCount, tierFeasible } from "./tiers";
import type { MemberType, ProtectedPredicate, ReleaseViewName, RoundPriors } from "./types";
import { viewKey, type DecisionHeadline } from "./views";

const byId = <T extends { id: string }>(a: T, b: T): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Probability tolerance for "the tier distribution sums to 1". */
const SUM_TOLERANCE = 1e-9;
/** Lifts below this are float noise from summation order, not information. */
const LIFT_NOISE = 1e-12;

interface ClassModel {
  /** Cells for every option, in id-sorted option order. */
  cells: CellResult[];
  prior: number;
  /** The protected types merged into this class, in canonical type order. */
  types: MemberType[];
  /** Per predicate: fraction of this class's prior mass where the predicate holds / does not. */
  trueFrac: Float64Array;
  falseFrac: Float64Array;
}

interface MemberModel {
  id: string;
  classes: ClassModel[];
  actualClass: number;
  /** Prior mass where each predicate holds / does not (sums to 1 per predicate). */
  priorTrue: Float64Array;
  priorFalse: Float64Array;
  /** Offset of this member's classes in an accumulator's marginal array. */
  offset: number;
}

export interface RoundModel {
  members: MemberInput[];
  options: CandidateOption[];
  votes: PlanRoundInput["votes"];
  params: PlanningParams;
  prices: number[];
  predicates: ProtectedPredicate[];
  memberModels: MemberModel[];
  optionIndex: Map<OptionId, number>;
  classTotal: number;
}

function predicateHolds(p: ProtectedPredicate, type: MemberType, prices: readonly number[]): boolean {
  if (p.kind === "halal") return type.halalRequired;
  // Priced out of price q_s exactly when tier >= s, i.e. q_s is among the tier most expensive prices.
  return prices.indexOf(p.priceCents) < type.tier;
}

function validatePrior(id: string, prior: RoundPriors[string] | undefined, tiers: number, prices: number[]): void {
  if (prior === undefined) throw new AttributionInputError("missing_prior", `no prior for member "${id}"`);
  const h = prior.halalRequired;
  if (typeof h !== "number" || !(h >= 0 && h <= 1)) {
    throw new AttributionInputError("invalid_prior", `halal prior of ${id} must be in [0, 1]`);
  }
  if (!Array.isArray(prior.budgetTiers) || prior.budgetTiers.length !== tiers) {
    throw new AttributionInputError("invalid_prior", `budget tier prior of ${id} must have ${tiers} entries`);
  }
  let sum = 0;
  prior.budgetTiers.forEach((p, t) => {
    if (typeof p !== "number" || !Number.isFinite(p) || p < 0) {
      throw new AttributionInputError("invalid_prior", `budget tier prior of ${id} must be non-negative`);
    }
    if (p > 0 && !tierFeasible(t, prices)) {
      throw new AttributionInputError("invalid_prior", `budget tier ${t} of ${id} is impossible when an option is free`);
    }
    sum += p;
  });
  if (Math.abs(sum - 1) > SUM_TOLERANCE) {
    throw new AttributionInputError("invalid_prior", `budget tier prior of ${id} must sum to 1`);
  }
}

/** Validates the round and the priors, and builds every member's classes. */
export function buildRoundModel(
  input: PlanRoundInput,
  priors: RoundPriors,
  params: PlanningParams,
): RoundModel {
  validatePlanRound(input);
  const members = [...input.members].sort(byId);
  const options = [...input.options].sort(byId);
  const prices = distinctPricesDesc(input);
  const tiers = tierCount(prices);
  const predicates: ProtectedPredicate[] = [
    { kind: "halal" },
    ...prices.map((priceCents) => ({ kind: "budget" as const, priceCents })),
  ];
  const P = predicates.length;

  let offset = 0;
  const memberModels = members.map((m): MemberModel => {
    const prior = Object.hasOwn(priors, m.id) ? priors[m.id] : undefined;
    validatePrior(m.id, prior, tiers, prices);
    const tierSum = prior!.budgetTiers.reduce((a, b) => a + b, 0);
    const real = actualType(m, prices);

    const priorTrue = new Float64Array(P);
    const priorFalse = new Float64Array(P);
    const classes: ClassModel[] = [];
    const classTrue: Float64Array[] = [];
    const classFalse: Float64Array[] = [];
    const bySignature = new Map<string, number>();
    let actualClass = -1;

    for (let tier = 0; tier < tiers; tier += 1) {
      for (const halalRequired of [false, true]) {
        const pType =
          (halalRequired ? prior!.halalRequired : 1 - prior!.halalRequired) *
          (prior!.budgetTiers[tier]! / tierSum);
        if (!(pType > 0)) continue;
        const type = { halalRequired, tier };
        const constraints = constraintsForType(m.constraints, type, prices);
        const cells = options.map((o) => memberCell(constraints, cellInputFor(input, o, m.id), params));
        const signature = cells.map((c) => (c.cell >= params.theta ? String(c.cell) : "x")).join(",");
        let k = bySignature.get(signature);
        if (k === undefined) {
          k = classes.length;
          bySignature.set(signature, k);
          classes.push({ cells, prior: 0, types: [], trueFrac: new Float64Array(P), falseFrac: new Float64Array(P) });
          classTrue.push(new Float64Array(P));
          classFalse.push(new Float64Array(P));
        }
        classes[k]!.prior += pType;
        classes[k]!.types.push(type);
        predicates.forEach((p, pi) => {
          if (predicateHolds(p, type, prices)) {
            classTrue[k]![pi]! += pType;
            priorTrue[pi]! += pType;
          } else {
            classFalse[k]![pi]! += pType;
            priorFalse[pi]! += pType;
          }
        });
        if (halalRequired === real.halalRequired && tier === real.tier) actualClass = k;
      }
    }
    if (actualClass < 0) {
      throw new AttributionInputError(
        "prior_excludes_actual",
        `the prior gives member "${m.id}"'s real protected type probability 0`,
      );
    }
    classes.forEach((c, k) => {
      for (let pi = 0; pi < P; pi += 1) {
        c.trueFrac[pi] = classTrue[k]![pi]! / c.prior;
        c.falseFrac[pi] = classFalse[k]![pi]! / c.prior;
      }
    });
    const model: MemberModel = { id: m.id, classes, actualClass, priorTrue, priorFalse, offset };
    offset += classes.length;
    return model;
  });

  return {
    members,
    options,
    votes: input.votes,
    params,
    prices,
    predicates,
    memberModels,
    optionIndex: new Map(options.map((o, i) => [o.id, i] as const)),
    classTotal: offset,
  };
}

const MODES: readonly PlanMode[] = ["include", "majority", "insufficient_options"];

/** A compact numeric key for a decision's headline (mode + ordered shortlist; chosen is shortlist[0]). */
function headlineCode(model: RoundModel, d: PlanDecision): number {
  const base = model.options.length + 1;
  let code = 0;
  let place = 1;
  for (const id of d.shortlist) {
    code += (model.optionIndex.get(id)! + 1) * place;
    place *= base;
  }
  return MODES.indexOf(d.mode) + 3 * code;
}

export function headlineOf(d: Pick<PlanDecision, "mode" | "chosen" | "shortlist">): DecisionHeadline {
  return { mode: d.mode, chosen: d.chosen, shortlist: [...d.shortlist] };
}

/** Decide one world given a class index per member. */
export function decideWorld(model: RoundModel, classOf: ArrayLike<number>): PlanDecision {
  const rows = model.memberModels.map((mm, i) => mm.classes[classOf[i]!]!.cells);
  return decideFromCells(
    model.members,
    model.options,
    model.votes,
    (oi, mi) => rows[mi]![oi]!,
    model.params,
  );
}

/**
 * columnClass[i][k][o]: index of member i's class k among the distinct
 * (attendable, cell) values member i can have on option o. radix[i][o] is the
 * place value of member i in option o's column key.
 */
function columnClasses(model: RoundModel): { columnClass: number[][][]; radix: number[][] } {
  const m = model.options.length;
  const columnClass: number[][][] = [];
  const radix: number[][] = [];
  const place = new Array<number>(m).fill(1);
  for (const mm of model.memberModels) {
    const perClass: number[][] = mm.classes.map(() => new Array<number>(m).fill(0));
    const r = new Array<number>(m).fill(0);
    for (let oi = 0; oi < m; oi += 1) {
      const seen = new Map<string, number>();
      mm.classes.forEach((c, k) => {
        const cell = c.cells[oi]!.cell;
        const sig = cell >= model.params.theta ? String(cell) : "x";
        let idx = seen.get(sig);
        if (idx === undefined) {
          idx = seen.size;
          seen.set(sig, idx);
        }
        perClass[k]![oi] = idx;
      });
      r[oi] = place[oi]!;
      place[oi] = place[oi]! * seen.size;
    }
    columnClass.push(perClass);
    radix.push(r);
  }
  return { columnClass, radix };
}

export interface Accumulator {
  mass: number;
  /** Mass by (member, class): marginal[offset_i + k]. */
  marginal: Float64Array;
  /**
   * Only with `pairwise`: mass by two (member, class) pairs,
   * pair[(offset_j + a) · classTotal + offset_i + b]. The diagonal block of a
   * member holds its marginal.
   */
  pair: Float64Array | null;
  headline: DecisionHeadline;
}

export interface Enumeration {
  /** Member indices held at their real type (the attacker), or none for an outside observer. */
  fixed: ReadonlySet<number>;
  worlds: number;
  outcomes: Accumulator[];
}

/** Number of worlds an enumeration with these members fixed would visit. */
export function worldCount(model: RoundModel, fixed: ReadonlySet<number>): number {
  let count = 1;
  model.memberModels.forEach((mm, i) => {
    if (!fixed.has(i)) count *= mm.classes.length;
  });
  return count;
}

/**
 * Every joint assignment of classes to the non-fixed members, weighted by its
 * prior, grouped by the solver's full decision headline.
 */
export function enumerate(
  model: RoundModel,
  fixed: ReadonlySet<number>,
  /** Test hook: called with each world's class vector and the fast path's decision. */
  onWorld?: (classOf: Readonly<Int32Array>, decision: PlanDecision) => void,
  /**
   * Also accumulate pairwise (member, class) × (member, class) mass per
   * outcome. The public view selection needs it: one joint enumeration then
   * gives every attacker's posterior under every record they could hold.
   */
  pairwise = false,
): Enumeration {
  const n = model.memberModels.length;
  const unknown: number[] = [];
  const classOf = new Int32Array(n);
  model.memberModels.forEach((mm, i) => {
    if (fixed.has(i)) classOf[i] = mm.actualClass;
    else unknown.push(i);
  });
  const rows = model.memberModels.map((mm, i) => mm.classes[classOf[i]!]!.cells);
  const cellAt = (oi: number, mi: number) => rows[mi]![oi]!;
  const byCode = new Map<number, Accumulator>();
  const outcomes: Accumulator[] = [];
  let worlds = 0;

  // Memoised per-option scoring. An option's trace depends only on its column
  // of cells, and through a cell only on (attendable, value), so the column is
  // keyed by each member's column class. The solver's own scoreOption fills a
  // miss, and its own decideFromOptionTraces makes the decision.
  const m = model.options.length;
  const { columnClass, radix } = columnClasses(model);
  const memo = Array.from({ length: m }, () => new Map<number, OptionTrace>());
  const traces: OptionTrace[] = new Array<OptionTrace>(m);

  for (;;) {
    let weight = 1;
    for (const i of unknown) weight *= model.memberModels[i]!.classes[classOf[i]!]!.prior;
    for (let oi = 0; oi < m; oi += 1) {
      let key = 0;
      for (let i = 0; i < n; i += 1) key += columnClass[i]![classOf[i]!]![oi]! * radix[i]![oi]!;
      let t = memo[oi]!.get(key);
      if (t === undefined) {
        t = scoreOption(model.options[oi]!, oi, model.members, model.votes, cellAt, model.params, null);
        memo[oi]!.set(key, t);
      }
      traces[oi] = t;
    }
    const d = decideFromOptionTraces(model.members, traces, model.params);
    if (onWorld !== undefined) onWorld(classOf, d);
    const code = headlineCode(model, d);
    let acc = byCode.get(code);
    if (acc === undefined) {
      acc = {
        mass: 0,
        marginal: new Float64Array(model.classTotal),
        pair: pairwise ? new Float64Array(model.classTotal * model.classTotal) : null,
        headline: headlineOf(d),
      };
      byCode.set(code, acc);
      outcomes.push(acc);
    }
    acc.mass += weight;
    for (const i of unknown) acc.marginal[model.memberModels[i]!.offset + classOf[i]!]! += weight;
    if (acc.pair !== null) {
      const ct = model.classTotal;
      for (let a = 0; a < n; a += 1) {
        const row = (model.memberModels[a]!.offset + classOf[a]!) * ct;
        for (let b = 0; b < n; b += 1) acc.pair[row + model.memberModels[b]!.offset + classOf[b]!]! += weight;
      }
    }
    worlds += 1;

    // Odometer over the unknown members, last member fastest.
    let pos = unknown.length - 1;
    while (pos >= 0) {
      const i = unknown[pos]!;
      const mm = model.memberModels[i]!;
      classOf[i] = classOf[i]! + 1;
      if (classOf[i]! < mm.classes.length) {
        rows[i] = mm.classes[classOf[i]!]!.cells;
        break;
      }
      classOf[i] = 0;
      rows[i] = mm.classes[0]!.cells;
      pos -= 1;
    }
    if (pos < 0) break;
  }
  return { fixed, worlds, outcomes };
}

/**
 * logit(T / (T + F)) − logit(pT / (pT + pF)) for posterior masses T, F and
 * prior masses pT, pF (all of pT, pF > 0, and T + F > 0). +∞ when F = 0,
 * −∞ when T = 0; shifts below float noise are 0.
 */
export function logOddsShift(T: number, F: number, pT: number, pF: number): number {
  if (T === 0) return Number.NEGATIVE_INFINITY;
  if (F === 0) return Number.POSITIVE_INFINITY;
  const shift = Math.log(T / F) - Math.log(pT / pF);
  return Math.abs(shift) < LIFT_NOISE ? 0 : shift;
}

export interface PredicateLift {
  target: number;
  predicate: number;
  prior: number;
  posterior: number;
  /** |shift|: the symmetric ("both") lift. */
  lift: number;
  /** logit(posterior) − logit(prior); +∞ at posterior 1, −∞ at posterior 0. */
  shift: number;
}

/**
 * Posterior and lift for every non-fixed target and every predicate, given
 * that the released `view` equals its value under `actual`.
 *
 * shift = logit(posterior) − logit(prior), computed as a log-odds
 * difference; a posterior of exactly 1 (0), from a prior strictly between, is
 * +∞ (−∞). lift = |shift|. A predicate with prior 0 or 1 cannot move and has
 * shift 0.
 */
export function viewLifts(
  model: RoundModel,
  e: Enumeration,
  view: ReleaseViewName,
  actual: DecisionHeadline,
): PredicateLift[] {
  const target = viewKey(view, actual);
  const marginal = new Float64Array(model.classTotal);
  for (const acc of e.outcomes) {
    if (viewKey(view, acc.headline) !== target) continue;
    for (let k = 0; k < marginal.length; k += 1) marginal[k]! += acc.marginal[k]!;
  }

  const out: PredicateLift[] = [];
  model.memberModels.forEach((mm, i) => {
    if (e.fixed.has(i)) return;
    for (let p = 0; p < model.predicates.length; p += 1) {
      const pT = mm.priorTrue[p]!;
      const pF = mm.priorFalse[p]!;
      const prior = pT / (pT + pF);
      if (pT === 0 || pF === 0) {
        out.push({ target: i, predicate: p, prior, posterior: prior, lift: 0, shift: 0 });
        continue;
      }
      let T = 0;
      let F = 0;
      mm.classes.forEach((c, k) => {
        const w = marginal[mm.offset + k]!;
        T += w * c.trueFrac[p]!;
        F += w * c.falseFrac[p]!;
      });
      // The real world is always consistent with the real view, so T + F > 0.
      const posterior = T / (T + F);
      const shift = logOddsShift(T, F, pT, pF);
      out.push({ target: i, predicate: p, prior, posterior, lift: Math.abs(shift), shift });
    }
  });
  return out;
}
