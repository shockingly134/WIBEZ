/**
 * Seeded round generators for calibrating the attribution gate —
 * docs/PLANNING-ENGINE.md, "Calibration".
 *
 * Pure: every random draw comes from the PRNG passed in. Nothing here is
 * fitted to WIBEZ data; both distributions are stated assumptions.
 */

import type { CandidateOption, MemberInput, PlanRoundInput } from "../types";
import type { Vote } from "../../schemas/activity-request";

/** A 32-bit linear congruential generator, the same one the property tests use. */
export function seededRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state;
  };
  return {
    int: (max: number) => next() % max,
    between: (lo: number, hi: number) => lo + (next() % (hi - lo + 1)),
    chance: (p: number) => next() / 4_294_967_296 < p,
    pick: <T>(xs: readonly T[]): T => xs[next() % xs.length]!,
  };
}
export type SeededRng = ReturnType<typeof seededRng>;

export interface GeneratorSpec {
  readonly name: string;
  /** P(member requires halal). */
  readonly halal: number;
  /** P(member has a hard budget ceiling). */
  readonly ceiling: number;
  /** Ceiling range in whole dollars, uniform. */
  readonly ceilingDollars: readonly [number, number];
  /** P(member also sets a budget comfort, at or below the ceiling). */
  readonly comfort: number;
  /** Option prices in whole dollars, uniform over the list. */
  readonly priceDollars: readonly number[];
  /** P(option is halal-ok). */
  readonly halalOk: number;
  /** P(option ends late on a weekday). */
  readonly endsLate: number;
  /** P(a member votes on an option); votes are uniform over in / maybe / out. */
  readonly voteRate: number;
}

/**
 * The property tests' distribution (genRound in attribution/__tests__), with
 * n and m fixed. Harsh: 95% of rounds have someone gated out of something.
 */
export const HARSH: GeneratorSpec = Object.freeze({
  name: "harsh",
  halal: 0.25,
  ceiling: 0.6,
  ceilingDollars: [10, 60] as const,
  comfort: 0.5,
  priceDollars: Object.freeze([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]),
  halalOk: 0.6,
  endsLate: 0.3,
  voteRate: 0.6,
});

/**
 * An assumed, milder friend group: few members require halal, most venues
 * are halal-ok, a minority have a ceiling and it sits mostly above typical
 * prices. Not data; a second point so the tables are not driven by one
 * harsh distribution.
 */
export const MILD: GeneratorSpec = Object.freeze({
  name: "mild",
  halal: 0.1,
  ceiling: 0.3,
  ceilingDollars: [20, 80] as const,
  comfort: 0.5,
  priceDollars: Object.freeze([10, 15, 20, 25, 30, 35, 40, 50]),
  halalOk: 0.8,
  endsLate: 0.2,
  voteRate: 0.6,
});

const VOTES: readonly Vote[] = ["in", "maybe", "out"];

/** One round with exactly n members and m options. Member ids "m0".., option ids "o0"... */
export function generateRound(spec: GeneratorSpec, r: SeededRng, n: number, m: number): PlanRoundInput {
  const [lo, hi] = spec.ceilingDollars;
  const members: MemberInput[] = Array.from({ length: n }, (_, i) => {
    const limit = r.chance(spec.ceiling) ? r.between(lo, hi) * 100 : null;
    const comfort = r.chance(spec.comfort) ? r.between(5, limit === null ? hi : limit / 100) * 100 : null;
    return {
      id: `m${i}`,
      constraints: {
        halalRequired: r.chance(spec.halal),
        budgetLimitCents: limit,
        budgetComfortCents: comfort,
        travelComfortMin: r.between(15, 50),
        weekdayLateOk: r.chance(0.5),
        priorityFactor: null,
      },
      debt: r.pick([0, 0, 0.3, 0.6, 1]),
      consecutiveExclusions: r.between(0, 3),
    };
  });
  const options: CandidateOption[] = Array.from({ length: m }, (_, j) => ({
    id: `o${j}`,
    pricePerHeadCents: r.pick(spec.priceDollars) * 100,
    halalOk: r.chance(spec.halalOk),
    endsLateOnWeekday: r.chance(spec.endsLate),
  }));
  const votes: Record<string, Record<string, Vote>> = {};
  const travelMin: Record<string, Record<string, number>> = {};
  for (const o of options) {
    votes[o.id] = {};
    travelMin[o.id] = {};
    for (const mm of members) {
      if (r.chance(spec.voteRate)) votes[o.id]![mm.id] = r.pick(VOTES);
      travelMin[o.id]![mm.id] = r.between(0, 60);
    }
  }
  return { members, options, votes, travelMin };
}
