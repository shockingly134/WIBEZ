import { sql } from "../db";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupUsers, makeUser, post } from "./helpers";
let tavilyTestKey = "";
const users: string[] = [];
async function user() { const id = await makeUser(); users.push(id); return id; }
beforeEach(() => {
  vi.stubEnv("SEARCH_FIXTURES_ENABLED", "false"); vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("ALLOW_DEV_AUTH", "true"); vi.stubEnv("TAVILY_API_KEY", tavilyTestKey ||= `test-${randomUUID()}`); });
afterEach(async () => {
  await sql`DELETE FROM provider_monthly_usage WHERE key_hash=${createHash("sha256").update(tavilyTestKey).digest("hex")}`;
  tavilyTestKey = "";
  vi.unstubAllEnvs(); vi.unstubAllGlobals();
});
afterAll(async () => cleanupUsers(users));
const path = "/dev/provider-checks/tavily";

describe("Tavily diagnostic", () => {
  it("requires a signed-in local development account", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect((await post(null, path)).status).toBe(401);
    vi.stubEnv("ALLOW_DEV_AUTH", "false");
    expect((await post(null, path)).status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("cannot run in production even when the development flag is left on", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    expect((await post(null, path)).status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("names missing server configuration without making a search", async () => {
    vi.stubEnv("TAVILY_API_KEY", "");
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    const result = await post(await user(), path);
    expect(result.status).toBe(503);
    expect(result.body.error.code).toBe("search_not_configured");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("searches a fixed public query and returns real result metadata without the key", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [{ title: "Venue", url: "https://example.com/venue", content: "Public venue details" }] })));
    vi.stubGlobal("fetch", fetcher);
    const actor = await user();
    const result = await post(actor, path);
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ status: "ok", provider: "tavily", result_count: 1, results: [{ title: "Venue", url: "https://example.com/venue" }] });
    expect(fetcher).toHaveBeenCalledWith("https://api.tavily.com/search", expect.objectContaining({ headers: expect.objectContaining({ authorization: `Bearer ${tavilyTestKey}` }) }));
    expect(JSON.stringify(result.body)).not.toContain(tavilyTestKey);
    expect((await post(actor, path)).status).toBe(429);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("does not echo a provider error or credential", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Rejected private-test-key", { status: 401 })));
    const result = await post(await user(), path);
    expect(result.status).toBe(502);
    expect(JSON.stringify(result.body)).not.toContain(tavilyTestKey);
  });
});
