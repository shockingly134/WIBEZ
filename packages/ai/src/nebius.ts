import { emitTrace, type TraceSink } from "./trace";

export const NEBIUS_BASE_URL = "https://api.tokenfactory.nebius.com/v1";

export type NebiusRole = "system" | "user" | "assistant" | "tool";

export interface NebiusMessage {
  role: NebiusRole;
  content: string;
  tool_call_id?: string;
}

export type JsonSchema = Record<string, unknown>;

export type NebiusResponseFormat =
  | { type: "json_object" }
  | {
      type: "json_schema";
      json_schema: {
        name: string;
        schema: JsonSchema;
        strict?: boolean;
      };
    };

export interface NebiusChatRequest {
  model: string;
  messages: readonly NebiusMessage[];
  responseFormat?: NebiusResponseFormat;
  maxTokens?: number;
  temperature?: number;
}

export interface NebiusUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface NebiusModel {
  id: string;
  object?: string;
  ownedBy?: string;
  created?: number;
}

export interface NebiusCompletion {
  id?: string;
  model: string;
  content: string;
  refusal?: string | null;
  finishReason: string | null;
  usage: NebiusUsage;
}

interface FetchResponseLike {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

interface FetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export type NebiusFetch = (input: string, init?: FetchInitLike) => Promise<FetchResponseLike>;

interface TimerGlobals {
  setTimeout?: (callback: () => void, delay: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export interface NebiusClientOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: NebiusFetch;
  trace?: TraceSink;
}

export class NebiusConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NebiusConfigurationError";
  }
}

export class NebiusApiError extends Error {
  readonly status: number;
  readonly requestId?: string;
  readonly providerCode?: string;

  constructor(message: string, details: { status: number; requestId?: string; providerCode?: string }) {
    super(message);
    this.name = "NebiusApiError";
    this.status = details.status;
    this.requestId = details.requestId;
    this.providerCode = details.providerCode;
  }
}

function defaultFetch(): NebiusFetch {
  const candidate = (globalThis as unknown as { fetch?: NebiusFetch }).fetch;
  if (!candidate) {
    throw new NebiusConfigurationError("A fetch implementation is required to call Nebius");
  }
  return candidate.bind(globalThis);
}

function defaultSetTimeout(): TimerGlobals["setTimeout"] {
  return (globalThis as unknown as TimerGlobals).setTimeout;
}

function defaultClearTimeout(): TimerGlobals["clearTimeout"] {
  return (globalThis as unknown as TimerGlobals).clearTimeout;
}

async function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  const setTimeoutFn = defaultSetTimeout();
  const clearTimeoutFn = defaultClearTimeout();
  if (!setTimeoutFn || !clearTimeoutFn || timeoutMs <= 0) return work;

  let timer: unknown;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeoutFn(() => reject(new NebiusApiError("Nebius request timed out", {
      status: 408,
      providerCode: "timeout",
    })), timeoutMs);
  });

  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeoutFn(timer);
  }
}

function toUsage(value: unknown): NebiusUsage {
  const usage = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  return {
    promptTokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined,
    completionTokens: typeof usage.completion_tokens === "number" ? usage.completion_tokens : undefined,
    totalTokens: typeof usage.total_tokens === "number" ? usage.total_tokens : undefined,
  };
}

function traceUsage(usage: NebiusUsage) {
  return {
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
  };
}

function jsonBody(request: NebiusChatRequest): Record<string, unknown> {
  return {
    model: request.model,
    messages: request.messages,
    ...(request.responseFormat ? { response_format: request.responseFormat } : {}),
    ...(request.maxTokens !== undefined ? { max_tokens: request.maxTokens } : {}),
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
  };
}

