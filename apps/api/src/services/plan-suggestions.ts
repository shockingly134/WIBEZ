/**
 * "Ask W for options" — docs/PLAN-SUGGESTIONS.md.
 *
 * The API authorises and queues; the worker searches, asks the model and runs
 * every answer through the pure gate in @wibez/ai. Only options that pass the
 * gate are ever written. Every outbound call is written to host_actions first
 * (CLAUDE.md rule 7), and a run's host_runs row ties the options to the
 * queries and result hashes that back them.
 */
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type postgres from "postgres";
import {
  ChooseSuggestionSchema, RefineSuggestionSetSchema, ShareSuggestionSetSchema, cleanShareNote, StartSuggestionSetSchema, SuggestionReactionBodySchema,
  SUGGESTION_MAX_REFINEMENTS, type SuggestionCardMeta,
} from "@wibez/core";
import {
  buildSearchQueries, buildSuggestionPrompt, gateSuggestions, normaliseUrl, prepareResults,
  NO_SUPPORTED_SUGGESTIONS, type SourceResult, type SuggestionBrief,
} from "@wibez/ai";
import { sql } from "../db";
import { planSuggestionsEnabled, planSuggestionsGroupDailyCap, searchConfigured } from "../env";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { ASSISTANT_MODEL, admitModelRequest, assertProvider, nebiusChat } from "./assistant";
import { membershipOf, requireGroupWritable, requireMember } from "./groups";
import { registerJobHandler, type DurableJob } from "./jobs";
import { castPlanVote, createPlanForGroup } from "../routes/requests";
import { tavilyProvider, SEARCH_RESULTS_PER_QUERY, SEARCH_TIMEOUT_MS, type SearchProvider } from "./web-search";

export const SUGGESTION_JOB = "plan_suggestions.generate";
export const MODEL_MAX_TOKENS = 1500;
export const firebaseSuggestionProvider = () => process.env.PLAN_SUGGESTIONS_PROVIDER === "firebase";
const suggestionModel = () => firebaseSuggestionProvider() ? (process.env.FIREBASE_SUGGESTION_MODEL ?? "gemini-3.5-flash-lite") : ASSISTANT_MODEL();
export const MODEL_TIMEOUT_MS = 45_000;
/** A version still generating after this is treated as failed when read. */
export const STALE_GENERATION_MINUTES = 15;
const RUN_KEY_PREFIX = "plan-suggestions:";

const SEARCH_FAILED = "We couldn't search for places just now. Try again later.";
const MODEL_FAILED = "W couldn't come up with options just now. Try again later.";
const NOT_FOUND = () => notFound("suggestion_set_not_found", "No such suggestions.");

