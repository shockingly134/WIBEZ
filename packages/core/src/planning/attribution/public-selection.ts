/**
 * Public view selection — docs/PLANNING-ENGINE.md, "Public view selection".
 *
 * The released view must be a function of information every attacker
 * already has, plus the released content, so that the choice of view tells
 * nobody anything the lift calculation has not already charged for.
 *
 * Construction. Enumerate every joint world (a class for every member, the
 * real one included) once, grouped by the solver's full decision headline.
 * Walk the views from finest to coarsest. At view v, the worlds not yet
 * released at a finer view are grouped by their v-content c. A content is
 * releasable when, for every attacker j and EVERY record j could hold, the
 * posterior over the others' types given (j's record, v-content = c, no finer
 * view was released) moves no protected fact by more than liftMax, and its
 * ledger charge fits. The worlds of a releasable content are released at v;
 * the rest fall through. Whatever is left is released as `none`, which is
 * checked the same way. If `none` fails, released contents are withdrawn
 * into `none` until it passes; in the limit nothing is released in any
 * world, which has lift 0 exactly.
 *
 * Every step reads only the world model, the priors, the parameters and the
 * ledger, never which world is real. So the attacker can compute the whole
 * map from worlds to releases, and their posterior given the release is
 * exactly the conditioned posterior that was checked.
 */

import type { AttributionParams } from "../params";
import type { MemberId } from "../types";
import { directedLift } from "./direction";
import { ledgerAllows } from "./ledger";
import { logOddsShift, type Accumulator, type RoundModel } from "./model";
import {
  RELEASE_VIEWS,
  type LeakLedger,
  type LeakLedgerEntry,
  type LiftWitness,
  type ReleaseViewName,
} from "./types";
import { viewKey } from "./views";

type MutableEntry = { -readonly [K in keyof LeakLedgerEntry]: LeakLedgerEntry[K] };

/** One released content at one view, evaluated over every attacker record. */
export interface ContentEvaluation {
  view: ReleaseViewName;
  /** viewKey of the content. */
  key: string;
  /** Prior mass of the worlds that release this content. */
  mass: number;
  maxLift: number;
  maxDecrease: number;
  witness: LiftWitness | null;
  delta: Record<MemberId, MutableEntry>;
  passesLift: boolean;
  passesBudget: boolean;
  /** Passed its own check, but was withdrawn into `none` so that `none` could pass. */
  withdrawn?: boolean;
  /**
   * Pairwise (member, class) mass over the worlds that release this content,
   * as in Accumulator.pair. Kept so a posterior can be read back.
   */
  pair: Float64Array;
}

export interface PublicSelection {
  /** How many released contents were withdrawn into `none`. */
  withdrawn: number;
  /** Selected view per outcome. */
  selected: Map<Accumulator, ReleaseViewName>;
  /** Evaluations by evalKey(view, content key), for every content evaluated in the final walk. */
  evaluations: Map<string, ContentEvaluation>;
}

export const evalKey = (view: ReleaseViewName, key: string): string => JSON.stringify([view, key]);

function zeroDelta(model: RoundModel): Record<MemberId, MutableEntry> {
  const out: Record<MemberId, MutableEntry> = {};
  for (const mm of model.memberModels) out[mm.id] = { halal: 0, budget: 0 };
  return out;
}

/**
 * Lifts of releasing (view, content) when the worlds that release it are
 * `group`: every attacker, every record with positive mass in the group,
 * every other member and every protected predicate.
 */
