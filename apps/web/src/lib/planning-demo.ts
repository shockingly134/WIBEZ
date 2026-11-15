/**
 * Thin adapter over the @wibez/core planning engine for the marketing demo.
 *
 * The engine's decision carries a private `trace` (every member's gates and
 * factor values). That must never reach the UI, so this adapter returns only
 * mode, chosen, shortlist and compromiseCost.
 */

import { decidePlan as runEngine } from "@wibez/core/planning";
import type { PlanMode, PlanRoundInput } from "@wibez/core/planning";

export type {
  CandidateOption,
  MemberId,
  MemberInput,
  OptionId,
  PlanMode,
  PlanRoundInput,
  PlanningConstraints,
  SoftFactor,
  Vote,
} from "@wibez/core/planning";

export interface PlanDecision {
  mode: PlanMode;
  chosen: string | null;
  shortlist: string[];
  compromiseCost: number | null;
}

export function decidePlan(input: PlanRoundInput): PlanDecision {
  const d = runEngine(input);
  return {
    mode: d.mode,
    chosen: d.chosen,
    shortlist: [...d.shortlist],
    compromiseCost: d.compromiseCost,
  };
}