type Tx = postgres.TransactionSql;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
/** A stable UUID from a seed, so a retry lands on the same unique key. */
export function seededUuid(seed: string) {
  const h = sha256(seed);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const runKey = (setId: string, version: number) => `${RUN_KEY_PREFIX}${setId}:${version}`;

/** The Singapore calendar dates of the chosen windows: the only time data sent out. */
export function singaporeDates(windows: { start: string; end: string }[]) {
  const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  return [...new Set(windows.flatMap((w) => [day(w.start), day(w.end)]))].sort();
}

// ── preconditions ────────────────────────────────────────────────────────────

/** Every route: the feature switch. */
export function assertFeatureEnabled() {
  if (!planSuggestionsEnabled()) throw new HttpError(503, "plan_suggestions_disabled", "Suggestions from W are not switched on for this service.");
}

/** Everything that must hold before anything is sent to a provider. Each failure has its own code. */
async function assertCanGenerate(actor: Actor, groupId: string) {
  assertFeatureEnabled();
  await requireMember(groupId, actor);
  const [group] = await sql`SELECT archived_at, host_enabled FROM groups WHERE id = ${groupId}::uuid`;
  if (group?.archived_at) throw forbidden("group_archived", "This group is archived and read-only");
  if (!group?.host_enabled) throw forbidden("group_ai_disabled", "AI is turned off for this group.");
  if (firebaseSuggestionProvider()) {
    if (process.env.ASSISTANT_ENABLED === "false") throw new HttpError(503, "assistant_disabled", "W is switched off for this service.");
  } else assertProvider();
  if (!searchConfigured()) throw new HttpError(503, "search_not_configured", "Web search is not set up, so W can't look for places yet.");
}

async function assertDailyCap(tx: Tx, groupId: string) {
  const [row] = await tx`SELECT count(*)::int AS n FROM host_runs
    WHERE group_id = ${groupId} AND idempotency_key LIKE ${`${RUN_KEY_PREFIX}%`}
      AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Singapore') AT TIME ZONE 'Asia/Singapore')`;
  if (Number(row?.n) >= planSuggestionsGroupDailyCap())
    throw new HttpError(429, "suggestion_daily_cap", "This group has asked W for options as often as it can today. Try again tomorrow.");
}

/** The run, its audit row and the job, in the caller's transaction. Idempotent on (set, version). */
async function queueVersion(tx: Tx, set: { id: string; group_id: string }, version: number, userId: string) {
  const key = runKey(set.id, version);
  await tx`INSERT INTO host_runs (group_id, mode, requested_by, idempotency_key, max_attempts)
    VALUES (${set.group_id}, 'create', ${userId}, ${key}, 3) ON CONFLICT (group_id, idempotency_key) DO NOTHING`;
  const [run] = await tx`SELECT id FROM host_runs WHERE group_id = ${set.group_id} AND idempotency_key = ${key}`;
  await tx`INSERT INTO durable_jobs (kind, payload, idempotency_key, max_attempts)
    VALUES (${SUGGESTION_JOB}, ${JSON.stringify({ set_id: set.id, version, run_id: run!.id, user_id: userId })}, ${key}, 3)
    ON CONFLICT (idempotency_key) DO NOTHING`;
}

// ── reading ──────────────────────────────────────────────────────────────────

/**
 * The set if the actor may see it: a current member, and either the creator
 * or the set is shared. Anything else is the same not-found a stranger gets.
 * Platform admins have no special access.
 */
export async function visibleSet(actor: Actor, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw NOT_FOUND();
  const [set] = await sql`SELECT * FROM suggestion_sets WHERE id = ${id}::uuid`;
  if (!set) throw NOT_FOUND();
  if (!(await membershipOf(set.group_id as string, actor.id))) throw NOT_FOUND();
  if (!set.shared_at && set.created_by !== actor.id) throw NOT_FOUND();
  return set;
}

export function requireCreator(set: Record<string, unknown>, actor: Actor) {
  if (set.created_by !== actor.id) throw forbidden("suggestion_creator_only", "Only the person who asked W for these options can do that.");
}

/** A version stuck past its lease and retries is reported as failed rather than spinning forever. */
async function expireStale(set: Record<string, unknown>) {
  if (!set.generating_version || !set.generating_since) return false;
  if (Date.now() - new Date(set.generating_since as string).getTime() < STALE_GENERATION_MINUTES * 60_000) return false;
  const [run] = await sql`SELECT id FROM host_runs WHERE group_id = ${set.group_id as string} AND idempotency_key = ${runKey(set.id as string, set.generating_version as number)}`;
  await failVersion(set.id as string, set.generating_version as number, run?.id as string | undefined, "timed_out", "This took too long. Try again.");
  return true;
}

function sentToProviders(set: Record<string, unknown>) {
  return [
    ...(set.description ? ["your description"] : []),
    ...(set.refine_prompt ? ["your latest refine request"] : []),
    ...(set.budget_cap_cents !== null ? ["the budget cap"] : []),
    "the headcount", "the candidate dates (not who picked them)",
    ...(set.activity_hint ? ["the activity hint"] : []),
    "the location: Singapore",
  ];
}

export async function getSuggestionSet(actor: Actor, id: string) {
  let set = await visibleSet(actor, id);
  if (await expireStale(set)) set = (await sql`SELECT * FROM suggestion_sets WHERE id = ${id}::uuid`)[0]!;
  const isCreator = set.created_by === actor.id;
  const rows = await sql`
    SELECT s.*,
      (SELECT count(*)::int FROM suggestion_reactions r JOIN group_members gm ON gm.group_id = ${set.group_id} AND gm.user_id = r.user_id AND gm.left_at IS NULL
        WHERE r.suggestion_id = s.id AND r.reaction = 'up') AS up,
      (SELECT count(*)::int FROM suggestion_reactions r JOIN group_members gm ON gm.group_id = ${set.group_id} AND gm.user_id = r.user_id AND gm.left_at IS NULL
        WHERE r.suggestion_id = s.id AND r.reaction = 'down') AS down,
      (SELECT reaction FROM suggestion_reactions r WHERE r.suggestion_id = s.id AND r.user_id = ${actor.id}) AS mine
    FROM suggestions s
    WHERE s.set_id = ${set.id} AND s.version = ${set.current_version}
      ${isCreator && !set.shared_at ? sql`` : sql`AND s.removed_at IS NULL`}
    ORDER BY s.position`;
  return {
    id: set.id, group_id: set.group_id, created_by: set.created_by, status: set.status,
    current_version: set.current_version, generating_version: set.generating_version ?? null,
    refinements_used: set.refinements_used, refinements_left: SUGGESTION_MAX_REFINEMENTS - (set.refinements_used as number),
    // The creator's own words are theirs: other members never receive them.
    description: isCreator ? set.description ?? null : null,
    budget_cap_cents: set.budget_cap_cents ?? null, headcount: set.headcount,
    candidate_dates: set.candidate_dates, activity_hint: set.activity_hint ?? null,
    failure_reason: set.failure_reason ?? null, last_error: set.last_error ?? null,
    shared_at: set.shared_at ?? null, shared_message_id: set.shared_message_id ?? null,
    request_id: set.request_id ?? null, chosen_suggestion_id: set.chosen_suggestion_id ?? null,
    is_creator: isCreator, sent_to_providers: sentToProviders(set),
    created_at: set.created_at, updated_at: set.updated_at,
    suggestions: rows.map((s) => ({
      id: s.id, version: s.version, position: s.position, title: s.title, activity_type: s.activity_type,
      venue_name: s.venue_name, area: s.area ?? null, price_min_cents: s.price_min_cents ?? null,
      price_max_cents: s.price_max_cents ?? null, over_budget: s.over_budget, availability: s.availability,
      hours_snippet: s.hours_snippet ?? null, source_url: s.source_url, source_title: s.source_title ?? null,
      checked_at: s.checked_at, why_it_fits: s.why_it_fits, removed: s.removed_at !== null,
      reactions: { up: s.up, down: s.down }, my_reaction: s.mine ?? null,
    })),
  };
}

export async function listSharedSets(actor: Actor, groupId: string) {
  assertFeatureEnabled();
  await requireMember(groupId, actor);
  const rows = await sql`
    SELECT st.*, (SELECT count(*)::int FROM suggestions s WHERE s.set_id = st.id AND s.version = st.current_version AND s.removed_at IS NULL) AS option_count
    FROM suggestion_sets st WHERE st.group_id = ${groupId}::uuid AND st.shared_at IS NOT NULL
    ORDER BY st.shared_at DESC LIMIT 20`;
  return rows.map((st) => ({
    id: st.id, group_id: st.group_id, created_by: st.created_by, status: st.status,
    current_version: st.current_version, generating_version: st.generating_version ?? null,
    refinements_used: st.refinements_used, refinements_left: SUGGESTION_MAX_REFINEMENTS - (st.refinements_used as number),
    budget_cap_cents: st.budget_cap_cents ?? null, headcount: st.headcount, candidate_dates: st.candidate_dates,
    activity_hint: st.activity_hint ?? null, failure_reason: st.failure_reason ?? null, last_error: st.last_error ?? null,
    shared_at: st.shared_at, shared_message_id: st.shared_message_id ?? null, request_id: st.request_id ?? null,
    chosen_suggestion_id: st.chosen_suggestion_id ?? null, is_creator: st.created_by === actor.id,
    sent_to_providers: sentToProviders(st), created_at: st.created_at, updated_at: st.updated_at, option_count: st.option_count,
  }));
}

// ── writing ──────────────────────────────────────────────────────────────────

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const p = schema.safeParse(body);
  if (!p.success) throw badRequest("invalid_body", p.error.issues.map((i) => i.message).join("; "));
  return p.data;
}