export class NebiusClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetcher: NebiusFetch;
  private readonly trace?: TraceSink;

  constructor(options: NebiusClientOptions) {
    if (!options.apiKey.trim()) {
      throw new NebiusConfigurationError("NEBIUS_API_KEY is required");
    }
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? NEBIUS_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.fetcher = options.fetch ?? defaultFetch();
    this.trace = options.trace;
  }

  async listModels(): Promise<NebiusModel[]> {
    const started = Date.now();
    const response = await this.request("/models", { method: "GET" });
    const body = await this.readJson(response);
    const data = Array.isArray(body.data) ? body.data : [];
    const models = data
      .filter((value): value is Record<string, unknown> => Boolean(value && typeof value === "object"))
      .map((value) => ({
        id: String(value.id ?? ""),
        object: typeof value.object === "string" ? value.object : undefined,
        ownedBy: typeof value.owned_by === "string" ? value.owned_by : undefined,
        created: typeof value.created === "number" ? value.created : undefined,
      }))
      .filter((model) => model.id.length > 0);
    emitTrace(this.trace, {
      provider: "nebius",
      stage: "response",
      durationMs: Date.now() - started,
      status: response.status,
    });
    return models;
  }

  async complete(request: NebiusChatRequest): Promise<NebiusCompletion> {
    if (!request.model.trim()) throw new NebiusConfigurationError("A model ID is required");
    if (request.messages.length === 0) throw new NebiusConfigurationError("At least one message is required");

    const started = Date.now();
    emitTrace(this.trace, {
      provider: "nebius",
      stage: "request",
      model: request.model,
      messageCount: request.messages.length,
      promptChars: request.messages.reduce((sum, message) => sum + message.content.length, 0),
    });

    try {
      const response = await this.request("/chat/completions", {
        method: "POST",
        body: JSON.stringify(jsonBody(request)),
      });
      const body = await this.readJson(response);
      const choice = Array.isArray(body.choices) ? body.choices[0] : undefined;
      const message = choice && typeof choice === "object" && choice.message && typeof choice.message === "object"
        ? choice.message as Record<string, unknown>
        : undefined;
      const content = typeof message?.content === "string" ? message.content : "";
      const usage = toUsage(body.usage);
      const completion: NebiusCompletion = {
        id: typeof body.id === "string" ? body.id : undefined,
        model: typeof body.model === "string" ? body.model : request.model,
        content,
        refusal: typeof message?.refusal === "string" ? message.refusal : null,
        finishReason: choice && typeof choice === "object" && typeof choice.finish_reason === "string"
          ? choice.finish_reason
          : null,
        usage,
      };
      emitTrace(this.trace, {
        provider: "nebius",
        stage: "response",
        model: completion.model,
        durationMs: Date.now() - started,
        completionChars: completion.content.length,
        finishReason: completion.finishReason,
        usage: traceUsage(usage),
        status: response.status,
      });
      return completion;
    } catch (error) {
      emitTrace(this.trace, {
        provider: "nebius",
        stage: "error",
        model: request.model,
        durationMs: Date.now() - started,
        errorCode: error instanceof NebiusApiError ? error.providerCode : "client_error",
      });
      throw error;
    }
  }

  async completeJson<T>(request: NebiusChatRequest): Promise<{ value: T; completion: NebiusCompletion }> {
    if (!request.responseFormat) {
      throw new NebiusConfigurationError("A responseFormat is required for JSON completion");
    }
    const completion = await this.complete(request);
    try {
      return { value: JSON.parse(completion.content) as T, completion };
    } catch {
      throw new NebiusApiError("Nebius returned invalid JSON", {
        status: 502,
        providerCode: "invalid_json",
      });
    }
  }

  private async request(path: string, init: FetchInitLike): Promise<FetchResponseLike> {
    const response = await withTimeout(this.fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
        ...init.headers,
      },
    }), this.timeoutMs);
    if (response.ok) return response;

    try {
      await response.text();
    } catch {
      // Keep provider failures generic; never echo or retain an untrusted body.
    }
    throw new NebiusApiError(`Nebius request failed with HTTP ${response.status}`, {
      status: response.status,
      requestId: response.headers.get("x-request-id") ?? undefined,
      providerCode: "http_error",
    });
  }

  private async readJson(response: FetchResponseLike): Promise<Record<string, unknown>> {
    try {
      return JSON.parse(await response.text()) as Record<string, unknown>;
    } catch {
      throw new NebiusApiError("Nebius returned an invalid JSON response", {
        status: 502,
        providerCode: "invalid_response",
      });
    }
  }
}

export function createNebiusClient(options: NebiusClientOptions): NebiusClient {
  return new NebiusClient(options);
}

export function nebiusClientFromEnv(
  env: Record<string, string | undefined>,
  options: Omit<NebiusClientOptions, "apiKey"> = {},
): NebiusClient {
  const apiKey = env.NEBIUS_API_KEY;
  if (!apiKey) throw new NebiusConfigurationError("NEBIUS_API_KEY is required");
  return new NebiusClient({ ...options, apiKey });
}
