/**
 * Budget tiers and the world model: how a hypothetical protected type for a
 * member becomes a concrete PlanRoundInput.
 *
 * A world changes only each member's halal requirement and budget ceiling.
 * Everything else (comfort, travel, votes, debt, streaks, availability,
 * workload) stays as it actually is, which is the conservative assumption
 * that the attacker knows all of it.
 */

import type { MemberId, MemberInput, PlanningConstraints, PlanRoundInput } from "../types";
import type { MemberType } from "./types";

/** Distinct option prices, most expensive first. */
export function distinctPricesDesc(input: Pick<PlanRoundInput, "options">): number[] {
  return [...new Set(input.options.map((o) => o.pricePerHeadCents))].sort((a, b) => b - a);
}

/** Number of tiers, 0..D, including a possibly impossible last tier. */
export function tierCount(prices: readonly number[]): number {
  return prices.length + 1;
}

/** Tier D (priced out of everything) is impossible when the cheapest option is free. */
export function tierFeasible(tier: number, prices: readonly number[]): boolean {
  if (tier < 0 || tier > prices.length || !Number.isInteger(tier)) return false;
  return tier < prices.length || prices[prices.length - 1]! > 0;
}

/** The tier of a concrete ceiling: how many distinct prices exceed it. */
export function tierOfLimit(limitCents: number | null, prices: readonly number[]): number {
  if (limitCents === null) return 0;
  let t = 0;
  for (const p of prices) if (p > limitCents) t += 1;
  return t;
}

export function actualType(m: MemberInput, prices: readonly number[]): MemberType {
  return {
    halalRequired: m.constraints.halalRequired,
    tier: tierOfLimit(m.constraints.budgetLimitCents, prices),
  };
}

/**
 * A representative ceiling for `tier`. Within a tier the exact ceiling only
 * moves the soft budget factor, so one value per tier stands for all of them:
 * the member's real ceiling when `tier` is their real tier (so the real world
 * is reproduced exactly), otherwise the real ceiling clamped into the tier's
 * interval of valid ceilings.
 *
 *   tier 0:      [q_1, ∞) or no limit
 *   tier t ≥ 1:  [q_{t+1}, q_t − 1], with q_{D+1} = 0
 */
export function representativeLimit(
  realLimit: number | null,
  tier: number,
  prices: readonly number[],
): number | null {
  if (tierOfLimit(realLimit, prices) === tier) return realLimit;
  const real = realLimit ?? Number.POSITIVE_INFINITY;
  if (tier === 0) return Math.max(real, prices[0]!);
  const hi = prices[tier - 1]! - 1;
  const lo = tier < prices.length ? prices[tier]! : 0;
  return Math.min(Math.max(real, lo), hi);
}

/**
 * The member's constraints with a hypothetical type. Comfort is lowered to
 * the ceiling if it would sit above it (the solver rejects comfort > limit).
 */
export function constraintsForType(
  real: PlanningConstraints,
  type: MemberType,
  prices: readonly number[],
): PlanningConstraints {
  const limit = representativeLimit(real.budgetLimitCents, type.tier, prices);
  const comfort =
    real.budgetComfortCents !== null && limit !== null && real.budgetComfortCents > limit
      ? limit
      : real.budgetComfortCents;
  return {
    ...real,
    halalRequired: type.halalRequired,
    budgetLimitCents: limit,
    budgetComfortCents: comfort,
  };
}

/**
 * The hypothetical round in which the named members have the given types and
 * everything else is as it actually is. This is the definition of a world;
 * the gate's fast path is tested against decidePlan on it.
 */
export function worldInput(
  input: PlanRoundInput,
  assignment: Readonly<Record<MemberId, MemberType>>,
): PlanRoundInput {
  const prices = distinctPricesDesc(input);
  return {
    ...input,
    members: input.members.map((m) =>
      Object.hasOwn(assignment, m.id)
        ? { ...m, constraints: constraintsForType(m.constraints, assignment[m.id]!, prices) }
        : m,
    ),
  };
}