export async function startSuggestionSet(actor: Actor, groupId: string, body: unknown) {
  const b = parse(StartSuggestionSetSchema, body);
  await assertCanGenerate(actor, groupId);
  const id = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${actor.id}))`;
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`suggestions:${groupId}`}))`;
    if (b.client_nonce) {
      const [prior] = await tx`SELECT id FROM suggestion_sets WHERE group_id = ${groupId}::uuid AND created_by = ${actor.id} AND client_nonce = ${b.client_nonce}::uuid`;
      if (prior) return prior.id as string;
    }
    await admitModelRequest(tx as never, actor.id);
    await assertDailyCap(tx, groupId);
    const [set] = await tx`INSERT INTO suggestion_sets
      (group_id, created_by, client_nonce, status, generating_version, generating_since, description,
       budget_cap_cents, headcount, windows, candidate_dates, activity_hint)
      VALUES (${groupId}::uuid, ${actor.id}, ${b.client_nonce ?? null}, 'generating', 1, now(), ${b.description || null},
       ${b.budget_cap_cents ?? null}, ${b.headcount}, ${JSON.stringify(b.windows)}, ${JSON.stringify(singaporeDates(b.windows))}, ${b.activity_hint || null})
      RETURNING id, group_id`;
    await queueVersion(tx, set as { id: string; group_id: string }, 1, actor.id);
    return set!.id as string;
  });
  return getSuggestionSet(actor, id);
}

export async function refineSuggestionSet(actor: Actor, id: string, body: unknown) {
  assertFeatureEnabled();
  const b = parse(RefineSuggestionSetSchema, body);
  const set = await visibleSet(actor, id);
  requireCreator(set, actor);
  await expireStale(set);
  await assertCanGenerate(actor, set.group_id as string);
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${actor.id}))`;
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`suggestions:${set.group_id}`}))`;
    const [cur] = await tx`SELECT * FROM suggestion_sets WHERE id = ${id}::uuid FOR UPDATE`;
    if (!cur) throw NOT_FOUND();
    if (cur.status === "chosen") throw conflict("suggestion_already_chosen", "An option has already been turned into a plan.");
    if (cur.generating_version) throw conflict("suggestion_run_in_flight", "W is still working on these options.");
    if ((cur.refinements_used as number) >= SUGGESTION_MAX_REFINEMENTS) throw conflict("refine_limit_reached", `You can refine these options up to ${SUGGESTION_MAX_REFINEMENTS} times.`);
    await admitModelRequest(tx as never, actor.id);
    await assertDailyCap(tx, set.group_id as string);
    const used = (cur.refinements_used as number) + 1;
    const version = used + 1;
    await tx`UPDATE suggestion_sets SET refinements_used = ${used}, refine_prompt = ${b.prompt}, generating_version = ${version},
      generating_since = now(), last_error = NULL,
      status = CASE WHEN status = 'failed' THEN 'generating' ELSE status END,
      failure_reason = CASE WHEN status = 'failed' THEN NULL ELSE failure_reason END, updated_at = now()
      WHERE id = ${id}::uuid`;
    await queueVersion(tx, cur as { id: string; group_id: string }, version, actor.id);
  });
  return getSuggestionSet(actor, id);
}

