import { Hono } from "hono";
import { devAuthAllowed, searchFixturesEnabled } from "../env";
import { requireAuth } from "../middleware/auth";
import { HttpError, ok } from "../http";
import { tavilyProvider } from "../services/web-search";

/** Signed-in local development only. No provider key or raw provider error is returned. */
export const providerCheckRoutes = new Hono();
providerCheckRoutes.use("/dev/provider-checks/*", async (c, next) => {
  if (!devAuthAllowed()) return c.json({ error: { code: "not_found", message: "No such route" } }, 404);
  await next();
});
providerCheckRoutes.use("/dev/provider-checks/*", requireAuth);
const lastCheck = new Map<string, number>();
const QUERY = "Singapore karaoke venues official prices";
providerCheckRoutes.post("/dev/provider-checks/tavily", async c => {
  const key = process.env.TAVILY_API_KEY?.trim();
  if (!key && !searchFixturesEnabled()) throw new HttpError(503, "search_not_configured", "TAVILY_API_KEY is missing from the API server environment.");
  const userId = c.get("actor").id;
  const started = Date.now();
  if (started - (lastCheck.get(userId) ?? 0) < 10_000) throw new HttpError(429, "test_rate_limited", "Wait 10 seconds before another Tavily test.");
  // Bound the development-only throttle rather than retaining every account indefinitely.
  if (lastCheck.size >= 1000) for (const [id, at] of lastCheck) if (started - at >= 10_000) lastCheck.delete(id);
  lastCheck.set(userId, started);
  const provider = tavilyProvider(key ?? "");
  const results = await provider.search(QUERY, { maxResults: 3, timeoutMs: 10_000 });
  return ok(c, { status: results.length ? "ok" : "empty", provider: provider.name, fixture: searchFixturesEnabled(), query: QUERY,
    elapsed_ms: Date.now() - started, result_count: results.length,
    results: results.map(result => ({ title: result.title, url: result.url })) });
});
