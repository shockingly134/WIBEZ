/**
 * Singapore address suggestions for onboarding, through the server.
 *
 * The browser used to load the Maps JavaScript API with a key built into the
 * page, where anyone could copy it. Suggestions now come from Places
 * Autocomplete (New) on the server with GOOGLE_MAPS_API_KEY, so no Maps key
 * ships to the browser.
 *
 * Nothing here stores or logs what the member typed: the query goes to Google
 * and the suggestion text comes back. The address a member picks is still
 * saved only on their own device.
 */

export const PLACES_AUTOCOMPLETE_URL = "https://places.googleapis.com/v1/places:autocomplete";
export const PLACE_QUERY_MIN = 2;
export const PLACE_QUERY_MAX = 120;
export const PLACE_SUGGESTIONS_MAX = 5;
const PLACES_TIMEOUT_MS = 4000;

/** Suggestions per member per window, per server instance. */
export const PLACE_SEARCH_WINDOW_MS = 10 * 60 * 1000;
export const PLACE_SEARCH_PER_WINDOW = 60;

export type PlaceSuggest = (query: string, sessionToken?: string) => Promise<string[]>;

export class PlaceSearchError extends Error {}

/** Places Autocomplete (New), limited to Singapore, returning display text only. */
export function googlePlacesAutocomplete(apiKey: string, doFetch: typeof fetch = fetch): PlaceSuggest {
  return async (query, sessionToken) => {
    const response = await doFetch(PLACES_AUTOCOMPLETE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": "suggestions.placePrediction.text.text",
      },
      body: JSON.stringify({
        input: query,
        includedRegionCodes: ["sg"],
        languageCode: "en",
        ...(sessionToken ? { sessionToken } : {}),
      }),
      signal: AbortSignal.timeout(PLACES_TIMEOUT_MS),
    });
    if (!response.ok) throw new PlaceSearchError(`Places answered ${response.status}`);
    const body = await response.json() as { suggestions?: { placePrediction?: { text?: { text?: unknown } } }[] };
    const texts = (body.suggestions ?? [])
      .map(s => s.placePrediction?.text?.text)
      .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      .map(t => t.trim());
    return [...new Set(texts)].slice(0, PLACE_SUGGESTIONS_MAX);
  };
}

/** The configured provider, or null when the server has no Maps key. */
export function placeSuggestFromEnv(): PlaceSuggest | null {
  const key = process.env.GOOGLE_MAPS_API_KEY?.trim();
  return key ? googlePlacesAutocomplete(key) : null;
}

/** A small fixed-window counter so one account cannot run up the Places bill. */
export function placeSearchLimiter(now: () => number = Date.now) {
  const windows = new Map<string, { start: number; count: number }>();
  return (memberId: string): boolean => {
    const t = now();
    const w = windows.get(memberId);
    if (!w || t - w.start >= PLACE_SEARCH_WINDOW_MS) {
      windows.set(memberId, { start: t, count: 1 });
      if (windows.size > 5000) for (const [id, v] of windows) if (t - v.start >= PLACE_SEARCH_WINDOW_MS) windows.delete(id);
      return true;
    }
    if (w.count >= PLACE_SEARCH_PER_WINDOW) return false;
    w.count += 1;
    return true;
  };
}