export async function removeSuggestion(actor: Actor, setId: string, suggestionId: string) {
  assertFeatureEnabled();
  const set = await visibleSet(actor, setId);
  requireCreator(set, actor);
  await requireGroupWritable(set.group_id as string, actor);
  if (set.shared_at) throw conflict("suggestions_already_shared", "Options can only be removed before you share them.");
  if (!z.string().uuid().safeParse(suggestionId).success) throw notFound("suggestion_not_found", "No such option.");
  const [row] = await sql`UPDATE suggestions SET removed_at = coalesce(removed_at, now())
    WHERE id = ${suggestionId}::uuid AND set_id = ${setId}::uuid AND version = ${set.current_version} RETURNING id`;
  if (!row) throw notFound("suggestion_not_found", "No such option.");
  return getSuggestionSet(actor, setId);
}

function cardMeta(setId: string, version: number, optionCount: number): SuggestionCardMeta {
  return { card: "plan_suggestions", set_id: setId, version, option_count: optionCount };
}

export async function shareSuggestionSet(actor: Actor, id: string, body: unknown = {}) {
  assertFeatureEnabled();
  const note = cleanShareNote(parse(ShareSuggestionSetSchema, body ?? {}).note ?? "");
  const set = await visibleSet(actor, id);
  requireCreator(set, actor);
  await requireGroupWritable(set.group_id as string, actor);
  if (set.shared_at) return getSuggestionSet(actor, id);
  const [group] = await sql`SELECT host_enabled FROM groups WHERE id = ${set.group_id}`;
  if (!group?.host_enabled) throw forbidden("group_ai_disabled", "AI is turned off for this group.");
  await sql.begin(async (tx) => {
    const [cur] = await tx`SELECT * FROM suggestion_sets WHERE id = ${id}::uuid FOR UPDATE`;
    if (!cur || cur.shared_at) return;
    if (cur.status !== "ready" || cur.generating_version) throw conflict("suggestions_not_ready", "These options aren't ready to share yet.");
    const [{ n }] = await tx`SELECT count(*)::int AS n FROM suggestions WHERE set_id = ${id}::uuid AND version = ${cur.current_version} AND removed_at IS NULL` as unknown as [{ n: number }];
    if (n < 1) throw conflict("no_options_left", "Keep at least one option to share.");
    const [thread] = await tx`SELECT id FROM threads WHERE group_id = ${cur.group_id}`;
    if (!thread) throw notFound("thread_not_found", "This group has no chat.");
    const meta = cardMeta(id, cur.current_version as number, n);
    const [audit] = await tx`INSERT INTO host_actions (group_id, tool, input, host_state)
      VALUES (${cur.group_id}, 'share_suggestions', ${JSON.stringify({ actor_id: actor.id, set_id: id, version: cur.current_version })}, 'approved') RETURNING id`;
    // The nonce is derived from the set, so a retried share hits the unique
    // (thread, author, nonce) index instead of posting a second card.
    const nonce = seededUuid(`suggestion-card:${id}`);
    await tx`INSERT INTO dev_messages (thread_id, author_id, body, kind, meta, client_nonce)
      VALUES (${thread.id}, ${actor.id}, ${`${note ? `${note}\n` : ""}${actor.display_name} shared ${n} option${n === 1 ? "" : "s"} suggested by W, the AI assistant.`}, 'host', ${JSON.stringify(meta)}, ${nonce})
      ON CONFLICT (thread_id, author_id, client_nonce) WHERE client_nonce IS NOT NULL DO NOTHING`;
    const [message] = await tx`SELECT id FROM dev_messages WHERE thread_id = ${thread.id} AND author_id = ${actor.id} AND client_nonce = ${nonce}`;
    await tx`UPDATE suggestion_sets SET shared_at = now(), status = 'shared', shared_message_id = ${message!.id}, updated_at = now() WHERE id = ${id}::uuid`;
    await tx`UPDATE host_actions SET output = ${JSON.stringify({ message_id: message!.id })}, host_state = 'completed', dispatched_at = now() WHERE id = ${audit!.id}`;
  });
  return getSuggestionSet(actor, id);
}