export function evaluateContent(
  model: RoundModel,
  group: readonly Accumulator[],
  view: ReleaseViewName,
  key: string,
  ap: AttributionParams,
  ledger: LeakLedger,
): ContentEvaluation {
  const ct = model.classTotal;
  const pair = new Float64Array(ct * ct);
  let mass = 0;
  for (const o of group) {
    mass += o.mass;
    const src = o.pair!;
    for (let k = 0; k < src.length; k += 1) pair[k]! += src[k]!;
  }
  const delta = zeroDelta(model);
  let maxLift = 0;
  let maxDecrease = 0;
  let witness: LiftWitness | null = null;
  const mms = model.memberModels;

  for (let j = 0; j < mms.length; j += 1) {
    const mj = mms[j]!;
    for (let a = 0; a < mj.classes.length; a += 1) {
      const row = (mj.offset + a) * ct;
      if (!(pair[row + mj.offset + a]! > 0)) continue;
      for (let i = 0; i < mms.length; i += 1) {
        if (i === j) continue;
        const mi = mms[i]!;
        for (let p = 0; p < model.predicates.length; p += 1) {
          const pT = mi.priorTrue[p]!;
          const pF = mi.priorFalse[p]!;
          if (pT === 0 || pF === 0) continue;
          let T = 0;
          let F = 0;
          for (let k = 0; k < mi.classes.length; k += 1) {
            const w = pair[row + mi.offset + k]!;
            T += w * mi.classes[k]!.trueFrac[p]!;
            F += w * mi.classes[k]!.falseFrac[p]!;
          }
          const shift = logOddsShift(T, F, pT, pF);
          const lift = directedLift(shift, ap.liftDirection);
          maxDecrease = Math.max(maxDecrease, -shift);
          const predicate = model.predicates[p]!;
          const entry = delta[mi.id]!;
          if (predicate.kind === "halal") entry.halal = Math.max(entry.halal, lift);
          else entry.budget = Math.max(entry.budget, lift);
          if (witness === null ? lift > 0 : lift > maxLift) {
            maxLift = lift;
            witness = {
              attacker: mj.id,
              attackerRecord: a === mj.actualClass ? "real" : "hypothetical",
              target: mi.id,
              predicate,
              prior: pT / (pT + pF),
              posterior: T / (T + F),
              lift,
            };
          }
        }
      }
    }
  }
  const decreaseOk = ap.liftDirection === "both" || maxDecrease <= ap.decreaseLiftMax;
  return {
    view,
    key,
    mass,
    maxLift,
    maxDecrease,
    witness,
    delta,
    passesLift: maxLift <= ap.liftMax && decreaseOk,
    passesBudget: ledgerAllows(ledger, delta, ap.leakBudget),
    pair,
  };
}

const passes = (e: ContentEvaluation): boolean => e.passesLift && e.passesBudget;

/**
 * The counted lift of the none-witness's (attacker record, target,
 * predicate) if `extra`'s worlds were added to `none`'s. Used only to rank
 * which released content to withdraw next.
 */
function witnessLiftWith(
  model: RoundModel,
  none: ContentEvaluation,
  extra: ContentEvaluation,
  ap: AttributionParams,
): number {
  const w = none.witness!;
  const ct = model.classTotal;
  const j = model.memberModels.findIndex((mm) => mm.id === w.attacker);
  const i = model.memberModels.findIndex((mm) => mm.id === w.target);
  const p = model.predicates.findIndex((q) => JSON.stringify(q) === JSON.stringify(w.predicate));
  const mj = model.memberModels[j]!;
  const mi = model.memberModels[i]!;
  // The witness's record: the attacker class with the largest counted lift.
  let worst = 0;
  for (let a = 0; a < mj.classes.length; a += 1) {
    const row = (mj.offset + a) * ct;
    if (!(none.pair[row + mj.offset + a]! + extra.pair[row + mj.offset + a]! > 0)) continue;
    let T = 0;
    let F = 0;
    for (let k = 0; k < mi.classes.length; k += 1) {
      const m = none.pair[row + mi.offset + k]! + extra.pair[row + mi.offset + k]!;
      T += m * mi.classes[k]!.trueFrac[p]!;
      F += m * mi.classes[k]!.falseFrac[p]!;
    }
    worst = Math.max(worst, directedLift(logOddsShift(T, F, mi.priorTrue[p]!, mi.priorFalse[p]!), ap.liftDirection));
  }
  return worst;
}

/**
 * The public selection over a joint enumeration (every member unknown,
 * `pairwise` on). Deterministic, and independent of which world is real.
 *
 * 1. Walk the views finest to coarsest. At each view, group the worlds not
 *    yet released by their content; release a content when it passes for
 *    every attacker record, conditioned on reaching this view.
 * 2. The rest is `none`. If `none` fails, withdraw released contents into
 *    `none` one at a time, each time the content that most lowers the lift of
 *    `none`'s current witness (first in walk order on ties), until `none`
 *    passes. Withdrawing a content changes no other content's set of worlds:
 *    its worlds were released at its view, so they never reached a coarser one.
 *    In the limit every world is `none`, whose posterior is the prior.
 */
