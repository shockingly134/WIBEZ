import { describe, expect, it } from "vitest";
import { createNebiusClient, NebiusApiError, type NebiusClientOptions } from "../nebius";

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => name === "x-request-id" ? "req-test" : null },
    text: async () => JSON.stringify(body),
  };
}

function client(fetch: NonNullable<NebiusClientOptions["fetch"]>) {
  return createNebiusClient({ apiKey: "test-key", fetch });
}

describe("Nebius client", () => {
  it("lists models using the server-side bearer credential", async () => {
    let request: { url: string; init?: { headers?: Record<string, string> } } | undefined;
    const result = await client(async (url, init) => {
      request = { url, init };
      return response({ data: [{ id: "nvidia/nemotron-test", owned_by: "system" }] });
    }).listModels();

    expect(result).toEqual([{ id: "nvidia/nemotron-test", object: undefined, ownedBy: "system", created: undefined }]);
    expect(request?.url).toBe("https://api.tokenfactory.nebius.com/v1/models");
    expect(request?.init?.headers?.authorization).toBe("Bearer test-key");
  });

  it("sends structured output options and parses JSON", async () => {
    let body: Record<string, unknown> | undefined;
    const result = await client(async (_url, init) => {
      body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
      return response({
        model: "nvidia/nemotron-test",
        choices: [{ message: { content: '{"proof":"ok"}' }, finish_reason: "stop" }],
        usage: { prompt_tokens: 4, completion_tokens: 3, total_tokens: 7 },
      });
    }).completeJson<{ proof: string }>({
      model: "nvidia/nemotron-test",
      messages: [{ role: "user", content: "Return proof" }],
      responseFormat: { type: "json_object" },
      maxTokens: 32,
    });

    expect(result.value).toEqual({ proof: "ok" });
    expect(body?.response_format).toEqual({ type: "json_object" });
    expect(result.completion.usage.totalTokens).toBe(7);
  });

  it("does not echo a provider response body or API key on failure", async () => {
    await expect(client(async () => response({ detail: "secret-provider-body" }, 401)).listModels())
      .rejects.toMatchObject({ status: 401, requestId: "req-test" });

    try {
      await client(async () => response({ detail: "secret-provider-body" }, 401)).listModels();
    } catch (error) {
      expect(error).toBeInstanceOf(NebiusApiError);
      expect(String(error)).not.toContain("test-key");
      expect(String(error)).not.toContain("secret-provider-body");
    }
  });
});