export async function reactToSuggestion(actor: Actor, suggestionId: string, body: unknown) {
  assertFeatureEnabled();
  const b = parse(SuggestionReactionBodySchema, body);
  if (!z.string().uuid().safeParse(suggestionId).success) throw notFound("suggestion_not_found", "No such option.");
  const [row] = await sql`SELECT s.id, s.version, s.removed_at, st.id AS set_id, st.group_id, st.shared_at, st.created_by, st.current_version
    FROM suggestions s JOIN suggestion_sets st ON st.id = s.set_id WHERE s.id = ${suggestionId}::uuid`;
  if (!row || !(await membershipOf(row.group_id as string, actor.id)) || (!row.shared_at && row.created_by !== actor.id))
    throw notFound("suggestion_not_found", "No such option.");
  if (!row.shared_at) throw conflict("suggestions_not_shared", "Share these options with the group first.");
  if (row.version !== row.current_version || row.removed_at) throw conflict("suggestion_outdated", "These options have been replaced. Reload them.");
  await requireGroupWritable(row.group_id as string, actor);
  if (b.reaction === null) await sql`DELETE FROM suggestion_reactions WHERE suggestion_id = ${suggestionId}::uuid AND user_id = ${actor.id}`;
  else await sql`INSERT INTO suggestion_reactions (suggestion_id, user_id, reaction) VALUES (${suggestionId}::uuid, ${actor.id}, ${b.reaction})
    ON CONFLICT (suggestion_id, user_id) DO UPDATE SET reaction = EXCLUDED.reaction, updated_at = now()`;
  const [t] = await sql`SELECT count(*) FILTER (WHERE r.reaction = 'up')::int AS up, count(*) FILTER (WHERE r.reaction = 'down')::int AS down
    FROM suggestion_reactions r JOIN group_members gm ON gm.group_id = ${row.group_id} AND gm.user_id = r.user_id AND gm.left_at IS NULL
    WHERE r.suggestion_id = ${suggestionId}::uuid`;
  return { suggestion_id: suggestionId, reaction: b.reaction, reactions: { up: t!.up as number, down: t!.down as number } };
}

/**
 * Turns one option into an ordinary plan through the same createPlanForGroup()
 * the plan composer uses, then records the creator's "in" exactly as the
 * composer does (every window, at the plan's version). The intent id is derived
 * from the set, so a retry returns the plan the first attempt made.
 */
export async function chooseSuggestion(actor: Actor, setId: string, body: unknown) {
  assertFeatureEnabled();
  const b = parse(ChooseSuggestionSchema, body);
  const set = await visibleSet(actor, setId);
  requireCreator(set, actor);
  await requireGroupWritable(set.group_id as string, actor);
  if (set.status === "chosen") {
    if (set.chosen_suggestion_id === b.suggestion_id && set.request_id) {
      const [plan] = await sql`SELECT * FROM activity_requests WHERE id = ${set.request_id}`;
      return { set: await getSuggestionSet(actor, setId), request: plan! };
    }
    throw conflict("suggestion_already_chosen", "An option has already been turned into a plan.");
  }
  if (!["ready", "shared"].includes(set.status as string) || set.generating_version)
    throw conflict("suggestions_not_ready", "These options aren't ready yet.");
  const [s] = await sql`SELECT * FROM suggestions WHERE id = ${b.suggestion_id}::uuid AND set_id = ${setId}::uuid
    AND version = ${set.current_version} AND removed_at IS NULL`;
  if (!s) throw notFound("suggestion_not_found", "No such option.");
  const [audit] = await sql`INSERT INTO host_actions (group_id, tool, input, host_state)
    VALUES (${set.group_id}, 'plan_from_suggestion', ${JSON.stringify({ actor_id: actor.id, set_id: setId, suggestion_id: s.id })}, 'approved') RETURNING id`;
  const { request } = await createPlanForGroup(actor, set.group_id as string, {
    activity_type: s.activity_type, title: s.title,
    description: `Suggested by W, the AI assistant. Source: ${s.source_url}`,
    preferred_windows: b.windows, headcount_requested: b.headcount,
    ...(set.budget_cap_cents !== null ? { budget_per_head_cents: set.budget_cap_cents } : {}),
    venue_preference: s.venue_name, needs_booking: b.needs_booking,
    client_intent_id: seededUuid(`suggestion-choice:${setId}`),
  }, "host");
  await castPlanVote(actor, request.id as string, { vote: "in", window_prefs: b.windows.map((_, i) => i), plan_version: request.version });
  await sql`UPDATE suggestion_sets SET status = 'chosen', request_id = ${request.id as string}, chosen_suggestion_id = ${s.id}, updated_at = now() WHERE id = ${setId}::uuid`;
  await sql`UPDATE host_actions SET request_id = ${request.id as string}, output = ${JSON.stringify({ request_id: request.id as string })}, host_state = 'completed', dispatched_at = now() WHERE id = ${audit!.id}`;
  const [plan] = await sql`SELECT * FROM activity_requests WHERE id = ${request.id as string}`;
  return { set: await getSuggestionSet(actor, setId), request: plan! };
}

// ── the worker ───────────────────────────────────────────────────────────────

/** Ends a version that produced nothing. The previous version, if any, stays shown. */
async function failVersion(setId: string, version: number, runId: string | undefined, code: string, reason: string) {
  await sql.begin(async (tx) => {
    await tx`UPDATE suggestion_sets SET
        status = CASE WHEN current_version = 0 THEN 'failed' ELSE status END,
        failure_reason = CASE WHEN current_version = 0 THEN ${reason} ELSE failure_reason END,
        last_error = CASE WHEN current_version = 0 THEN NULL ELSE ${reason} END,
        generating_version = NULL, generating_since = NULL, updated_at = now()
      WHERE id = ${setId}::uuid AND generating_version = ${version}`;
    if (runId) await tx`UPDATE host_runs SET status = (CASE WHEN status = 'queued' THEN 'cancelled' ELSE 'failed' END)::host_run_status,
        error_code = ${code}, error_message = ${reason}, result = NULL
      WHERE id = ${runId}::uuid AND status IN ('queued', 'running')`;
  });
}