export function selectPublic(
  model: RoundModel,
  outcomes: readonly Accumulator[],
  ap: AttributionParams,
  ledger: LeakLedger,
): PublicSelection {
  const evaluations = new Map<string, ContentEvaluation>();
  const releasedGroups = new Map<string, Accumulator[]>();
  const released: ContentEvaluation[] = [];
  let remaining: Accumulator[] = [...outcomes];
  for (let v = 0; v < RELEASE_VIEWS.length - 1; v += 1) {
    const view = RELEASE_VIEWS[v]!;
    const groups = new Map<string, Accumulator[]>();
    for (const o of remaining) {
      const key = viewKey(view, o.headline);
      const g = groups.get(key);
      if (g === undefined) groups.set(key, [o]);
      else g.push(o);
    }
    const next: Accumulator[] = [];
    for (const [key, group] of groups) {
      const e = evaluateContent(model, group, view, key, ap, ledger);
      evaluations.set(evalKey(view, key), e);
      if (passes(e)) {
        released.push(e);
        releasedGroups.set(evalKey(view, key), group);
      } else next.push(...group);
    }
    remaining = next;
  }

  const withdrawn: ContentEvaluation[] = [];
  const noneKey = evalKey("none", "");
  let noneGroup = remaining;
  let none = evaluateContent(model, noneGroup, "none", "", ap, ledger);
  while (noneGroup.length > 0 && !passes(none) && released.length > 0) {
    let pick = 0;
    if (none.witness !== null && none.maxLift > ap.liftMax) {
      let best = Number.POSITIVE_INFINITY;
      released.forEach((c, k) => {
        const l = witnessLiftWith(model, none, c, ap);
        if (l < best) {
          best = l;
          pick = k;
        }
      });
    } else {
      // Failing on the downward cap or the ledger only: withdraw the heaviest content.
      released.forEach((c, k) => {
        if (c.mass > released[pick]!.mass) pick = k;
      });
    }
    const c = released.splice(pick, 1)[0]!;
    withdrawn.push(c);
    noneGroup = [...noneGroup, ...releasedGroups.get(evalKey(c.view, c.key))!];
    none = evaluateContent(model, noneGroup, "none", "", ap, ledger);
  }
  // Pruning pass: the greedy order can withdraw a content that a later
  // withdrawal made unnecessary. Try to put each one back, latest first, and
  // keep it released whenever `none` still passes without it.
  for (let k = withdrawn.length - 1; k >= 0; k -= 1) {
    const c = withdrawn[k]!;
    const back = new Set(releasedGroups.get(evalKey(c.view, c.key))!);
    const without = noneGroup.filter((o) => !back.has(o));
    // With no world left in `none`, `none` is never released and needs no check.
    const trial = without.length === 0 ? none : evaluateContent(model, without, "none", "", ap, ledger);
    if (without.length > 0 && !passes(trial)) continue;
    withdrawn.splice(k, 1);
    released.push(c);
    noneGroup = without;
    none = trial;
  }
  if (noneGroup.length === outcomes.length) {
    // Nothing is released in any world: the posterior is the prior exactly,
    // whatever float noise the summation left.
    none = { ...none, maxLift: 0, maxDecrease: 0, witness: null, delta: zeroDelta(model), passesLift: true, passesBudget: true };
  }

  const selected = new Map<Accumulator, ReleaseViewName>();
  for (const c of released) for (const o of releasedGroups.get(evalKey(c.view, c.key))!) selected.set(o, c.view);
  for (const o of noneGroup) selected.set(o, "none");
  if (noneGroup.length > 0) evaluations.set(noneKey, none);
  for (const c of withdrawn) {
    // Record that this content was evaluated and passed, but was withdrawn.
    evaluations.set(evalKey(c.view, c.key), { ...c, withdrawn: true });
  }
  return { withdrawn: withdrawn.length, selected, evaluations };
}
