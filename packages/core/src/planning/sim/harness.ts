/**
 * Calibration harness for the attribution gate — docs/PLANNING-ENGINE.md,
 * "Calibration". Pure: seeded generator in, counts out. No clock; timings
 * are measured by the caller.
 */

import { anchorOptions } from "../anchor";
import { chooseRelease } from "../attribution/gate";
import { defaultRoundPriors } from "../attribution/priors";
import { EMPTY_LEDGER } from "../attribution/ledger";
import { RELEASE_VIEWS, type GateMethod, type ReleaseViewName } from "../attribution/types";
import { decidePlan } from "../decide";
import { ATTRIBUTION_PARAMS, type AttributionParams } from "../params";
import type { PlanRoundInput } from "../types";
import { generateRound, seededRng, type GeneratorSpec } from "./generators";

export type ViewCounts = Record<ReleaseViewName, number>;

const zeroCounts = (): ViewCounts => Object.fromEntries(RELEASE_VIEWS.map((v) => [v, 0])) as ViewCounts;

export interface SplitCounts {
  rounds: number;
  views: ViewCounts;
}

export interface CellResult {
  config: string;
  /** Rounds where some member is hard-gated out of some option. */
  binding: SplitCounts;
  nonBinding: SplitCounts;
  /** Split by whether the option set has an anchor (public; see anchor.ts). */
  anchor: SplitCounts;
  noAnchor: SplitCounts;
  /** Rounds the gate could not enumerate exactly (released `none`, method over_limit). */
  overLimit: number;
}

export interface RoundStats {
  rounds: number;
  binding: number;
  withAnchor: number;
  insufficientOptions: number;
  insufficientWithAnchor: number;
  /** Rounds with an anchor where the solver chose an anchor option. */
  anchorChosen: number;
}

export interface GateConfig {
  name: string;
  params: AttributionParams;
}

/** Is any member hard-gated out of any option (halal or budget ceiling)? */
export function isBinding(input: PlanRoundInput): boolean {
  return input.members.some((m) =>
    input.options.some(
      (o) =>
        (m.constraints.halalRequired && !o.halalOk) ||
        (m.constraints.budgetLimitCents !== null && o.pricePerHeadCents > m.constraints.budgetLimitCents),
    ),
  );
}

/** The round with its last option replaced by a halal-ok option at `priceCents` (same id). */
export function withAnchor(input: PlanRoundInput, priceCents: number): PlanRoundInput {
  const last = input.options[input.options.length - 1]!;
  return {
    ...input,
    options: input.options.map((o) => (o === last ? { ...o, halalOk: true, pricePerHeadCents: priceCents } : o)),
  };
}

export interface CellSpec {
  spec: GeneratorSpec;
  n: number;
  m: number;
  rounds: number;
  seed: number;
  configs: readonly GateConfig[];
  /** Public price floor for anchor detection, in cents. */
  anchorFloorCents: number;
  /** When set, every round gets an anchor option at this price (replacing its last option). */
  injectAnchorCents?: number | null;
}

/** Release counts per config for one (generator, n, m) cell, with the default neutral priors. */
export function measureCell(cell: CellSpec): { stats: RoundStats; results: CellResult[] } {
  const results: CellResult[] = cell.configs.map((c) => ({
    config: c.name,
    binding: { rounds: 0, views: zeroCounts() },
    nonBinding: { rounds: 0, views: zeroCounts() },
    anchor: { rounds: 0, views: zeroCounts() },
    noAnchor: { rounds: 0, views: zeroCounts() },
    overLimit: 0,
  }));
  const stats: RoundStats = {
    rounds: 0,
    binding: 0,
    withAnchor: 0,
    insufficientOptions: 0,
    insufficientWithAnchor: 0,
    anchorChosen: 0,
  };
  for (let i = 0; i < cell.rounds; i += 1) {
    const r = seededRng(cell.seed * 1_000_003 + i);
    let input = generateRound(cell.spec, r, cell.n, cell.m);
    if (cell.injectAnchorCents != null) input = withAnchor(input, cell.injectAnchorCents);
    const decision = decidePlan(input);
    const priors = defaultRoundPriors(input);
    const binding = isBinding(input);
    const anchors = anchorOptions(input.options, cell.anchorFloorCents);
    const hasAnchor = anchors.length > 0;
    stats.rounds += 1;
    if (binding) stats.binding += 1;
    if (hasAnchor) stats.withAnchor += 1;
    if (decision.mode === "insufficient_options") {
      stats.insufficientOptions += 1;
      if (hasAnchor) stats.insufficientWithAnchor += 1;
    }
    if (hasAnchor && decision.chosen !== null && anchors.includes(decision.chosen)) stats.anchorChosen += 1;
    cell.configs.forEach((c, k) => {
      const g = chooseRelease(input, decision, priors, EMPTY_LEDGER, { attribution: c.params });
      const res = results[k]!;
      const method: GateMethod = g.release.method;
      if (method === "over_limit") {
        res.overLimit += 1;
        return;
      }
      for (const split of [binding ? res.binding : res.nonBinding, hasAnchor ? res.anchor : res.noAnchor]) {
        split.rounds += 1;
        split.views[g.release.view] += 1;
      }
    });
  }
  return { stats, results };
}

/** The calibration grid: viewSelection × liftDirection × liftMax. */
export function gridConfigs(
  liftMaxes: readonly number[] = [Math.LN2, Math.log(3), Math.log(4)],
  base: AttributionParams = ATTRIBUTION_PARAMS,
): GateConfig[] {
  const out: GateConfig[] = [];
  for (const viewSelection of ["actual", "public"] as const) {
    for (const liftDirection of ["both", "increase"] as const) {
      for (const liftMax of liftMaxes) {
        out.push({
          name: `${viewSelection}/${liftDirection}/ln${Math.round(Math.exp(liftMax))}`,
          params: { ...base, viewSelection, liftDirection, liftMax },
        });
      }
    }
  }
  return out;
}