export type SuggestionDeps = { fetch?: typeof fetch; search?: SearchProvider };

const JobSchema = z.object({ set_id: z.string().uuid(), version: z.number().int().positive(), run_id: z.string().uuid(), user_id: z.string().uuid() });

export async function processSuggestionJob(job: DurableJob, deps: SuggestionDeps = {}) {
  const p = JobSchema.safeParse(job.payload);
  if (!p.success) throw new Error("InvalidSuggestionJob");
  const { set_id: setId, version, run_id: runId, user_id: userId } = p.data;
  const [set] = await sql`SELECT * FROM suggestion_sets WHERE id = ${setId}::uuid`;
  if (!set || set.generating_version !== version) return; // already finished, or superseded
  const [run] = await sql`SELECT * FROM host_runs WHERE id = ${runId}::uuid`;
  if (!run || !["queued", "running"].includes(run.status as string) || run.result?.firebase) return;

  const [user] = await sql`SELECT id, firebase_uid, role, display_name FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL`;
  if (!user) return failVersion(setId, version, runId, "requester_unavailable", "This account is no longer available.");
  const actor = user as unknown as Actor;
  // The world may have changed since the request was queued: re-check it all.
  try { await assertCanGenerate(actor, set.group_id as string); }
  catch (e) { return failVersion(setId, version, runId, e instanceof HttpError ? e.code : "precondition_failed", e instanceof HttpError ? e.message : MODEL_FAILED); }

  const lease = `suggest:${job.id}:${job.attempt}`;
  const [claimed] = await sql`UPDATE host_runs SET status = 'running', attempts = attempts + 1, lease_owner = ${lease},
      lease_expires_at = now() + interval '10 minutes', started_at = coalesce(started_at, now()), model = ${suggestionModel()}
    WHERE id = ${runId}::uuid AND status IN ('queued', 'running') AND attempts < max_attempts RETURNING id`;
  if (!claimed) return failVersion(setId, version, runId, "attempts_exhausted", MODEL_FAILED);

  const previous = version > 1 && set.current_version > 0
    ? await sql`SELECT title, venue_name FROM suggestions WHERE set_id = ${setId}::uuid AND version = ${set.current_version} AND removed_at IS NULL ORDER BY position`
    : [];
  // Rule 7 and the privacy rule: this object is everything that leaves WIBEZ.
  // No chat, no member names, no planning limits — the builders accept nothing else.
  const brief: SuggestionBrief = {
    description: (set.description as string | null) ?? null,
    budgetCapCents: (set.budget_cap_cents as number | null) ?? null,
    headcount: set.headcount as number,
    dates: set.candidate_dates as string[],
    activityHint: (set.activity_hint as string | null) ?? null,
    refine: version > 1 && set.refine_prompt
      ? { prompt: set.refine_prompt as string, previous: previous.map((r) => ({ title: r.title as string, venue_name: r.venue_name as string })) }
      : null,
  };

  // ── search ──
  const provider = deps.search ?? tavilyProvider(process.env.TAVILY_API_KEY ?? "", deps.fetch);
  const queries = buildSearchQueries(brief);
  const [searchAudit] = await sql`INSERT INTO host_actions (group_id, run_id, tool, input, host_state)
    VALUES (${set.group_id}, ${runId}::uuid, 'web_search', ${JSON.stringify({ provider: provider.name, queries, max_results: SEARCH_RESULTS_PER_QUERY })}, 'dispatching') RETURNING id`;
  const found: SourceResult[] = [];
  try {
    const results = await Promise.all(queries.map(q => provider.search(q, { maxResults: SEARCH_RESULTS_PER_QUERY, timeoutMs: SEARCH_TIMEOUT_MS })));
    found.push(...results.flat());
  } catch {
    await sql`UPDATE host_actions SET host_state = 'failed', error = 'search_failed' WHERE id = ${searchAudit!.id}`;
    return failVersion(setId, version, runId, "search_failed", SEARCH_FAILED);
  }
  const unique = new Map<string, SourceResult>();
  for (const r of found) { const k = normaliseUrl(r.url); if (k && !unique.has(k)) unique.set(k, { ...r, url: k }); }
  const shown = prepareResults([...unique.values()]);
  const checkedAt = new Date();
  // Audit keeps URLs, titles and a hash of the exact text checked — enough to
  // trace any option to its source without republishing third-party pages.
  await sql`UPDATE host_actions SET host_state = 'completed', dispatched_at = now(),
    output = ${JSON.stringify({ results: shown.map((r) => ({ url: r.url, title: r.title, content_sha256: sha256(r.content) })) })}
    WHERE id = ${searchAudit!.id}`;
  if (shown.length === 0) return failVersion(setId, version, runId, "no_search_results", NO_SUPPORTED_SUGGESTIONS);

  // ── model ──
  const messages = buildSuggestionPrompt(brief, shown);
  const [modelAudit] = await sql`INSERT INTO host_actions (group_id, run_id, tool, input, host_state)
    VALUES (${set.group_id}, ${runId}::uuid, 'model_call', ${JSON.stringify({ model: suggestionModel(), prompt_sha256: sha256(JSON.stringify(messages)), result_urls: shown.map((r) => r.url), max_tokens: MODEL_MAX_TOKENS })}, 'dispatching') RETURNING id`;
  if (firebaseSuggestionProvider()) {
    // Creator-only temporary handoff. The server retains the original Tavily
    // evidence and gates the browser's raw output against those exact bytes.
    await sql`UPDATE host_runs SET result = ${JSON.stringify({ firebase: { messages, shown, checkedAt: checkedAt.toISOString(), auditId: modelAudit!.id, model: suggestionModel(), clientAttempts: 0 } })}
      WHERE id = ${runId}::uuid AND lease_owner = ${lease} AND status = 'running'`;
    return;
  }
  let raw: string; let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
  try {
    ({ content: raw, usage } = await nebiusChat(messages, { maxTokens: MODEL_MAX_TOKENS, timeoutMs: MODEL_TIMEOUT_MS, json: true, temperature: 0.2, fetch: deps.fetch }));
  } catch {
    await sql`UPDATE host_actions SET host_state = 'failed', error = 'model_failed' WHERE id = ${modelAudit!.id}`;
    return failVersion(setId, version, runId, "model_failed", MODEL_FAILED);
  }
  await finishSuggestionGeneration({ setId, version, runId, lease, shown, checkedAt, raw, budgetCapCents: brief.budgetCapCents, auditId: modelAudit!.id as string, usage });
}

