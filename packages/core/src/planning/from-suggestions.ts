/**
 * Turns verified plan suggestions, members' private limits and reactions into
 * a planning round, then ranks it with PLANNING_PARAMS_V2.
 *
 * Pure: no I/O, no clock. Every fact comes from the truth-gated suggestion
 * (price, source text) or the member's own sealed limits; nothing here is
 * guessed by a model. Money is integer cents (CLAUDE.md rule 2).
 */

import { decidePlan } from "./decide";
import { PLANNING_PARAMS_V2, type PlanningParams } from "./params";
import type { CandidateOption, MemberInput, PlanDecision, PlanRoundInput, SoftFactor, Vote } from "./types";
import { SOFT_FACTORS } from "./types";

// ── money ────────────────────────────────────────────────────────────────────

/** Singapore "++": 10% service charge, then 9% GST on the price plus service charge. */
export const SERVICE_CHARGE_PERCENT = 10;
export const GST_PERCENT = 9;

/**
 * Per-head total after "++", rounded once to the cent, half up.
 * $40.00++ = 4000 × 1.10 × 1.09 = 4796 cents.
 */
export function allInCents(listedCents: number, plusPlus: boolean): number {
  if (!Number.isInteger(listedCents) || listedCents < 0) throw new RangeError("listedCents must be a non-negative integer");
  if (!plusPlus) return listedCents;
  // Integer arithmetic: listed × 110 × 109 / 10,000, rounded half up.
  const scaled = listedCents * (100 + SERVICE_CHARGE_PERCENT) * (100 + GST_PERCENT);
  return Math.floor((scaled + 5_000) / 10_000);
}

/** True when the text prices something with "++" (e.g. "$38++", "38.90 ++"). */
export function mentionsPlusPlus(text: string): boolean {
  return /\d\s*\+\+/.test(text);
}

/** True only when the text states halal positively ("halal-certified"), never for "non-halal" or "not halal". */
export function mentionsHalal(text: string): boolean {
  const t = text.toLowerCase();
  let found = false;
  for (const m of t.matchAll(/halal/g)) {
    const before = t.slice(Math.max(0, m.index - 6), m.index);
    if (/(non[-\s]?|not\s|no\s)$/.test(before)) return false;
    found = true;
  }
  return found;
}

// ── time ─────────────────────────────────────────────────────────────────────

const SGT_OFFSET_MS = 8 * 3_600_000; // Asia/Singapore, no daylight saving
/** The last MRT trains leave around 23:30. */
export const LAST_TRAIN_MINUTE = 23 * 60 + 30;
/** A finish at or after 22:00 counts as late. */
export const LATE_FINISH_MINUTE = 22 * 60;

/**
 * When a plan window ends: late on a weekday (the next morning is Mon to Fri),
 * and after the last train. A finish before 05:00 belongs to the night before.
 */
export function windowTiming(endIso: string): { endsLateOnWeekday: boolean; endsAfterLastTrain: boolean } {
  const end = Date.parse(endIso);
  if (Number.isNaN(end)) throw new RangeError(`not a timestamp: ${endIso}`);
  const local = new Date(end + SGT_OFFSET_MS);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const pastMidnight = minute < 5 * 60;
  // Day of the night: Sunday 0 … Saturday 6.
  const nightDay = pastMidnight ? (local.getUTCDay() + 6) % 7 : local.getUTCDay();
  const nextMorningIsWorkday = nightDay >= 0 && nightDay <= 4; // Sun–Thu nights
  const late = pastMidnight || minute >= LATE_FINISH_MINUTE;
  return {
    endsLateOnWeekday: late && nextMorningIsWorkday,
    endsAfterLastTrain: pastMidnight || minute >= LAST_TRAIN_MINUTE,
  };
}

// ── votes ────────────────────────────────────────────────────────────────────

export type SuggestionReactionRow = { suggestion_id: string; user_id: string; reaction: "up" | "down" };

/** Up counts as in, down as out. No reaction is silence, which the engine's prior handles. */
export function reactionsToVotes(rows: readonly SuggestionReactionRow[]): Record<string, Record<string, Vote>> {
  const votes: Record<string, Record<string, Vote>> = {};
  for (const r of rows) (votes[r.suggestion_id] ??= {})[r.user_id] = r.reaction === "up" ? "in" : "out";
  return votes;
}

// ── the round ────────────────────────────────────────────────────────────────

/** A verified option as the suggestions table stores it, plus the source text the gate checked. */
export type RankableSuggestion = {
  id: string;
  price_min_cents: number | null;
  price_max_cents: number | null;
  /** The source result's text (title and content); only scanned for "++" and halal. */
  source_text: string;
  /** From the gate: "hours_listed" when opening hours were quoted from the source. */
  availability: string;
};

/** A member's sealed limits, as member_planning_constraints stores them. null = the member set none. */
export type MemberLimitsRow = {
  user_id: string;
  halal_required: boolean;
  budget_limit_cents: number | null;
  budget_comfort_cents: number | null;
  has_car: boolean;
  travel_comfort_min: number;
  weekday_late_ok: boolean;
  priority_factor: string | null;
  /** From the account profile: several "matters most" picks. Wins over priority_factor when non-empty. */
  priority_factors?: readonly string[] | null;
  /** From the account profile's travel modes; absent = !has_car. */
  relies_on_transit?: boolean | null;
} | null;

export const DEFAULT_TRAVEL_COMFORT_MIN = 30;

