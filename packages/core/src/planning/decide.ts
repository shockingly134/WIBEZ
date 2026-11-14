/**
 * The phase 1 decision: include, majority, or no viable option.
 *
 * Pure and deterministic. No clock, no randomness, no I/O. Members and options
 * are sorted by id before any arithmetic, so the result — including every
 * float in the trace — is independent of input order.
 */

import { fitScore, funScore, optionScore, type FitEntry } from "./aggregate";
import { memberCell } from "./cells";
import { compromiseThresholds, PLANNING_PARAMS, type PlanningParams } from "./params";
import type {
  CandidateOption,
  CellTrace,
  CompromiseBand,
  DecisionReason,
  DrySpellTrace,
  MemberId,
  MemberInput,
  OptionId,
  OptionTrace,
  PlanDecision,
  PlanMode,
  PlanRoundInput,
  Vote,
} from "./types";
import { own, validatePlanRound } from "./validate";

/** Plain code-unit comparison: locale-independent, so ordering never varies by machine. */
const byId = <T extends { id: string }>(a: T, b: T): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Highest score; ties go to the smallest id because `options` is id-sorted and only a strict improvement replaces. */
function best(options: readonly OptionTrace[]): OptionTrace | null {
  let top: OptionTrace | null = null;
  for (const o of options) {
    if (top === null || o.score > top.score) top = o;
  }
  return top;
}

function scoreOption(
  option: CandidateOption,
  members: readonly MemberInput[],
  input: PlanRoundInput,
  params: PlanningParams,
  cells: CellTrace[],
): OptionTrace {
  const attendable: MemberId[] = [];
  const votes: Vote[] = [];
  const fitEntries: FitEntry[] = [];

  for (const m of members) {
    const result = memberCell(
      m.constraints,
      {
        pricePerHeadCents: option.pricePerHeadCents,
        halalOk: option.halalOk,
        endsLateOnWeekday: option.endsLateOnWeekday,
        travelMin: own(own(input.travelMin, option.id), m.id)!,
        available: own(own(input.available, option.id), m.id) ?? true,
        workload: own(own(input.workload, option.id), m.id) ?? 1,
      },
      params,
    );
    const isAttendable = result.cell >= params.theta;
    cells.push({ memberId: m.id, optionId: option.id, ...result, attendable: isAttendable });
    fitEntries.push({ debt: m.debt, cell: result.cell, attendable: isAttendable });

    if (isAttendable) {
      attendable.push(m.id);
      const vote = own(own(input.votes, option.id), m.id);
      if (vote !== undefined) votes.push(vote);
    }
  }

  const fun = funScore(votes, params);
  const fit = fitScore(fitEntries);
  return {
    optionId: option.id,
    attendable,
    funVoters: votes.length,
    fun,
    fit,
    score: optionScore(fun, fit, params),
    inclusive: attendable.length === members.length,
    majorityViable: attendable.length > members.length / 2,
  };
}

/**
 * Dry-spell guard — the brainstorm's "restrict the next plan" rule, made exact.
 *
 * Protected: members with consecutiveExclusions >= drySpellExclusions who are
 * outside A(chosen). If any exist, take the best majority-viable option that
 * every protected member can attend. Switch to it only if its own compromise
 * cost against o_maj, (W(o_maj) − W(candidate)) / W(o_maj), is below `upper`:
 * protecting someone is worth a real cost, but not an unbounded one. If no
 * single option covers every protected member, the guard does nothing — it
 * does not pick among them. It runs only when the decision would otherwise be
 * majority, so it is a no-op whenever the protected member is already in.
 */
function drySpellGuard(
  members: readonly MemberInput[],
  options: readonly OptionTrace[],
  chosen: OptionTrace,
  majority: OptionTrace,
  upper: number,
  params: PlanningParams,
): DrySpellTrace {
  const inChosen = new Set(chosen.attendable);
  const protectedMembers = members
    .filter((m) => m.consecutiveExclusions >= params.drySpellExclusions && !inChosen.has(m.id))
    .map((m) => m.id);
  if (protectedMembers.length === 0) {
    return { protectedMembers, candidate: null, candidateCompromiseCost: null, applied: false };
  }
  const covering = options.filter(
    (o) => o.majorityViable && protectedMembers.every((id) => o.attendable.includes(id)),
  );
  const candidate = best(covering);
  if (candidate === null) {
    return { protectedMembers, candidate: null, candidateCompromiseCost: null, applied: false };
  }
  const cost = Math.max(0, (majority.score - candidate.score) / majority.score);
  return {
    protectedMembers,
    candidate: candidate.optionId,
    candidateCompromiseCost: cost,
    applied: cost < upper,
  };
}

