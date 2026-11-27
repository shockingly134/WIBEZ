import { SUGGESTION_MAX_OPTIONS, TASK_CLOUD_FIELDS, type FirebaseSuggestionGeneration, type SuggestionSet } from "@wibez/core";
import { runTask, type Parser, type RunDeps } from "./run-task";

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
  type: "OBJECT", properties: { suggestions: { type: "ARRAY", maxItems: SUGGESTION_MAX_OPTIONS, items: {
    type: "OBJECT", properties: {
      title: { type: "STRING" }, activity_type: { type: "STRING" }, venue_name: { type: "STRING" },
      source_url: { type: "STRING" }, why_it_fits: { type: "STRING" }, area: { type: "STRING", nullable: true },
      price_min_sgd: { type: "NUMBER", nullable: true }, price_max_sgd: { type: "NUMBER", nullable: true }, hours_snippet: { type: "STRING", nullable: true },
    }, required: ["title", "activity_type", "venue_name", "source_url", "why_it_fits"],
  } } }, required: ["suggestions"],
};

/** Only the outer shape: the server's truth gate checks every option against its source. */
const parseVenueOptions: Parser<{ suggestions: unknown[] }> = {
  safeParse: (v) => (Array.isArray((v as { suggestions?: unknown } | null)?.suggestions)
    ? { success: true, data: v as { suggestions: unknown[] } } : { success: false }),
};

/**
 * Writes the options for one handoff through runTask, so the options get the
 * same router, pre-call guard, field check, retry and ledger row as every other
 * AI task. Write options uses the router's mode (prefer_in_cloud, or
 * only_in_cloud when the prompt is too long for the device); refine options is
 * only_in_cloud. Throws when no model gave a usable answer, which
 * completeVenueSuggestions reports to the server as a failed run.
 */
export async function runVenueModel(input: FirebaseSuggestionGeneration, deps: RunDeps): Promise<string> {
  const task = input.version > 1 ? "refine_options" : "compose_options";
  const result = await runTask({
    task, system: input.system, prompt: input.prompt, schema: VENUE_SUGGESTIONS_SCHEMA,
    parse: parseVenueOptions, fieldsSent: [...TASK_CLOUD_FIELDS[task]], cloudModel: input.model,
  }, deps);
  if (result.status !== "ok") throw new Error(result.route.reason);
  return JSON.stringify(result.value);
}

/** Covers initialization as well as inference; a late result cannot be submitted. */
export async function withVenueDeadline<T>(task: () => Promise<T>, timeoutMs = 60_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([task(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Gemini timed out")), timeoutMs); })]);
  } finally { if (timer) clearTimeout(timer); }
}
