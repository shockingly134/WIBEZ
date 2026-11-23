import { HttpError } from "../http";

/**
 * Door-to-door public-transport minutes for the planning engine's travel
 * factor (`travelFit` in packages/core/src/planning/cells.ts).
 *
 * Google Maps Routes API, Compute Route Matrix, written to its documented
 * shape: POST https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix
 * with `X-Goog-Api-Key` and `X-Goog-FieldMask`, answering a JSON array of
 * `{ originIndex, destinationIndex, duration: "1234s", condition }`.
 *
 * Privacy: an origin is a coarse public place (an MRT station or a town),
 * never a member's address. Members pick their nearest station; the exact
 * home never leaves WIBEZ. Only the server calls this, so the key stays secret.
 */

/** A place the Routes API can resolve. A plain address string keeps us from hand-typing coordinates. */
export type Place = { address: string };

/** null = no transit route found (or Google returned none for that pair). */
export type TravelMatrix = (number | null)[][];

export interface TravelTimeProvider {
  readonly name: string;
  minutes(origins: Place[], destinations: Place[], options: { departure: Date; timeoutMs: number }): Promise<TravelMatrix>;
}

/** Transit matrices are capped at 100 elements by Google. */
export const TRANSIT_MAX_ELEMENTS = 100;
export const TRAVEL_TIMEOUT_MS = 10_000;

const ENDPOINT = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
const FIELD_MASK = "originIndex,destinationIndex,duration,condition";

/** "1234s" to whole minutes, rounded up (a 61-second trip is 2 minutes, not 1). */
export function durationToMinutes(duration: unknown): number | null {
  if (typeof duration !== "string") return null;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(duration);
  return m ? Math.ceil(Number(m[1]) / 60) : null;
}

/** Reads the response defensively: anything unexpected becomes null for that pair, never a guess. */
export function toMatrix(body: unknown, rows: number, cols: number): TravelMatrix {
  const out: TravelMatrix = Array.from({ length: rows }, () => Array<number | null>(cols).fill(null));
  if (!Array.isArray(body)) return out;
  for (const el of body) {
    const e = el as { originIndex?: unknown; destinationIndex?: unknown; duration?: unknown; condition?: unknown };
    const i = typeof e.originIndex === "number" ? e.originIndex : 0; // proto3 omits zero
    const j = typeof e.destinationIndex === "number" ? e.destinationIndex : 0;
    if (i < 0 || i >= rows || j < 0 || j >= cols) continue;
    if (e.condition !== "ROUTE_EXISTS") continue;
    out[i]![j] = durationToMinutes(e.duration);
  }
  return out;
}

export function googleRoutesProvider(apiKey: string, doFetch: typeof fetch = fetch): TravelTimeProvider {
  return {
    name: "google_routes",
    async minutes(origins, destinations, { departure, timeoutMs }) {
      if (!apiKey) throw new HttpError(503, "travel_unavailable", "Travel times are not set up.");
      if (origins.length * destinations.length > TRANSIT_MAX_ELEMENTS) {
        throw new HttpError(400, "travel_matrix_too_large", "Too many places to compare at once.");
      }
      const waypoint = (p: Place) => ({ waypoint: { address: p.address } });
      let response: Response;
      try {
        response = await doFetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": FIELD_MASK },
          body: JSON.stringify({
            origins: origins.map(waypoint),
            destinations: destinations.map(waypoint),
            travelMode: "TRANSIT",
            departureTime: departure.toISOString(),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new HttpError(504, "travel_timeout", "Travel times took too long.");
      }
      if (!response.ok) throw new HttpError(502, "travel_failed", `Travel times failed (${response.status}).`);
      return toMatrix(await response.json(), origins.length, destinations.length);
    },
  };
}
