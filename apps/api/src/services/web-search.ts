import { HttpError } from "../http";

/** One web result as a provider returned it. */
export type WebResult = { url: string; title: string; content: string };

/** A web-search provider. Small on purpose: swapping Tavily is one adapter. */
export interface SearchProvider {
  readonly name: string;
  search(query: string, options: { maxResults: number; timeoutMs: number }): Promise<WebResult[]>;
}

export const SEARCH_RESULTS_PER_QUERY = 5;
export const SEARCH_TIMEOUT_MS = 10_000;

/**
 * Tavily's HTTP search endpoint, written to its commonly documented shape and
 * NOT verified against the live service (no key was available and no call was
 * made): POST https://api.tavily.com/search with a Bearer key and
 * `{ query, max_results, search_depth, include_answer, include_raw_content }`,
 * answering `{ results: [{ url, title, content, score }] }`. Every field is
 * read defensively, so a shape correction is confined to `toResults`.
 */
export function tavilyProvider(apiKey: string, doFetch: typeof fetch = fetch): SearchProvider {
  const toResults = (body: unknown): WebResult[] => {
    const rows = (body as { results?: unknown })?.results;
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((r) => {
      const row = r as { url?: unknown; title?: unknown; content?: unknown };
      return typeof row.url === "string" && typeof row.content === "string"
        ? [{ url: row.url, title: typeof row.title === "string" ? row.title : "", content: row.content }]
        : [];
    });
  };
  return {
    name: "tavily",
    async search(query, { maxResults, timeoutMs }) {
      let response: Response;
      try {
        response = await doFetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ query, max_results: maxResults, search_depth: "basic", include_answer: false, include_raw_content: false }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new HttpError(502, "search_unavailable", "We couldn't search for places just now. Try again later.");
      }
      // Never surface the provider's body: it can echo the key or the query.
      if (!response.ok) throw new HttpError(502, "search_unavailable", "We couldn't search for places just now. Try again later.");
      return toResults(await response.json().catch(() => null)).slice(0, maxResults);
    },
  };
}
