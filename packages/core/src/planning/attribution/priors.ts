/**
 * Priors over members' protected types.
 *
 * Every prior here is designer-set and uncalibrated: no WIBEZ data says how
 * often a member of a friend group has a binding ceiling or requires halal.
 * The gate is only as good as these numbers. If the real prior an attacker
 * holds is sharper than the one supplied (for example a member said "I'm
 * broke this month" in chat), the caller must supply that sharper prior.
 */

import { ATTRIBUTION_PARAMS, type AttributionParams } from "../params";
import type { PlanRoundInput } from "../types";
import { AttributionInputError } from "./errors";
import { distinctPricesDesc, tierCount, tierFeasible } from "./tiers";
import type { MemberPrior, RoundPriors } from "./types";

/**
 * A tier distribution from one number: P(the ceiling binds on at least the
 * most expensive option) = `pBinding`, spread over the binding tiers
 * 1..D with geometric shape `decay` (each deeper tier gets `decay` times the
 * previous one's mass). Tier 0 gets 1 − pBinding. An infeasible last tier
 * (cheapest option free) gets 0 and the rest is renormalised.
 */
export function budgetTierPrior(
  pBinding: number,
  prices: readonly number[],
  decay: number = ATTRIBUTION_PARAMS.tierDecay,
): number[] {
  if (!(pBinding >= 0 && pBinding <= 1)) {
    throw new AttributionInputError("invalid_prior", "pBinding must be in [0, 1]");
  }
  if (!(decay > 0 && Number.isFinite(decay))) {
    throw new AttributionInputError("invalid_prior", "decay must be a positive finite number");
  }
  const tiers = new Array<number>(tierCount(prices)).fill(0);
  const shape: number[] = [];
  for (let t = 1; t < tiers.length; t += 1) {
    shape.push(tierFeasible(t, prices) ? decay ** (t - 1) : 0);
  }
  const total = shape.reduce((a, b) => a + b, 0);
  if (total === 0) {
    tiers[0] = 1;
    return tiers;
  }
  tiers[0] = 1 - pBinding;
  shape.forEach((w, i) => {
    tiers[i + 1] = (pBinding * w) / total;
  });
  return tiers;
}

/**
 * The neutral default prior: the same designer-set prior for every member,
 * so nobody is singled out before anything is known about them.
 */
export function defaultRoundPriors(
  input: PlanRoundInput,
  overrides: { halal?: number; binding?: number; decay?: number } = {},
  params: AttributionParams = ATTRIBUTION_PARAMS,
): RoundPriors {
  const prices = distinctPricesDesc(input);
  const halal = overrides.halal ?? params.defaultHalalPrior;
  const tiers = budgetTierPrior(overrides.binding ?? params.defaultBindingPrior, prices, overrides.decay ?? params.tierDecay);
  const out: Record<string, MemberPrior> = {};
  for (const m of input.members) out[m.id] = { halalRequired: halal, budgetTiers: [...tiers] };
  return out;
}

/**
 * A prior under which nobody has any hard-gate constraint. Only valid when
 * that is actually true (the gate rejects a prior that gives a member's real
 * type probability 0). Every lift under it is 0.
 */
export function noConstraintPriors(input: PlanRoundInput): RoundPriors {
  const prices = distinctPricesDesc(input);
  const tiers = new Array<number>(tierCount(prices)).fill(0);
  tiers[0] = 1;
  const out: Record<string, MemberPrior> = {};
  for (const m of input.members) out[m.id] = { halalRequired: 0, budgetTiers: [...tiers] };
  return out;
}
