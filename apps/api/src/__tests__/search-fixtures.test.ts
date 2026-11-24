import { randomUUID, createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchConfigured, searchFixturesEnabled } from "../env";
import { tavilyProvider, tavilyExtractProvider } from "../services/web-search";
import { SEARCH_FIXTURES } from "../services/search-fixtures";
import { sql } from "../db";
import { cleanupUsers, makeUser, post } from "./helpers";

const users: string[] = [];
let key: string;
beforeEach(() => {
  key = `test-${randomUUID()}`;
  vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("ALLOW_DEV_AUTH", "true");
  vi.stubEnv("SEARCH_FIXTURES_ENABLED", "true"); vi.stubEnv("TAVILY_API_KEY", key);
});
afterEach(async () => {
  await sql`DELETE FROM provider_monthly_usage WHERE key_hash=${createHash("sha256").update(key).digest("hex")}`;
  await cleanupUsers(users.splice(0)); vi.unstubAllEnvs();
});

describe("offline backend fixtures", () => {
  it("covers search/extract without dispatching or reserving credits, even at a zero cap", async () => {
    vi.stubEnv("TAVILY_MONTHLY_CREDIT_LIMIT", "0");
    const fetcher = vi.fn();
    const provider = tavilyProvider(key, fetcher);
    expect(provider.name).toBe("fixture_search");
    const results = await provider.search("any public query", { maxResults: 1, timeoutMs: 1000 });
    expect(results).toHaveLength(1); expect(results[0]!.title).toContain("[DEMO]");
    expect(await tavilyExtractProvider(key, fetcher).extract([results[0]!.url], { timeoutMs: 1000 })).toEqual(results);
    expect(await tavilyExtractProvider(key, fetcher).extract(["https://real-business.test"], { timeoutMs: 1000 })).toEqual([]);
    const rows = await sql`SELECT * FROM provider_monthly_usage WHERE key_hash=${createHash("sha256").update(key).digest("hex")}`;
    expect(rows).toHaveLength(0); expect(fetcher).not.toHaveBeenCalled();
    results[0]!.title = "changed";
    expect(SEARCH_FIXTURES[0]!.title).toContain("[DEMO]");
  });
  it("needs no Tavily credential and labels diagnostic results as fixtures", async () => {
    vi.stubEnv("TAVILY_API_KEY", "");
    expect(searchConfigured()).toBe(true);
    const actor = await makeUser(); users.push(actor);
    const result = await post(actor, "/dev/provider-checks/tavily");
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ provider: "fixture_search", fixture: true });
  });
  it("requires both exact flags and an explicit development/test environment", () => {
    for (const nodeEnv of ["production", "staging", ""]) {
      vi.stubEnv("NODE_ENV", nodeEnv);
      expect(searchFixturesEnabled()).toBe(false);
      expect(tavilyProvider(key).name).toBe("tavily");
      expect(tavilyExtractProvider(key).name).toBe("tavily_extract");
    }
    vi.stubEnv("NODE_ENV", "development");
    for (const flag of ["false", "TRUE", "1", ""]) {
      vi.stubEnv("SEARCH_FIXTURES_ENABLED", flag); expect(searchFixturesEnabled()).toBe(false);
    }
    vi.stubEnv("SEARCH_FIXTURES_ENABLED", "true"); vi.stubEnv("ALLOW_DEV_AUTH", "false");
    expect(searchFixturesEnabled()).toBe(false);
  });
  it("never falls back to fixtures when live Tavily fails", async () => {
    vi.stubEnv("SEARCH_FIXTURES_ENABLED", "false");
    const fetcher = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(tavilyProvider(key, fetcher).search("query", { maxResults: 1, timeoutMs: 1000 })).rejects.toMatchObject({ code: "search_unavailable" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
