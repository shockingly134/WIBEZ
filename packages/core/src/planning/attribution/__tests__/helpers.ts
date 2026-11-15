import {
  actualType,
  budgetTierPrior,
  decidePlan,
  distinctPricesDesc,
  viewKey,
  worldInput,
  type CandidateOption,
  type MemberInput,
  type MemberPrior,
  type MemberType,
  type PlanRoundInput,
  type ReleaseViewName,
  type RoundPriors,
  type Vote,
} from "../..";
import { flatTravel, member, option } from "../../__tests__/fixtures";

/** Same LCG as planning-properties.test.ts: reproducible from the seed when a case fails. */
export function rng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state;
  };
  return {
    int: (max: number) => next() % max,
    between: (lo: number, hi: number) => lo + (next() % (hi - lo + 1)),
    float: () => next() / 4_294_967_296,
    chance: (p: number) => next() / 4_294_967_296 < p,
    pick: <T>(xs: readonly T[]): T => xs[next() % xs.length]!,
  };
}
export type Rng = ReturnType<typeof rng>;

export function shuffled<T>(xs: readonly T[], r: Rng): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = r.int(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

const VOTES: readonly Vote[] = ["in", "maybe", "out"];

/** A small random round. Member ids start with "m", option ids with "o", so they never collide. */
export function genRound(r: Rng, maxMembers = 4, maxOptions = 3): PlanRoundInput {
  const n = r.between(2, maxMembers);
  const k = r.between(1, maxOptions);
  const members: MemberInput[] = Array.from({ length: n }, (_, i) => {
    const limit = r.chance(0.4) ? null : r.between(10, 60) * 100;
    const comfort = r.chance(0.5) ? null : r.between(5, limit === null ? 60 : limit / 100) * 100;
    return member(
      `m${i}`,
      {
        halalRequired: r.chance(0.25),
        budgetLimitCents: limit,
        budgetComfortCents: comfort,
        travelComfortMin: r.between(15, 50),
        weekdayLateOk: r.chance(0.5),
      },
      { debt: r.pick([0, 0, 0.3, 0.6, 1]), consecutiveExclusions: r.between(0, 3) },
    );
  });
  const options: CandidateOption[] = Array.from({ length: k }, (_, j) =>
    option(`o${j}`, {
      pricePerHeadCents: r.pick([0, ...Array.from({ length: 12 }, (_, x) => (x + 1) * 500)]),
      halalOk: r.chance(0.6),
      endsLateOnWeekday: r.chance(0.3),
    }),
  );
  const votes: Record<string, Record<string, Vote>> = {};
  const travelMin: Record<string, Record<string, number>> = {};
  for (const o of options) {
    votes[o.id] = {};
    travelMin[o.id] = {};
    for (const m of members) {
      if (r.chance(0.6)) votes[o.id]![m.id] = r.pick(VOTES);
      travelMin[o.id]![m.id] = r.between(0, 60);
    }
  }
  return { members, options, votes, travelMin };
}

/** Random priors that always give each member's real type positive probability. */
export function genPriors(r: Rng, input: PlanRoundInput): RoundPriors {
  const prices = distinctPricesDesc(input);
  const out: Record<string, MemberPrior> = {};
  for (const m of input.members) {
    const real = actualType(m, prices);
    let halal = r.pick([0, 0.1, 0.5, 0.9]);
    if ((real.halalRequired && halal === 0) || (!real.halalRequired && halal === 1)) halal = 0.5;
    let tiers = budgetTierPrior(r.pick([0, 0.2, 0.5, 0.9]), prices, r.pick([0.3, 0.5, 1]));
    if (!(tiers[real.tier]! > 0)) tiers = budgetTierPrior(0.3, prices);
    out[m.id] = { halalRequired: halal, budgetTiers: tiers };
  }
  return out;
}

/**
 * The symmetric "at least one member is priced out" round: options a (5000)
 * and b (1000), identical otherwise, every member votes in on both. If every
 * member can afford a, the tie goes to a; if anyone is priced out of a, b
 * wins. m0 is really priced out of a.
 */
export function atLeastOneRound(n: number): PlanRoundInput {
  const members = Array.from({ length: n }, (_, i) =>
    member(`m${i}`, i === 0 ? { budgetLimitCents: 2000 } : {}),
  );
  const options = [option("a", { pricePerHeadCents: 5000 }), option("b", { pricePerHeadCents: 1000 })];
  const votes: Record<string, Record<string, Vote>> = { a: {}, b: {} };
  for (const m of members) {
    votes.a![m.id] = "in";
    votes.b![m.id] = "in";
  }
  return { members, options, votes, travelMin: flatTravel(options, members) };
}

/** Prior: priced out of the expensive option with probability p, never of the cheap one, never halal. */
export function bindingPriors(input: PlanRoundInput, p: number): RoundPriors {
  return Object.fromEntries(input.members.map((m) => [m.id, { halalRequired: 0, budgetTiers: [1 - p, p, 0] }]));
}

export const logit = (x: number) => Math.log(x / (1 - x));

/** |logit(post) − logit(prior)|, infinite at a posterior of 0 or 1, 0 when the prior is 0 or 1. */
export function liftOf(prior: number, posterior: number): number {
  if (prior <= 0 || prior >= 1) return 0;
  if (posterior <= 0 || posterior >= 1) return Number.POSITIVE_INFINITY;
  return Math.abs(logit(posterior) - logit(prior));
}

/**
 * Directed lift: max(0, logit(post) − logit(prior)). +∞ at a posterior of 1,
 * 0 at a posterior of 0, 0 when the prior is 0 or 1.
 */
export function increaseLiftOf(prior: number, posterior: number): number {
  if (prior <= 0 || prior >= 1) return 0;
  if (posterior >= 1) return Number.POSITIVE_INFINITY;
  if (posterior <= 0) return 0;
  return Math.max(0, logit(posterior) - logit(prior));
}

/**
 * Independent oracle for max lift of a view: enumerate raw protected types
 * (no class merging, no memo) for every member but the attacker, decide each
 * world with decidePlan on worldInput, and compute posteriors directly.
 * `direction` picks the lift definition ("both" = liftOf, "increase" = increaseLiftOf).
 */
export function bruteForceMaxLift(
  input: PlanRoundInput,
  priors: RoundPriors,
  view: ReleaseViewName,
  direction: "both" | "increase" = "both",
): number {
  const liftFn = direction === "both" ? liftOf : increaseLiftOf;
  if (view === "none") return 0;
  const prices = distinctPricesDesc(input);
  const real = decidePlan(input);
  const target = viewKey(view, real);
  const ids = input.members.map((m) => m.id);
  const typesOf = (id: string): { type: MemberType; p: number }[] => {
    const pr = priors[id]!;
    const sum = pr.budgetTiers.reduce((a, b) => a + b, 0);
    const out: { type: MemberType; p: number }[] = [];
    pr.budgetTiers.forEach((pt, tier) => {
      for (const h of [false, true]) {
        const p = (h ? pr.halalRequired : 1 - pr.halalRequired) * (pt / sum);
        if (p > 0) out.push({ type: { halalRequired: h, tier }, p });
      }
    });
    return out;
  };
  const predicates: ((t: MemberType) => boolean)[] = [
    (t) => t.halalRequired,
    ...prices.map((_, s) => (t: MemberType) => t.tier >= s + 1),
  ];
  let worst = 0;
  for (const attacker of ids) {
    const others = ids.filter((id) => id !== attacker);
    const choices = others.map(typesOf);
    // Joint mass consistent with the view, and per (target, predicate) mass where it holds.
    let total = 0;
    const holds = others.map(() => predicates.map(() => 0));
    const idx = others.map(() => 0);
    for (;;) {
      const assignment: Record<string, MemberType> = {};
      let w = 1;
      others.forEach((id, i) => {
        assignment[id] = choices[i]![idx[i]!]!.type;
        w *= choices[i]![idx[i]!]!.p;
      });
      if (viewKey(view, decidePlan(worldInput(input, assignment))) === target) {
        total += w;
        others.forEach((id, i) => predicates.forEach((pred, pi) => {
          if (pred(assignment[id]!)) holds[i]![pi]! += w;
        }));
      }
      let pos = others.length - 1;
      while (pos >= 0) {
        idx[pos]! += 1;
        if (idx[pos]! < choices[pos]!.length) break;
        idx[pos] = 0;
        pos -= 1;
      }
      if (pos < 0) break;
    }
    others.forEach((id, i) => predicates.forEach((pred, pi) => {
      const prior = typesOf(id).reduce((a, t) => a + (pred(t.type) ? t.p : 0), 0);
      worst = Math.max(worst, liftFn(prior, holds[i]![pi]! / total));
    }));
  }
  return worst;
}
