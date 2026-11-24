/**
 * Ranks a suggestion set with the planning engine (ranking engine and booking
 * review plan). Members' limits are read here and only here: the engine trace
 * never leaves this function, and the response carries only the order, the
 * mode and, for the top option, how many members can attend.
 */
import { PROFILE_TRAVEL_COMFORT_MIN, rankSuggestions, type MemberLimitsRow, type SuggestionRanking } from "@wibez/core";
import { sql } from "../db";
import type { Actor } from "../middleware/auth";
import { visibleSet } from "./plan-suggestions";
import { googleRoutesProvider, TRAVEL_TIMEOUT_MS, TRANSIT_MAX_ELEMENTS, type TravelTimeProvider } from "./travel-time";

const CACHE_TTL_MS = 7 * 24 * 3_600_000;
const travelCache = new Map<string, { minutes: number | null; at: number }>();
/** One hour slot, so the same trip at the same time of day reuses one answer. */
const slotKey = (iso: string) => iso.slice(0, 13);

export type RankingDeps = { travel?: TravelTimeProvider | null; now?: () => number };

function defaultTravel(): TravelTimeProvider | null {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim();
  return key ? googleRoutesProvider(key) : null;
}

/** Transit minutes from each member's home station to each venue. Missing or failed = null (no penalty, never a guess). */
async function travelMinutes(
  stations: string[], venues: { id: string; place: string }[], departureIso: string, deps: RankingDeps,
): Promise<{ lookup: (venueId: string, station: string | null) => number | null; checked: boolean }> {
  const provider = deps.travel === undefined ? defaultTravel() : deps.travel;
  const now = deps.now?.() ?? Date.now();
  const key = (station: string, place: string) => `${station}|${place}|${slotKey(departureIso)}`;
  const empty = { lookup: () => null, checked: false };
  if (!provider || stations.length === 0 || venues.length === 0) return empty;

  const missing = stations.filter((s) => venues.some((v) => {
    const hit = travelCache.get(key(s, v.place));
    return !hit || now - hit.at > CACHE_TTL_MS;
  }));
  if (missing.length > 0) {
    const origins = missing.slice(0, Math.max(1, Math.floor(TRANSIT_MAX_ELEMENTS / venues.length)));
    try {
      const matrix = await provider.minutes(
        origins.map((s) => ({ address: `${s} MRT Station, Singapore` })),
        venues.map((v) => ({ address: v.place })),
        { departure: new Date(departureIso), timeoutMs: TRAVEL_TIMEOUT_MS },
      );
      origins.forEach((s, i) => venues.forEach((v, j) => travelCache.set(key(s, v.place), { minutes: matrix[i]?.[j] ?? null, at: now })));
    } catch {
      return empty;
    }
  }
  return {
    lookup: (venueId, station) => {
      const v = venues.find((x) => x.id === venueId);
      return station && v ? travelCache.get(key(station, v.place))?.minutes ?? null : null;
    },
    checked: true,
  };
}

export async function rankSuggestionSet(actor: Actor, setId: string, deps: RankingDeps = {}): Promise<SuggestionRanking> {
  const set = await visibleSet(actor, setId);
  const suggestions = await sql`SELECT id, venue_name, area, activity_type, price_min_cents, price_max_cents, availability, source_title, hours_snippet
    FROM suggestions WHERE set_id = ${setId}::uuid AND version = ${set.current_version} AND removed_at IS NULL ORDER BY position`;
  // A member's limits for this group win; with none set, their first-run profile stands in (45-minute travel default).
  const members = await sql`SELECT gm.user_id,
      COALESCE(c.halal_required, p.halal_required) AS halal_required,
      CASE WHEN c.user_id IS NOT NULL THEN c.budget_limit_cents ELSE p.budget_limit_cents END AS budget_limit_cents,
      CASE WHEN c.user_id IS NOT NULL THEN c.budget_comfort_cents ELSE p.budget_comfort_cents END AS budget_comfort_cents,
      COALESCE(c.has_car, 'drive' = ANY(p.travel_modes)) AS has_car,
      COALESCE(c.travel_comfort_min, CASE WHEN p.user_id IS NOT NULL THEN ${PROFILE_TRAVEL_COMFORT_MIN}::int END) AS travel_comfort_min,
      COALESCE(c.weekday_late_ok, p.weekday_late_ok) AS weekday_late_ok,
      CASE WHEN c.user_id IS NOT NULL THEN c.priority_factor ELSE p.priorities[1] END AS priority_factor,
      CASE WHEN c.user_id IS NULL THEN p.priorities END AS priority_factors,
      CASE WHEN c.user_id IS NULL AND p.user_id IS NOT NULL THEN NOT ('drive' = ANY(p.travel_modes) OR 'walk_cycle' = ANY(p.travel_modes)) END AS relies_on_transit,
      COALESCE(c.home_station, p.home_station) AS home_station,
      (c.user_id IS NOT NULL OR p.user_id IS NOT NULL) AS has_limits
    FROM group_members gm
    LEFT JOIN member_planning_constraints c ON c.group_id = gm.group_id AND c.user_id = gm.user_id
    LEFT JOIN user_planning_profiles p ON p.user_id = gm.user_id
    WHERE gm.group_id = ${set.group_id} AND gm.left_at IS NULL ORDER BY gm.user_id`;
  const base = {
    set_id: setId, order: suggestions.map((s) => s.id as string), top: null, top_attend_count: null,
    member_count: members.length, travel_checked: false, params_version: 2, release_view: "none" as const,
  };
  if (members.length < 2 || suggestions.length === 0) return { ...base, mode: "too_few_members" };

  const reactions = await sql`SELECT r.suggestion_id, r.user_id, r.reaction FROM suggestion_reactions r
    WHERE r.suggestion_id = ANY(${suggestions.map((s) => s.id as string)}::uuid[])`;
  const windows = (set.windows as { start: string; end: string }[] | null) ?? [];
  const first = windows[0] ?? null;

  const stations = [...new Set(members.map((m) => m.home_station as string | null).filter((s): s is string => !!s))];
  const venues = suggestions.map((s) => ({ id: s.id as string, place: `${s.venue_name}${s.area ? `, ${s.area}` : ""}, Singapore` }));
  const travel = first ? await travelMinutes(stations, venues, first.start, deps) : { lookup: () => null, checked: false };
  const stationOf = new Map(members.map((m) => [m.user_id as string, (m.home_station as string | null) ?? null]));

  const ranked = rankSuggestions({
    suggestions: suggestions.map((s) => ({
      id: s.id as string,
      price_min_cents: (s.price_min_cents as number | null) ?? null,
      price_max_cents: (s.price_max_cents as number | null) ?? null,
      // Only verbatim source text is scanned for "++" and halal: never model prose.
      source_text: `${s.source_title ?? ""} ${s.hours_snippet ?? ""}`,
      availability: s.availability as string,
      activity_type: (s.activity_type as string | null) ?? null,
    })),
    members: members.map((m) => ({
      user_id: m.user_id as string,
      limits: m.has_limits ? (m as unknown as MemberLimitsRow) : null,
    })),
    reactions: reactions.map((r) => ({ suggestion_id: r.suggestion_id as string, user_id: r.user_id as string, reaction: r.reaction as "up" | "down" })),
    windowEndIso: first?.end ?? null,
    travelMin: (venueId, userId) => travel.lookup(venueId, stationOf.get(userId) ?? null),
  });
  return { ...base, ...ranked.public, travel_checked: travel.checked };
}

/** For tests: forget cached travel times. */
export function clearTravelCache() {
  travelCache.clear();
}
