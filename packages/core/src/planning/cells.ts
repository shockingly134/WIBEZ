/**
 * Cells: how well one option fits one member's constraints.
 *
 *   cell_i(o) = G_i(o) · Π_k max(s_k, eps)^(w_k)
 *
 * Pure. Gates are true vetoes; soft factors are floored at eps so a single bad
 * factor drags the cell down (0.05^0.25 ≈ 0.47 at equal weights) without
 * zeroing it. Interest is deliberately absent — it enters only through Fun, so
 * it is not counted twice.
 */

import { PLANNING_PARAMS, type PlanningParams } from "./params";
import {
  SOFT_FACTORS,
  type CellInput,
  type CellResult,
  type FactorTrace,
  type PlanningConstraints,
  type SoftFactor,
} from "./types";

/**
 * Factor weights: equal, with the member's "matters most" factor doubled
 * before renormalising. Default 0.25 each; with a priority, 0.4 / 0.2 / 0.2 / 0.2.
 */
export function factorWeights(priority: SoftFactor | readonly SoftFactor[] | null): Record<SoftFactor, number> {
  const picked = priority === null ? [] : typeof priority === "string" ? [priority] : priority;
  const raw = SOFT_FACTORS.map((f) => (picked.includes(f) ? 2 : 1));
  const total = raw.reduce((a, b) => a + b, 0);
  const out = {} as Record<SoftFactor, number>;
  SOFT_FACTORS.forEach((f, i) => {
    out[f] = raw[i]! / total;
  });
  return out;
}

/**
 * Rescaled logistic decay: ~1 well inside comfort, 0.5 near T, falling off
 * past it. The numerator rescales so t = 0 gives exactly 1; the min() caps the
 * tiny overshoot that would otherwise never occur but costs nothing to rule out.
 */
export function travelFit(
  minutes: number,
  comfortMin: number,
  params: PlanningParams = PLANNING_PARAMS,
): number {
  const k = params.travelK;
  return Math.min(
    1,
    (1 + Math.exp(-comfortMin / k)) / (1 + Math.exp((minutes - comfortMin) / k)),
  );
}

/**
 * Budget fit. 1 at or below comfort C, then a quadratic fall that reaches
 * `budgetFloorAtLimit` exactly at the limit L: gentle just over comfort, steep
 * near the limit.
 *
 * Missing or degenerate inputs, decided here:
 * - no comfort and no limit: 1 — the member stated nothing about price;
 * - limit only: comfort is taken as the limit, so fit is 1 up to the limit and
 *   the gate handles anything above it;
 * - comfort only: the curve uses an implied limit of 2·C and stays at the
 *   floor beyond it. There is no gate, because the member never set one;
 * - C = L (or an implied span of 0): a step from 1 to the floor above C.
 * Above the limit the value is the floor; the budget gate is what excludes.
 */
export function budgetFit(
  priceCents: number,
  comfortCents: number | null,
  limitCents: number | null,
  params: PlanningParams = PLANNING_PARAMS,
): number {
  const floor = params.budgetFloorAtLimit;
  const comfort = comfortCents ?? limitCents;
  if (comfort === null) return 1;
  if (priceCents <= comfort) return 1;
  const limit = limitCents ?? 2 * comfort;
  const span = limit - comfort;
  if (span <= 0 || priceCents >= limit) return floor;
  const r = (priceCents - comfort) / span;
  return 1 - (1 - floor) * r * r;
}

/** Late weekday finish for a member who is not ok with it. */
export function timeFit(
  endsLateOnWeekday: boolean,
  weekdayLateOk: boolean,
  params: PlanningParams = PLANNING_PARAMS,
): number {
  return endsLateOnWeekday && !weekdayLateOk ? params.lateWeekdayPenalty : 1;
}

/** One member, one option. Inputs are assumed already validated by decidePlan. */
export function memberCell(
  constraints: PlanningConstraints,
  input: CellInput,
  params: PlanningParams = PLANNING_PARAMS,
): CellResult {
  const priceKnown = input.priceKnown !== false;
  const gates = {
    halal: !constraints.halalRequired || input.halalOk,
    availability: input.available,
    // An unverified price proves nothing about the limit, so it does not gate.
    budgetLimit:
      !priceKnown ||
      constraints.budgetLimitCents === null ||
      input.pricePerHeadCents <= constraints.budgetLimitCents,
  };
  const gate: 0 | 1 = gates.halal && gates.availability && gates.budgetLimit ? 1 : 0;

  const statedBudget = constraints.budgetComfortCents !== null || constraints.budgetLimitCents !== null;
  const lastTrain = input.endsAfterLastTrain === true && constraints.reliesOnTransit === true;
  const values: Record<SoftFactor, number> = {
    budget: priceKnown
      ? budgetFit(input.pricePerHeadCents, constraints.budgetComfortCents, constraints.budgetLimitCents, params)
      : statedBudget ? params.unknownPriceBudgetFactor : 1,
    travel:
      travelFit(input.travelMin, constraints.travelComfortMin, params) *
      (lastTrain ? params.lastTrainTravelFactor : 1),
    time:
      timeFit(input.endsLateOnWeekday, constraints.weekdayLateOk, params) *
      (input.hoursKnown === false ? params.unknownHoursFactor : 1),
    workload: input.workload,
  };
  const weights = factorWeights(
    constraints.priorityFactors && constraints.priorityFactors.length > 0 ? constraints.priorityFactors : constraints.priorityFactor,
  );

  const factors = {} as Record<SoftFactor, FactorTrace>;
  let product = 1;
  for (const f of SOFT_FACTORS) {
    const contribution = Math.max(values[f], params.eps) ** weights[f];
    factors[f] = { value: values[f], weight: weights[f], contribution };
    product *= contribution;
  }

  return { gates, gate, factors, cell: gate * product };
}
