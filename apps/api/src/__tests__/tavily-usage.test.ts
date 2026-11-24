import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { reserveTavilyCredits, tavilyUsage } from "../services/tavily-usage";
import { tavilyExtractProvider, tavilyProvider } from "../services/web-search";
import { cleanupUsers, get, makeUser } from "./helpers";

let key: string;
const users: string[] = [];
beforeEach(() => {
  vi.stubEnv("SEARCH_FIXTURES_ENABLED", "false");
  key = `test-${randomUUID()}`;
  vi.stubEnv("TAVILY_API_KEY", key);
  vi.stubEnv("TAVILY_MONTHLY_CREDIT_LIMIT", "5");
});
afterEach(async () => {
  await sql`DELETE FROM provider_monthly_usage WHERE key_hash=${createHash("sha256").update(key).digest("hex")}`;
  await cleanupUsers(users.splice(0));
  vi.unstubAllEnvs();
});

describe("Tavily monthly budget", () => {
  it("atomically caps concurrent reservations and counts requests", async () => {
    const results = await Promise.allSettled(Array.from({ length: 15 }, () => reserveTavilyCredits(key, 1)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(5);
    expect(await tavilyUsage()).toMatchObject({ reserved_credits: 5, requests: 5, remaining_credits: 0 });
    // A fresh provider instance still observes the durable cap, without dispatching.
    const fetcher = vi.fn();
    await expect(tavilyProvider(key, fetcher).search("public", { maxResults: 1, timeoutMs: 1000 })).rejects.toMatchObject({ code: "tavily_monthly_limit" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("counts extraction conservatively and retains ambiguous failures", async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error("timeout"));
    await expect(tavilyExtractProvider(key, fetcher).extract(Array(6).fill("https://example.com"), { timeoutMs: 1000 })).rejects.toMatchObject({ code: "extract_unavailable" });
    expect(await tavilyUsage()).toMatchObject({ reserved_credits: 2, requests: 1 });
    await tavilyExtractProvider(key, fetcher).extract([], { timeoutMs: 1000 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("fails closed for invalid configuration and supports zero as an off switch", async () => {
    const fetcher = vi.fn();
    for (const limit of ["0", "", "-1", "1.5", "garbage"]) {
      vi.stubEnv("TAVILY_MONTHLY_CREDIT_LIMIT", limit);
      await expect(tavilyProvider(key, fetcher).search("public", { maxResults: 1, timeoutMs: 1000 })).rejects.toBeDefined();
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("starts a new UTC month and keeps other keys isolated", async () => {
    const hash = createHash("sha256").update(key).digest("hex");
    await sql`INSERT INTO provider_monthly_usage VALUES (${hash}, '2000-01', 5, 5)`;
    await reserveTavilyCredits(key, 1);
    expect(await tavilyUsage()).toMatchObject({ reserved_credits: 1, remaining_credits: 4 });
    vi.stubEnv("TAVILY_API_KEY", "unused-key");
    expect(await tavilyUsage()).toMatchObject({ reserved_credits: 0, remaining_credits: 5 });
  });
  it("only exposes usage to admins, without credentials or fingerprints", async () => {
    const member = await makeUser(); const admin = await makeUser({ role: "admin" }); users.push(member, admin);
    expect((await get(null, "/admin/usage/tavily")).status).toBe(401);
    expect((await get(member, "/admin/usage/tavily")).status).toBe(403);
    const result = await get(admin, "/admin/usage/tavily");
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.body)).not.toContain(key);
    expect(JSON.stringify(result.body)).not.toContain("key_hash");
  });
});