async function finishSuggestionGeneration({ setId, version, runId, lease, shown, checkedAt, raw, budgetCapCents, auditId, usage }: {
  setId: string; version: number; runId: string; lease: string; shown: ReturnType<typeof prepareResults>; checkedAt: Date;
  raw: string; budgetCapCents: number | null; auditId: string; usage?: { prompt_tokens?: number; completion_tokens?: number };
}) {
  const gate = gateSuggestions({ raw, results: shown, budgetCapCents: budgetCapCents });
  await sql`UPDATE host_actions SET host_state = 'completed', dispatched_at = now(),
    output = ${JSON.stringify({ response_sha256: sha256(raw), accepted: gate.ok ? gate.suggestions.length : 0, dropped: gate.dropped, ...(gate.ok ? {} : { failure: gate.code }) })}
    WHERE id = ${auditId}`;
  await sql`UPDATE host_runs SET input_tokens = ${usage?.prompt_tokens ?? null}, output_tokens = ${usage?.completion_tokens ?? null} WHERE id = ${runId}::uuid`;
  if (!gate.ok) return failVersion(setId, version, runId, gate.code, gate.reason);

  const contentByUrl = new Map(shown.map((r) => [normaliseUrl(r.url)!, r.content]));
  await sql.begin(async (tx) => {
    const [cur] = await tx`SELECT * FROM suggestion_sets WHERE id = ${setId}::uuid FOR UPDATE`;
    if (!cur || cur.generating_version !== version) return;
    const [finished] = await tx`SELECT status FROM finish_host_run(${runId}::uuid, ${lease}, 'succeeded',
      ${JSON.stringify({ version, accepted: gate.suggestions.length, dropped: gate.dropped, neutralised: gate.suggestions.map((s) => s.neutralised) })})`;
    if (finished?.status !== "succeeded") {
      // The requester left while the model was thinking: nothing is published.
      await tx`UPDATE suggestion_sets SET generating_version = NULL, generating_since = NULL,
        status = CASE WHEN current_version = 0 THEN 'failed' ELSE status END,
        failure_reason = CASE WHEN current_version = 0 THEN 'The request was cancelled.' ELSE failure_reason END, updated_at = now()
        WHERE id = ${setId}::uuid`;
      return;
    }
    for (const s of gate.suggestions) {
      await tx`INSERT INTO suggestions (set_id, version, position, run_id, title, activity_type, venue_name, area,
          price_min_cents, price_max_cents, over_budget, availability, hours_snippet, source_url, source_title,
          source_sha256, checked_at, why_it_fits)
        VALUES (${setId}::uuid, ${version}, ${s.position}, ${runId}::uuid, ${s.title}, ${s.activity_type}, ${s.venue_name}, ${s.area},
          ${s.price_min_cents}, ${s.price_max_cents}, ${s.over_budget}, ${s.availability}, ${s.hours_snippet}, ${s.source_url}, ${s.source_title},
          ${sha256(contentByUrl.get(s.source_url) ?? "")}, ${checkedAt.toISOString()}, ${s.why_it_fits})
        ON CONFLICT (set_id, version, position) DO NOTHING`;
    }
    await tx`UPDATE suggestion_sets SET current_version = ${version}, generating_version = NULL, generating_since = NULL,
      status = CASE WHEN shared_at IS NOT NULL THEN 'shared' ELSE 'ready' END, failure_reason = NULL, last_error = NULL, updated_at = now()
      WHERE id = ${setId}::uuid`;
    // A refine of a shared set updates the one card; it never posts a second.
    if (cur.shared_message_id) {
      await tx`UPDATE dev_messages SET meta = ${JSON.stringify(cardMeta(setId, version, gate.suggestions.length))}
        WHERE id = ${cur.shared_message_id}`;
    }
  });
}

