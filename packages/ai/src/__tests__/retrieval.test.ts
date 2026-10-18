import { describe, expect, it } from "vitest";
import { createTavilyClient, TavilyConfigurationError, toEvidence, type TavilyClientOptions } from "../retrieval";

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "req-tavily" },
    text: async () => JSON.stringify(body),
  };
}

function client(fetch: NonNullable<TavilyClientOptions["fetch"]>) {
  return createTavilyClient({ apiKey: "test-key", fetch });
}

describe("Tavily retrieval policy", () => {
  it("bounds requests and maps public results to evidence", async () => {
    let body: Record<string, unknown> | undefined;
    const result = await client(async (_url, init) => {
      body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
      return response({ results: [{ title: "Venue", url: "https://example.com/venue", content: "Open late" }], usage: { credits: 1 } });
    }).search({ query: "quiet cafe Singapore", maxResults: 99 });

    expect(body?.max_results).toBe(5);
    expect(result.usage.credits).toBe(1);
    expect(toEvidence(result.results[0], "2026-10-18T00:00:00.000Z")).toMatchObject({
      sourceUrl: "https://example.com/venue",
      checkedAt: "2026-10-18T00:00:00.000Z",
    });
  });

  it("rejects identity and raw-chat data before making a request", async () => {
    await expect(client(async () => response({})).search({ query: "email: satwik@example.com" }))
      .rejects.toBeInstanceOf(TavilyConfigurationError);
    await expect(client(async () => response({})).search({ query: "send raw private chat" }))
      .rejects.toBeInstanceOf(TavilyConfigurationError);
  });

  it("does not expose a provider body or key on failure", async () => {
    await expect(client(async () => response({ detail: "provider-secret" }, 403)).search({ query: "public venue" }))
      .rejects.toThrow("HTTP 403");
    try {
      await client(async () => response({ detail: "provider-secret" }, 403)).search({ query: "public venue" });
    } catch (error) {
      expect(String(error)).not.toContain("test-key");
      expect(String(error)).not.toContain("provider-secret");
    }
  });
});