export function decidePlan(
  input: PlanRoundInput,
  params: PlanningParams = PLANNING_PARAMS,
): PlanDecision {
  validatePlanRound(input);

  const members = [...input.members].sort(byId);
  const options = [...input.options].sort(byId);
  const n = members.length;
  const thresholds = compromiseThresholds(n, params);

  const cells: CellTrace[] = [];
  const traces = options.map((o) => scoreOption(o, members, input, params, cells));
  const byOption = new Map(traces.map((t) => [t.optionId, t] as const));

  const inclusive = best(traces.filter((t) => t.inclusive));
  const majority = best(traces.filter((t) => t.majorityViable));

  let mode: PlanMode;
  let chosen: OptionTrace | null;
  let reason: DecisionReason;
  let compromiseCost: number | null = null;
  let band: CompromiseBand | null = null;
  let middleBandTriggeredBy: MemberId[] = [];

  if (majority === null) {
    mode = "insufficient_options";
    chosen = null;
    reason = "no_majority_option";
  } else if (inclusive === null) {
    mode = "majority";
    chosen = majority;
    reason = "no_inclusive_option";
  } else {
    // W(o_maj) > 0: a majority-viable option has attendees with cell >= theta > 0,
    // so Fit > 0, and Fun > 0 from the prior. inclusive ⊆ majority-viable, so CC >= 0.
    compromiseCost = Math.max(0, (majority.score - inclusive.score) / majority.score);
    const inMajority = new Set(majority.attendable);
    middleBandTriggeredBy = members
      .filter(
        (m) =>
          !inMajority.has(m.id) &&
          (m.debt >= params.middleBandDebtTrigger ||
            m.consecutiveExclusions >= params.middleBandExclusionTrigger),
      )
      .map((m) => m.id);

    if (compromiseCost < thresholds.lower) {
      band = "below_lower";
      reason = "compromise_below_lower";
    } else if (compromiseCost <= thresholds.upper) {
      band = "middle";
      reason = middleBandTriggeredBy.length > 0 ? "middle_band_debt_include" : "middle_band_majority";
    } else {
      band = "above_upper";
      reason = "compromise_above_upper";
    }
    const include = reason === "compromise_below_lower" || reason === "middle_band_debt_include";
    mode = include ? "include" : "majority";
    chosen = include ? inclusive : majority;
  }

  let drySpell: DrySpellTrace = {
    protectedMembers: [],
    candidate: null,
    candidateCompromiseCost: null,
    applied: false,
  };
  if (mode === "majority" && chosen !== null && majority !== null) {
    drySpell = drySpellGuard(members, traces, chosen, majority, thresholds.upper, params);
    if (drySpell.applied) {
      chosen = byOption.get(drySpell.candidate!)!;
      mode = chosen.inclusive ? "include" : "majority";
    }
  }

  const shortlist: OptionId[] = [];
  if (chosen !== null) {
    shortlist.push(chosen.optionId);
    const rest = traces
      .filter((t) => t.majorityViable && t !== chosen)
      .sort((a, b) => b.score - a.score || (a.optionId < b.optionId ? -1 : 1));
    for (const t of rest.slice(0, 2)) shortlist.push(t.optionId);
  }

  return {
    mode,
    chosen: chosen?.optionId ?? null,
    shortlist,
    compromiseCost,
    trace: {
      paramsVersion: params.version,
      memberCount: n,
      thresholds,
      cells,
      options: traces,
      inclusiveBest: inclusive?.optionId ?? null,
      majorityBest: majority?.optionId ?? null,
      compromiseCost,
      band,
      middleBandTriggeredBy,
      reason,
      drySpell,
    },
  };
}
