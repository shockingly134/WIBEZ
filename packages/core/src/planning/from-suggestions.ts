/**
 * Turns verified plan suggestions, members' private limits and reactions into
 * a planning round, then ranks it with PLANNING_PARAMS_V2.
 *
 * Pure: no I/O, no clock. Every fact comes from the truth-gated suggestion
 * (price, source text) or the member's own sealed limits; nothing here is
 * guessed by a model. Money is integer cents (CLAUDE.md rule 2).
 */

import { decidePlan } from "./decide";
import { chooseRelease, defaultRoundPriors, EMPTY_LEDGER, type ReleaseViewName } from "./attribution";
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

/**
 * Activities where nobody needs the venue to be halal-certified, because the
 * activity itself is not a meal (climbing, karaoke, bowling…). Anything not on
 * this list, including an unknown type, keeps the strict halal gate.
 */
const NOT_A_MEAL = /\b(climb|climbing|boulder|bouldering|karaoke|ktv|bowling|escape|badminton|futsal|cycling|kayak|kayaking|board games?|museum|cinema|movie|arcade|hike|hiking|trampoline|ice skating|laser tag)\b/i;

export function isNotAMeal(activityType: string | null | undefined): boolean {
  return typeof activityType === "string" && NOT_A_MEAL.test(activityType);
}

/** A verified option as the suggestions table stores it, plus the source text the gate checked. */
export type RankableSuggestion = {
  id: string;
  price_min_cents: number | null;
  price_max_cents: number | null;
  /** The source result's text (title and content); only scanned for "++" and halal. */
  source_text: string;
  /** From the gate: "hours_listed" when opening hours were quoted from the source. */
  availability: string;
  /** The option's activity type. A non-meal activity passes the halal gate; absent = strict. */
  activity_type?: string | null;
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
    halalOk: mentionsHalal(s.source_text) || isNotAMeal(s.activity_type),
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
  // Travel fairness reads only checked trips, so an unchecked route never makes an option look uneven.
  const flagged = options.map((o) => {
    const checked = members.map((m) => input.travelMin?.(o.id, m.id) ?? null).filter((t): t is number => t !== null);
    return travelSpreadUneven(checked) ? { ...o, travelSpreadUneven: true } : o;
  });
  return { members, options: flagged, votes, travelMin };
}

/**
 * Travel fairness: true when the longest trip is more than twice the median.
 * Needs at least three checked trips and a median of at least 5 minutes, so a
 * pair, or a venue next door to most of the group, never trips it by itself.
 */
export function travelSpreadUneven(minutes: readonly number[]): boolean {
  if (minutes.length < 3) return false;
  const sorted = [...minutes].map((m) => Math.max(0, m)).sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const median = sorted.length % 2 === 1 ? sorted[Math.floor(mid)]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return median >= 5 && sorted[sorted.length - 1]! > 2 * median;
}

/**
 * What the group may see of a ranking. The trace (every member's gates and
 * factors) never leaves the server, and the attribution gate decides how much
 * of the decision is released so no member can learn much about another's
 * halal need or budget limit. Options are always listed in their original
 * position; only what the gate releases is lifted to the top.
 */
export type PublicRanking = {
  mode: PlanDecision["mode"] | null;
  order: string[];
  top: string | null;
  /** How many can attend the top option. Never released: a count can reveal a limit. */
  top_attend_count: number | null;
  member_count: number;
  params_version: number;
  /** Which view the attribution gate released ("none" shows the options in their original order). */
  release_view: ReleaseViewName;
};

/**
 * The engine breaks an exact tie in W by option id. Suggestion ids are random
 * uuids, so two options with identical cells (say two with no listed price and
 * no votes) used to be ordered by chance, and that chance changed what the
 * attribution gate would release for the very same group. Ranking runs on
 * position aliases instead ("p0", "p1"…, sorting in W's own listing order), so
 * a tie goes to the option W listed first, and the same facts always give the
 * same answer. Ids are mapped back before anything is returned.
 */
const positionAlias = (i: number) => `p${String(i).padStart(2, "0")}`;

function relabelDecision(d: PlanDecision, back: (id: string) => string): PlanDecision {
  const opt = (id: string | null) => (id === null ? null : back(id));
  return {
    ...d,
    chosen: opt(d.chosen),
    shortlist: d.shortlist.map(back),
    trace: {
      ...d.trace,
      cells: d.trace.cells.map((c) => ({ ...c, optionId: back(c.optionId) })),
      options: d.trace.options.map((o) => ({ ...o, optionId: back(o.optionId) })),
      inclusiveBest: opt(d.trace.inclusiveBest),
      majorityBest: opt(d.trace.majorityBest),
      drySpell: { ...d.trace.drySpell, candidate: opt(d.trace.drySpell.candidate) },
    },
  };
}

export function rankSuggestions(input: SuggestionRoundInput, params: PlanningParams = PLANNING_PARAMS_V2): { decision: PlanDecision; public: PublicRanking } {
  const original = input.suggestions.map((s) => s.id);
  const toAlias = new Map(original.map((id, i) => [id, positionAlias(i)] as const));
  const fromAlias = new Map(original.map((id, i) => [positionAlias(i), id] as const));
  const back = (alias: string) => fromAlias.get(alias) ?? alias;
  const aliased: SuggestionRoundInput = {
    ...input,
    suggestions: input.suggestions.map((s) => ({ ...s, id: toAlias.get(s.id)! })),
    reactions: input.reactions.flatMap((r) => toAlias.has(r.suggestion_id) ? [{ ...r, suggestion_id: toAlias.get(r.suggestion_id)! }] : []),
    ...(input.travelMin ? { travelMin: (alias: string, userId: string) => input.travelMin!(back(alias), userId) } : {}),
  };
  const round = buildSuggestionRound(aliased);
  const aliasDecision = decidePlan(round, params);
  const decision = relabelDecision(aliasDecision, back);
  let release: ReturnType<typeof chooseRelease>["release"];
  try {
    release = chooseRelease(round, aliasDecision, defaultRoundPriors(round), EMPTY_LEDGER, { planning: params }).release;
  } catch {
    release = { view: "none", payload: { view: "none" }, maxLift: 0, method: "over_limit" };
  }
  const p = release.payload;
  const lifted = (p.view === "full" || p.view === "chosen_and_shortlist" ? [p.chosen, ...p.shortlist]
    : p.view === "chosen_only" ? [p.chosen]
    : p.view === "shortlist_set" ? original.filter((id) => p.options.includes(toAlias.get(id)!)).map((id) => toAlias.get(id)!)
    : []).filter((id): id is string => !!id).map(back);
  const first = [...new Set(lifted)];
  const order = [...first, ...original.filter((id) => !first.includes(id))];
  const top = p.view === "full" || p.view === "chosen_and_shortlist" || p.view === "chosen_only" ? (p.chosen === null ? null : back(p.chosen)) : null;
  return {
    decision,
    public: {
      mode: p.view === "full" ? p.mode : null,
      order,
      top,
      top_attend_count: null,
      member_count: decision.trace.memberCount,
      params_version: decision.trace.paramsVersion,
      release_view: release.view,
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