export function memberInput(userId: string, row: MemberLimitsRow): MemberInput {
  const isFactor = (f: string | null | undefined): f is SoftFactor => !!f && (SOFT_FACTORS as readonly string[]).includes(f);
  const priority = isFactor(row?.priority_factor) ? row!.priority_factor as SoftFactor : null;
  const priorities = (row?.priority_factors ?? []).filter(isFactor);
  return {
    id: userId,
    // The fairness ledger does not exist yet, so debt and streaks are 0.
    debt: 0,
    consecutiveExclusions: 0,
    constraints: {
      halalRequired: row?.halal_required ?? false,
      budgetLimitCents: row?.budget_limit_cents ?? null,
      budgetComfortCents: row?.budget_comfort_cents ?? null,
      travelComfortMin: row?.travel_comfort_min ?? DEFAULT_TRAVEL_COMFORT_MIN,
      weekdayLateOk: row?.weekday_late_ok ?? true,
      priorityFactor: priority,
      ...(priorities.length > 0 ? { priorityFactors: priorities } : {}),
      reliesOnTransit: row ? (row.relies_on_transit ?? !row.has_car) : true,
    },
  };
}

export function candidateOption(s: RankableSuggestion, windowEndIso: string | null): CandidateOption {
  const listed = s.price_min_cents ?? s.price_max_cents;
  const timing = windowEndIso ? windowTiming(windowEndIso) : { endsLateOnWeekday: false, endsAfterLastTrain: false };
  return {
    id: s.id,
    pricePerHeadCents: listed === null ? 0 : allInCents(listed, mentionsPlusPlus(s.source_text)),
    halalOk: mentionsHalal(s.source_text),
    endsLateOnWeekday: timing.endsLateOnWeekday,
    ...(listed === null ? { priceKnown: false } : {}),
    ...(s.availability !== "hours_listed" ? { hoursKnown: false } : {}),
    ...(timing.endsAfterLastTrain ? { endsAfterLastTrain: true } : {}),
  };
}

export type SuggestionRoundInput = {
  suggestions: readonly RankableSuggestion[];
  /** Current members, each with their limits row or null. */
  members: readonly { user_id: string; limits: MemberLimitsRow }[];
  reactions: readonly SuggestionReactionRow[];
  /** End of the plan's first window, ISO. null = no time chosen. */
  windowEndIso: string | null;
  /** Door-to-door transit minutes; null = not checked, which scores as no travel penalty. */
  travelMin?: (suggestionId: string, userId: string) => number | null;
};

export function buildSuggestionRound(input: SuggestionRoundInput): PlanRoundInput {
  const members = input.members.map((m) => memberInput(m.user_id, m.limits));
  const options = input.suggestions.map((s) => candidateOption(s, input.windowEndIso));
  const memberIds = new Set(members.map((m) => m.id));
  const optionIds = new Set(options.map((o) => o.id));
  const votes: Record<string, Record<string, Vote>> = {};
  for (const [optionId, byMember] of Object.entries(reactionsToVotes(input.reactions))) {
    if (!optionIds.has(optionId)) continue;
    for (const [memberId, vote] of Object.entries(byMember)) if (memberIds.has(memberId)) (votes[optionId] ??= {})[memberId] = vote;
  }
  const travelMin: Record<string, Record<string, number>> = {};
  for (const o of options) {
    travelMin[o.id] = {};
    for (const m of members) {
      const t = input.travelMin?.(o.id, m.id) ?? null;
      // Unchecked travel is 0 minutes, i.e. factor 1: never a guess either way.
      travelMin[o.id]![m.id] = t === null ? 0 : Math.max(0, Math.round(t));
    }
  }
  return { members, options, votes, travelMin };
}

/**
 * What the group may see of a ranking. The trace (every member's gates and
 * factors) never leaves the server. Until the attribution gate is wired, the
 * group sees the order and, for the top option only, how many can attend.
 */
export type PublicRanking = {
  mode: PlanDecision["mode"];
  order: string[];
  top: string | null;
  top_attend_count: number | null;
  member_count: number;
  params_version: number;
};

export function rankSuggestions(input: SuggestionRoundInput, params: PlanningParams = PLANNING_PARAMS_V2): { decision: PlanDecision; public: PublicRanking } {
  const decision = decidePlan(buildSuggestionRound(input), params);
  const byScore = [...decision.trace.options].sort((a, b) => b.score - a.score || (a.optionId < b.optionId ? -1 : 1));
  const order = [...decision.shortlist, ...byScore.map((o) => o.optionId).filter((id) => !decision.shortlist.includes(id))];
  const top = decision.chosen;
  const topTrace = top ? decision.trace.options.find((o) => o.optionId === top) : undefined;
  return {
    decision,
    public: {
      mode: decision.mode,
      order,
      top,
      top_attend_count: topTrace ? topTrace.attendable.length : null,
      member_count: decision.trace.memberCount,
      params_version: decision.trace.paramsVersion,
    },
  };
}

// ── the private fit note on the Before we book card ──────────────────────────

export type BookingFitNote =
  | { kind: "over_limit"; by_cents: number }
  | { kind: "above_comfort"; by_cents: number }
  | { kind: "fits" }
  | { kind: "no_budget" }
  | { kind: "price_not_listed" };

/**
 * Computed on the member's own device from their own limits and the card's
 * verified per-head total. Shown only to them; never sent anywhere.
 */
export function bookingFitNote(
  limits: { budget_limit_cents: number | null; budget_comfort_cents: number | null } | null,
  perHeadCents: number | null,
): BookingFitNote {
  if (perHeadCents === null) return { kind: "price_not_listed" };
  const limit = limits?.budget_limit_cents ?? null;
  const comfort = limits?.budget_comfort_cents ?? null;
  if (limit === null && comfort === null) return { kind: "no_budget" };
  if (limit !== null && perHeadCents > limit) return { kind: "over_limit", by_cents: perHeadCents - limit };
  if (comfort !== null && perHeadCents > comfort) return { kind: "above_comfort", by_cents: perHeadCents - comfort };
  return { kind: "fits" };
}
