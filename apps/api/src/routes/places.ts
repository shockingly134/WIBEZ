import { Hono } from "hono";
import { HttpError, badRequest, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import {
  PLACE_QUERY_MAX, PLACE_QUERY_MIN, PlaceSearchError, placeSearchLimiter, placeSuggestFromEnv, type PlaceSuggest,
} from "../services/place-search";

const SESSION_TOKEN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Address suggestions for the signed-in member's own onboarding. The Maps key
 * stays on the server; the query is passed to Google and not stored or logged.
 */
export function placeRoutes(suggest: () => PlaceSuggest | null = placeSuggestFromEnv, allow = placeSearchLimiter()) {
  const routes = new Hono();
  routes.use("*", requireAuth);

  routes.get("/places/suggestions", async (c) => {
    const q = (c.req.query("q") ?? "").trim();
    if (q.length < PLACE_QUERY_MIN) throw badRequest("query_too_short", "Type at least two characters");
    if (q.length > PLACE_QUERY_MAX) throw badRequest("query_too_long", "Keep the search shorter");
    const session = c.req.query("session") ?? "";
    if (session && !SESSION_TOKEN.test(session)) throw badRequest("invalid_session", "Search session is not valid");

    const provider = suggest();
    if (!provider) throw new HttpError(503, "places_unavailable", "Address search is not available right now. Choose your district instead.");
    if (!allow(c.get("actor").id)) throw new HttpError(429, "places_rate_limited", "Too many searches. Try again in a few minutes.");

    try {
      c.header("Cache-Control", "no-store");
      return ok(c, { suggestions: await provider(q, session || undefined) });
    } catch (e) {
      if (e instanceof PlaceSearchError || (e instanceof Error && e.name === "TimeoutError")) {
        throw new HttpError(502, "places_failed", "Address search didn't answer. Try again or choose your district.");
      }
      throw e;
    }
  });
  return routes;
}

export const placesRoutes = placeRoutes();
