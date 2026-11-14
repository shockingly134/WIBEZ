/**
 * Option-level scores: Fun, Fit and W.
 *
 * Pure. Callers pass entries in a canonical (id-sorted) order so float sums
 * come out bit-identical however the input was ordered.
 */

import { PLANNING_PARAMS, type PlanningParams } from "./params";
import type { Vote } from "./types";

/**
 * Fun(o) = (Σ voteScore + c·μ) / (voters + c), shrunk toward the prior.
 *
 * `votes` must already be restricted to members in A(o): a member gated out of
 * an option cannot make it more fun for the people who go. Only explicit votes
 * count — silence is missing data, handled by the prior, never a vote. One
 * person, one vote; debt never weights taste.
 */
export function funScore(
  votes: readonly Vote[],
  params: PlanningParams = PLANNING_PARAMS,
): number {
  let sum = 0;
  for (const v of votes) sum += params.voteScore[v];
  const c = params.funPriorWeight;
  return (sum + c * params.funPriorMean) / (votes.length + c);
}

export interface FitEntry {
  debt: number;
  cell: number;
  attendable: boolean;
}

/**
 * Fit(o) = Σ_i w_i·e_i / Σ_i w_i over ALL members, w_i = 1 + debt_i,
 * e_i = cell_i(o) when i ∈ A(o) else 0.
 *
 * Summing over everyone is the fix for the brainstorm's compromise cost, which
 * looked only at the majority's attendees: here an excluded member costs the
 * option in proportion to their debt weight. Cells below theta count as 0, not
 * as their partial value, because a member who cannot realistically attend
 * gets nothing from the option.
 */
export function fitScore(entries: readonly FitEntry[]): number {
  let num = 0;
  let den = 0;
  for (const e of entries) {
    const w = 1 + e.debt;
    num += w * (e.attendable ? e.cell : 0);
    den += w;
  }
  return den === 0 ? 0 : num / den;
}

/** W(o) = Fun^alpha · Fit^(1−alpha). */
export function optionScore(
  fun: number,
  fit: number,
  params: PlanningParams = PLANNING_PARAMS,
): number {
  return fun ** params.alpha * fit ** (1 - params.alpha);
}
