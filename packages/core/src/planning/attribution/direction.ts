import type { AttributionParams } from "../params";

/**
 * The lift that counts under the direction rule. "both": |shift|.
 * "increase": max(0, shift), so a posterior of 1 is infinite and a posterior
 * of 0 is 0. Predicates are all phrased as "has the constraint".
 */
export function directedLift(shift: number, direction: AttributionParams["liftDirection"]): number {
  return direction === "both" ? Math.abs(shift) : Math.max(0, shift);
}