export function registerPlanSuggestionJobs(deps: SuggestionDeps = {}) {
  registerJobHandler(SUGGESTION_JOB, (job) => processSuggestionJob(job, deps));
}

/**
 * Account deletion (called from purgeAccountPrivateData). The creator's words
 * are personal data: descriptions, refine prompts and the search queries built
 * from them are removed. Unshared drafts are deleted; shared options stay as
 * group content, like a plan. In-flight runs are cancelled.
 */
export async function purgeSuggestionPersonalData(tx: Tx, userId: string) {
  await tx`DELETE FROM suggestion_sets WHERE created_by = ${userId} AND shared_at IS NULL`;
  await tx`UPDATE suggestion_sets SET description = NULL, refine_prompt = NULL, generating_version = NULL, generating_since = NULL, updated_at = now()
    WHERE created_by = ${userId}`;
  await tx`UPDATE host_actions SET input = jsonb_set(input, '{queries}', '"removed on account deletion"'::jsonb)
    WHERE tool = 'web_search' AND input ? 'queries' AND run_id IN (
      SELECT id FROM host_runs WHERE requested_by = ${userId} AND idempotency_key LIKE ${`${RUN_KEY_PREFIX}%`})`;
  await tx`UPDATE host_runs SET result = NULL WHERE requested_by = ${userId} AND status IN ('queued', 'running') AND result ? 'firebase' AND idempotency_key LIKE ${`${RUN_KEY_PREFIX}%`}`;
  await tx`UPDATE host_runs SET status = 'cancelled', error_code = 'requester_deleted'
    WHERE requested_by = ${userId} AND status IN ('queued', 'running') AND idempotency_key LIKE ${`${RUN_KEY_PREFIX}%`}`;
}



type FirebaseHandoff = {
  messages: { role: string; content: string }[]; shown: ReturnType<typeof prepareResults>; checkedAt: string;
  auditId: string; model: string; clientAttempts: number; claim?: string; claimUntil?: number;
};

export async function claimFirebaseSuggestions(actor: Actor, setId: string) {
  assertFeatureEnabled();
  const set = await visibleSet(actor, setId);
  if (set.created_by !== actor.id) return null;
  if (!firebaseSuggestionProvider() || !set.generating_version) return null;
  await assertCanGenerate(actor, set.group_id as string);
  if (await expireStale(set)) return null;
  return sql.begin(async tx => {
    const [run] = await tx`SELECT * FROM host_runs WHERE group_id = ${set.group_id} AND idempotency_key = ${runKey(setId, set.generating_version as number)} FOR UPDATE`;
    const handoff = run?.result?.firebase as FirebaseHandoff | undefined;
    if (!handoff || run?.status !== "running" || (handoff.claimUntil ?? 0) > Date.now() || handoff.clientAttempts >= 3) return null;
    const claim = randomUUID();
    const next = { ...handoff, claim, claimUntil: Date.now() + 120_000, clientAttempts: handoff.clientAttempts + 1 };
    await tx`UPDATE host_runs SET result = ${JSON.stringify({ firebase: next })} WHERE id = ${run!.id}`;
    return { version: set.generating_version as number, claim, model: handoff.model,
      system: handoff.messages.filter(m => m.role === "system").map(m => m.content).join("\n"),
      prompt: handoff.messages.filter(m => m.role !== "system").map(m => m.content).join("\n") };
  });
}

export async function submitFirebaseSuggestions(actor: Actor, setId: string, body: unknown) {
  const parsed = z.object({ version: z.number().int().positive(), claim: z.string().uuid(), raw: z.string().max(30_000).optional(), failed: z.boolean().optional() }).strict().safeParse(body);
  if (!parsed.success || (parsed.data.raw === undefined && parsed.data.failed !== true)) throw badRequest("invalid_body", "Invalid model response.");
  const set = await visibleSet(actor, setId);
  requireCreator(set, actor);
  const { version, claim, raw, failed } = parsed.data;
  if (set.generating_version !== version) return getSuggestionSet(actor, setId);
  await assertCanGenerate(actor, set.group_id as string);
  const [run] = await sql`SELECT * FROM host_runs WHERE group_id = ${set.group_id} AND idempotency_key = ${runKey(setId, version)}`;
  const handoff = run?.result?.firebase as FirebaseHandoff | undefined;
  if (!handoff || handoff.claim !== claim || (handoff.claimUntil ?? 0) < Date.now() || run?.status !== "running") throw conflict("suggestion_outdated", "This generation attempt expired. Try again.");
  if (failed) {
    await sql`UPDATE host_actions SET host_state = 'failed', error = 'firebase_model_failed' WHERE id = ${handoff.auditId}`;
    await failVersion(setId, version, run!.id as string, "firebase_model_failed", "Gemini could not complete this search. Check Firebase AI Logic, App Check and model access, then refine to retry.");
  } else {
    await finishSuggestionGeneration({ setId, version, runId: run!.id as string, lease: run!.lease_owner as string, shown: handoff.shown, checkedAt: new Date(handoff.checkedAt), raw: raw!, budgetCapCents: set.budget_cap_cents as number | null, auditId: handoff.auditId });
  }
  return getSuggestionSet(actor, setId);
}
