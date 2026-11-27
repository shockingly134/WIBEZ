import type { FirebaseSuggestionGeneration, SuggestionSet } from "@wibez/core";

type SuggestionApi = {
  claimFirebaseGeneration: (id: string) => Promise<FirebaseSuggestionGeneration | null>;
  submitFirebaseGeneration: (id: string, body: { version: number; claim: string; raw?: string; failed?: boolean }) => Promise<SuggestionSet>;
};

/** Evidence is supplied by the API; browser Gemini output is never published without its server gate. */
const pending = new Map<string, { version: number; claim: string; raw?: string; failed?: boolean }>();
let sessionGeneration = 0;
export const clearPendingVenueGenerations = () => { sessionGeneration += 1; pending.clear(); };

export async function completeVenueSuggestions(
  api: SuggestionApi, set: SuggestionSet,
  generate: (input: FirebaseSuggestionGeneration) => Promise<string>,
): Promise<SuggestionSet> {
  const generation = sessionGeneration;
  const assertCurrentSession = () => {
    if (generation !== sessionGeneration)
      throw Object.assign(new Error("The signed-in account changed."), { code: "suggestion_session_changed" });
  };
  if (!set.generating_version) return set;
  let body = pending.get(set.id);
  if (body && body.version !== set.generating_version) { pending.delete(set.id); body = undefined; }
  if (!body) {
    const input = await api.claimFirebaseGeneration(set.id);
    assertCurrentSession();
    if (!input) return set;
    try { body = { version: input.version, claim: input.claim, raw: await generate(input) }; }
    catch { body = { version: input.version, claim: input.claim, failed: true }; }
    // Clearing cached answers must also invalidate work already awaiting a
    // claim/model. The client reads the current identity at submission time.
    assertCurrentSession();
    if (pending.size >= 20) pending.delete(pending.keys().next().value!);
    pending.set(set.id, body);
  }
  try {
    const next = await api.submitFirebaseGeneration(set.id, body);
    assertCurrentSession();
    pending.delete(set.id);
    return next;
  } catch (error) {
    if (generation === sessionGeneration && (error as { code?: string }).code === "suggestion_outdated") pending.delete(set.id);
    throw error;
  }
}

export const VENUE_SUGGESTIONS_SCHEMA = {
  type: "OBJECT", properties: { suggestions: { type: "ARRAY", maxItems: 5, items: {
    type: "OBJECT", properties: {
      title: { type: "STRING" }, activity_type: { type: "STRING" }, venue_name: { type: "STRING" },
      source_url: { type: "STRING" }, why_it_fits: { type: "STRING" }, area: { type: "STRING", nullable: true },
      price_min_sgd: { type: "NUMBER", nullable: true }, price_max_sgd: { type: "NUMBER", nullable: true }, hours_snippet: { type: "STRING", nullable: true },
    }, required: ["title", "activity_type", "venue_name", "source_url", "why_it_fits"],
  } } }, required: ["suggestions"],
};

/** Covers initialization as well as inference; a late result cannot be submitted. */
export async function withVenueDeadline<T>(task: () => Promise<T>, timeoutMs = 60_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([task(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Gemini timed out")), timeoutMs); })]);
  } finally { if (timer) clearTimeout(timer); }
}
