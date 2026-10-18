import { emitTrace, type TraceSink } from "./trace";

export const TAVILY_BASE_URL = "https://api.tavily.com";

export type TavilySearchDepth = "basic" | "advanced";

export interface TavilySearchRequest {
  query: string;
  maxResults?: number;
  searchDepth?: TavilySearchDepth;
  topic?: "general" | "news";
}

export interface TavilySearchResult {
  title: string;
  url: string;
  content: string;
  score?: number;
  publishedDate?: string;
}

export interface TavilyUsage {
  credits?: number;
}

export interface TavilySearchResponse {
  query: string;
  results: TavilySearchResult[];
  answer?: string;
  usage: TavilyUsage;
}

export interface EvidenceItem {
  sourceUrl: string;
  title: string;
  excerpt: string;
  checkedAt: string;
  publishedAt?: string;
  support: "direct" | "contextual";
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

export type TavilyFetch = (input: string, init?: FetchInitLike) => Promise<FetchResponseLike>;

export interface TavilyClientOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: TavilyFetch;
  trace?: TraceSink;
}

export class TavilyConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TavilyConfigurationError";
  }
}

export class TavilyApiError extends Error {
  readonly status: number;
  readonly requestId?: string;
  readonly providerCode?: string;

  constructor(message: string, details: { status: number; requestId?: string; providerCode?: string }) {
    super(message);
    this.name = "TavilyApiError";
    this.status = details.status;
    this.requestId = details.requestId;
    this.providerCode = details.providerCode;
  }
}

function defaultFetch(): TavilyFetch {
  const candidate = (globalThis as unknown as { fetch?: TavilyFetch }).fetch;
  if (!candidate) throw new TavilyConfigurationError("A fetch implementation is required to call Tavily");
  return candidate.bind(globalThis);
}

function clampMaxResults(value: number | undefined): number {
  return Math.min(5, Math.max(1, Math.floor(value ?? 3)));
}

/**
 * Search is deliberately public-query-only. The host must pass constraints,
 * not private chat or identity data, to a third-party retrieval service.
 */
export function assertPublicQuery(query: string): string {
  const normalized = query.trim().replace(/\s+/g, " ");
  if (!normalized) throw new TavilyConfigurationError("A non-empty public search query is required");
  if (normalized.length > 240) throw new TavilyConfigurationError("Search query exceeds the 240-character limit");

  const privatePatterns = [
    /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
    /\b(?:\+?\d[\d ()-]{7,}\d)\b/,
    /\b(?:dob|date of birth|birth date|passport|nric|identity number)\s*:/i,
    /(?:raw|private|verbatim)\s+(?:chat|conversation|messages?)/i,
  ];
  if (privatePatterns.some((pattern) => pattern.test(normalized))) {
    throw new TavilyConfigurationError("Private identity or chat content cannot be sent to retrieval");
  }
  return normalized;
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  if (timeoutMs <= 0) return work;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TavilyApiError("Tavily request timed out", {
      status: 408,
      providerCode: "timeout",
    })), timeoutMs);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function asResult(value: unknown): TavilySearchResult | null {
  const record = asRecord(value);
  const title = typeof record.title === "string" ? record.title : "";
  const url = typeof record.url === "string" ? record.url : "";
  const content = typeof record.content === "string" ? record.content : "";
  if (!title || !url || !content) return null;
  return {
    title,
    url,
    content,
    score: typeof record.score === "number" ? record.score : undefined,
    publishedDate: typeof record.published_date === "string" ? record.published_date : undefined,
  };
}

export class TavilyClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetcher: TavilyFetch;
  private readonly trace?: TraceSink;

  constructor(options: TavilyClientOptions) {
    if (!options.apiKey.trim()) throw new TavilyConfigurationError("TAVILY_API_KEY is required");
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? TAVILY_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetcher = options.fetch ?? defaultFetch();
    this.trace = options.trace;
  }

  async search(request: TavilySearchRequest): Promise<TavilySearchResponse> {
    const query = assertPublicQuery(request.query);
    const started = Date.now();
    const body = {
      query,
      search_depth: request.searchDepth ?? "basic",
      topic: request.topic ?? "general",
      max_results: clampMaxResults(request.maxResults),
      include_answer: false,
      include_raw_content: false,
      include_images: false,
      include_usage: true,
    };

    emitTrace(this.trace, {
      provider: "tavily",
      stage: "request",
      messageCount: 1,
      promptChars: query.length,
    });

    try {
      const response = await withTimeout(this.fetcher(`${this.baseUrl}/search`, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
      }), this.timeoutMs);
      if (!response.ok) {
        try { await response.text(); } catch { /* keep provider body out of errors */ }
        throw new TavilyApiError(`Tavily request failed with HTTP ${response.status}`, {
          status: response.status,
          requestId: response.headers.get("x-request-id") ?? undefined,
          providerCode: "http_error",
        });
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(await response.text()) as Record<string, unknown>;
      } catch {
        throw new TavilyApiError("Tavily returned an invalid JSON response", {
          status: 502,
          providerCode: "invalid_response",
        });
      }

      const results = Array.isArray(payload.results)
        ? payload.results.map(asResult).filter((result): result is TavilySearchResult => result !== null)
        : [];
      const usage = asRecord(payload.usage);
      const result = {
        query,
        results,
        answer: typeof payload.answer === "string" ? payload.answer : undefined,
        usage: { credits: typeof usage.credits === "number" ? usage.credits : undefined },
      };
      emitTrace(this.trace, {
        provider: "tavily",
        stage: "response",
        durationMs: Date.now() - started,
        status: response.status,
        completionChars: results.reduce((total, item) => total + item.content.length, 0),
        usage: { searchCredits: result.usage.credits },
      });
      return result;
    } catch (error) {
      emitTrace(this.trace, {
        provider: "tavily",
        stage: "error",
        durationMs: Date.now() - started,
        errorCode: error instanceof TavilyApiError ? error.providerCode : "client_error",
      });
      throw error;
    }
  }
}

export function createTavilyClient(options: TavilyClientOptions): TavilyClient {
  return new TavilyClient(options);
}

export function tavilyClientFromEnv(
  env: Record<string, string | undefined>,
  options: Omit<TavilyClientOptions, "apiKey"> = {},
): TavilyClient {
  const apiKey = env.TAVILY_API_KEY;
  if (!apiKey) throw new TavilyConfigurationError("TAVILY_API_KEY is required");
  return new TavilyClient({ ...options, apiKey });
}

export function toEvidence(result: TavilySearchResult, checkedAt = new Date().toISOString()): EvidenceItem {
  return {
    sourceUrl: result.url,
    title: result.title,
    excerpt: result.content.slice(0, 500),
    checkedAt,
    publishedAt: result.publishedDate,
    support: "contextual",
  };
}
