import { describe, expect, it, vi } from "vitest";
vi.mock("../db", () => ({ sql: vi.fn() }));
vi.mock("../middleware/auth", () => ({
  requireAuth: async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set("actor", { id: "member-1" });
    await next();
  },
}));
import { Hono } from "hono";
import { HttpError, fail } from "../http";
import { placeRoutes } from "../routes/places";
import {
  PLACE_SEARCH_PER_WINDOW, PLACE_SEARCH_WINDOW_MS, PlaceSearchError, googlePlacesAutocomplete, placeSearchLimiter,
} from "../services/place-search";

function appWith(...args: Parameters<typeof placeRoutes>) {
  const app = new Hono();
  app.route("/", placeRoutes(...args));
  app.onError((e, c) => e instanceof HttpError ? fail(c, e) : c.json({ error: { code: "internal", message: "x" } }, 500));
  return app;
}

describe("googlePlacesAutocomplete", () => {
  it("asks Places for Singapore only, sends the key as a header and returns unique text", async () => {
    const doFetch = vi.fn(async () => new Response(JSON.stringify({ suggestions: [
      { placePrediction: { text: { text: "Tampines MRT Station, Singapore" } } },
      { placePrediction: { text: { text: "Tampines MRT Station, Singapore" } } },
      { queryPrediction: { text: { text: "tampines food" } } },
    ] })));
    const result = await googlePlacesAutocomplete("server-key", doFetch as unknown as typeof fetch)("tampines", "abcdefgh12");
    expect(result).toEqual(["Tampines MRT Station, Singapore"]);
    const [url, init] = doFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).not.toContain("server-key");
    expect((init.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("server-key");
    expect(JSON.parse(init.body as string)).toMatchObject({ input: "tampines", includedRegionCodes: ["sg"], sessionToken: "abcdefgh12" });
  });

  it("turns a refused call into a PlaceSearchError", async () => {
    const doFetch = vi.fn(async () => new Response("denied", { status: 403 }));
    await expect(googlePlacesAutocomplete("k", doFetch as unknown as typeof fetch)("bedok")).rejects.toBeInstanceOf(PlaceSearchError);
  });
});

describe("GET /places/suggestions", () => {
  it("returns suggestions and never caches them", async () => {
    const suggest = vi.fn(async () => ["Bedok North, Singapore"]);
    const res = await appWith(() => suggest).request("/places/suggestions?q=bedok&session=abcdefgh12");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ data: { suggestions: ["Bedok North, Singapore"] } });
    expect(suggest).toHaveBeenCalledWith("bedok", "abcdefgh12");
  });

  it("refuses short queries and malformed session tokens before calling Google", async () => {
    const suggest = vi.fn(async () => []);
    const app = appWith(() => suggest);
    expect((await app.request("/places/suggestions?q=b")).status).toBe(400);
    expect((await app.request("/places/suggestions?q=bedok&session=bad%20token")).status).toBe(400);
    expect(suggest).not.toHaveBeenCalled();
  });

  it("says search is unavailable when the server has no Maps key", async () => {
    const res = await appWith(() => null).request("/places/suggestions?q=bedok");
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("places_unavailable");
  });

  it("maps a Google failure to a 502 without leaking provider details", async () => {
    const res = await appWith(() => async () => { throw new PlaceSearchError("Places answered 403 with key details"); }).request("/places/suggestions?q=bedok");
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("403");
  });

  it("rate limits one member", async () => {
    const res = await appWith(() => async () => [], () => false).request("/places/suggestions?q=bedok");
    expect(res.status).toBe(429);
  });
});

describe("placeSearchLimiter", () => {
  it("allows a fixed number per window per member, then resets", () => {
    let now = 0;
    const allow = placeSearchLimiter(() => now);
    for (let i = 0; i < PLACE_SEARCH_PER_WINDOW; i++) expect(allow("a")).toBe(true);
    expect(allow("a")).toBe(false);
    expect(allow("b")).toBe(true);
    now += PLACE_SEARCH_WINDOW_MS;
    expect(allow("a")).toBe(true);
  });
});
