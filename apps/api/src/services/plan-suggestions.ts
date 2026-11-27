/**
 * "Ask W for options" — docs/PLAN-SUGGESTIONS.md.
 *
 * The API authorises and queues; the worker searches, the creator runs Firebase AI Logic, and the API runs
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
  SUGGESTION_MAX_REFINEMENTS, BrowserModelSuggestionsSchema, ModelOutputBodySchema,
  ModelFailedBodySchema, SUGGESTIONS_RESPONSE_SCHEMA, type SuggestionCardMeta,
} from "@wibez/core";
import {
  buildSearchQueries, buildSuggestionPrompt, gateSuggestions, normaliseUrl, prepareResults,
  NO_SUPPORTED_SUGGESTIONS, type SourceResult, type SuggestionBrief,
} from "@wibez/ai";
import { sql } from "../db";
import { planSuggestionsEnabled, planSuggestionsGroupDailyCap, searchConfigured } from "../env";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { admitModelRequest } from "./assistant";
import { membershipOf, requireGroupWritable, requireMember } from "./groups";
import { registerJobHandler, type DurableJob } from "./jobs";
import { castPlanVote, createPlanForGroup } from "../routes/requests";
import { tavilyProvider, SEARCH_RESULTS_PER_QUERY, SEARCH_TIMEOUT_MS, type SearchProvider } from "./web-search";

export const SUGGESTION_JOB = "plan_suggestions.generate";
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
    "the location: Singapore", "Tavily search", "Google Gemini via Firebase AI Logic (or on this device)",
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
    is_creator: isCreator, needs_model: isCreator && set.generating_stage === "awaiting_model", sent_to_providers: sentToProviders(set),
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
    needs_model: st.created_by === actor.id && st.generating_stage === "awaiting_model",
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
      (group_id, created_by, client_nonce, status, generating_version, generating_stage, generating_since, description,
       budget_cap_cents, headcount, windows, candidate_dates, activity_hint)
      VALUES (${groupId}::uuid, ${actor.id}, ${b.client_nonce ?? null}, 'generating', 1, 'searching', now(), ${b.description || null},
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
      generating_stage = 'searching', generating_since = now(), last_error = NULL,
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
  if (!z.string().uuid().safeParse(suggestionId).success) throw notFound("suggestion_not_found", "No such option.");
  await sql.begin(async tx => {
    const [cur] = await tx`SELECT * FROM suggestion_sets WHERE id = ${setId}::uuid FOR UPDATE`;
    if (!cur) throw NOT_FOUND();
    if (cur.status === "chosen") throw conflict("suggestion_already_chosen", "An option has already been turned into a plan.");
    if (cur.generating_version) throw conflict("suggestions_not_ready", "Wait for this version to finish before removing options.");
    if (cur.shared_at) throw conflict("suggestions_already_shared", "Options can only be removed before you share them.");
    const [row] = await tx`UPDATE suggestions SET removed_at = coalesce(removed_at, now())
      WHERE id = ${suggestionId}::uuid AND set_id = ${setId}::uuid AND version = ${cur.current_version} RETURNING id`;
    if (!row) throw notFound("suggestion_not_found", "No such option.");
  });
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
  const initial = await visibleSet(actor, setId);
  requireCreator(initial, actor);
  const request = await sql.begin(async tx => {
    // Follow the same identity -> membership -> group -> set lock order as
    // model completion. No plan/vote may survive a failed choice transaction.
    const [live] = await tx`SELECT id FROM users WHERE id = ${actor.id} AND deleted_at IS NULL FOR SHARE`;
    const [member] = await tx`SELECT user_id FROM group_members WHERE group_id = ${initial.group_id} AND user_id = ${actor.id} AND left_at IS NULL FOR SHARE`;
    if (!live || !member) throw NOT_FOUND();
    const [group] = await tx`SELECT archived_at FROM groups WHERE id = ${initial.group_id} FOR SHARE`;
    if (group?.archived_at) throw forbidden("group_archived", "This group is archived and read-only");
    const [set] = await tx`SELECT * FROM suggestion_sets WHERE id = ${setId}::uuid FOR UPDATE`;
    if (!set) throw NOT_FOUND();
    if (set.status === "chosen") {
      if (set.chosen_suggestion_id === b.suggestion_id && set.request_id) {
        const [plan] = await tx`SELECT * FROM activity_requests WHERE id = ${set.request_id}`;
        return plan!;
      }
      throw conflict("suggestion_already_chosen", "An option has already been turned into a plan.");
    }
    if (!["ready", "shared"].includes(set.status as string) || set.generating_version)
      throw conflict("suggestions_not_ready", "These options aren't ready yet.");
    const [s] = await tx`SELECT * FROM suggestions WHERE id = ${b.suggestion_id}::uuid AND set_id = ${setId}::uuid
      AND version = ${set.current_version} AND removed_at IS NULL`;
    if (!s) throw notFound("suggestion_not_found", "No such option.");
    const [audit] = await tx`INSERT INTO host_actions (group_id, tool, input, host_state)
      VALUES (${set.group_id}, 'plan_from_suggestion', ${JSON.stringify({ actor_id: actor.id, set_id: setId, suggestion_id: s.id })}, 'approved') RETURNING id`;
    const { request: plan } = await createPlanForGroup(actor, set.group_id as string, {
      activity_type: s.activity_type, title: s.title,
      description: `Suggested by W, the AI assistant. Source: ${s.source_url}`,
      preferred_windows: b.windows, headcount_requested: b.headcount,
      ...(set.budget_cap_cents !== null ? { budget_per_head_cents: set.budget_cap_cents } : {}),
      venue_preference: s.venue_name, needs_booking: b.needs_booking,
      client_intent_id: seededUuid(`suggestion-choice:${setId}`),
    }, "host", tx);
    await castPlanVote(actor, plan.id as string, { vote: "in", window_prefs: b.windows.map((_, i) => i), plan_version: plan.version }, tx);
    await tx`UPDATE suggestion_sets SET status = 'chosen', request_id = ${plan.id as string}, chosen_suggestion_id = ${s.id}, updated_at = now() WHERE id = ${setId}::uuid`;
    await tx`UPDATE host_actions SET request_id = ${plan.id as string}, output = ${JSON.stringify({ request_id: plan.id as string })}, host_state = 'completed', dispatched_at = now() WHERE id = ${audit!.id}`;
    const [saved] = await tx`SELECT * FROM activity_requests WHERE id = ${plan.id as string}`;
    return saved!;
  });
  return { set: await getSuggestionSet(actor, setId), request };
}

// ── the worker ───────────────────────────────────────────────────────────────

/** Ends a version that produced nothing. The previous version, if any, stays shown. */
async function failVersionInTx(tx: Tx, setId: string, version: number, runId: string | undefined, code: string, reason: string) {
  const changed = await tx`UPDATE suggestion_sets SET
      status = CASE WHEN current_version = 0 THEN 'failed' ELSE status END,
      failure_reason = CASE WHEN current_version = 0 THEN ${reason} ELSE failure_reason END,
      last_error = CASE WHEN current_version = 0 THEN NULL ELSE ${reason} END,
      generating_version = NULL, generating_stage = NULL, generating_since = NULL, updated_at = now()
    WHERE id = ${setId}::uuid AND generating_version = ${version} RETURNING id`;
  if (!changed.length || !runId) return;
  await tx`UPDATE host_runs SET status = (CASE WHEN status = 'queued' THEN 'cancelled' ELSE 'failed' END)::host_run_status,
      error_code = ${code}, error_message = ${reason}, result = NULL
    WHERE id = ${runId}::uuid AND status IN ('queued', 'running')`;
  await tx`UPDATE host_actions SET host_state = 'failed', error = ${code}
    WHERE run_id = ${runId}::uuid AND host_state = 'dispatching'`;
  await tx`DELETE FROM suggestion_run_sources WHERE run_id = ${runId}::uuid`;
}
async function failVersion(setId: string, version: number, runId: string | undefined, code: string, reason: string) {
  await sql.begin(tx => failVersionInTx(tx, setId, version, runId, code, reason));
}

export type SuggestionDeps = { fetch?: typeof fetch; search?: SearchProvider };

const JobSchema = z.object({ set_id: z.string().uuid(), version: z.number().int().positive(), run_id: z.string().uuid(), user_id: z.string().uuid() });

export async function processSuggestionJob(job: DurableJob, deps: SuggestionDeps = {}) {
  const p = JobSchema.safeParse(job.payload);
  if (!p.success) throw new Error("InvalidSuggestionJob");
  const { set_id: setId, version, run_id: runId, user_id: userId } = p.data;
  const [set] = await sql`SELECT * FROM suggestion_sets WHERE id = ${setId}::uuid`;
  if (!set || set.generating_version !== version || set.generating_stage !== "searching") return; // already finished, or superseded
  const [run] = await sql`SELECT * FROM host_runs WHERE id = ${runId}::uuid`;
  if (!run || !["queued", "running"].includes(run.status as string)) return;

  const [user] = await sql`SELECT id, firebase_uid, role, display_name FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL`;
  if (!user) return failVersion(setId, version, runId, "requester_unavailable", "This account is no longer available.");
  const actor = user as unknown as Actor;
  // The world may have changed since the request was queued: re-check it all.
  try { await assertCanGenerate(actor, set.group_id as string); }
  catch (e) { return failVersion(setId, version, runId, e instanceof HttpError ? e.code : "precondition_failed", e instanceof HttpError ? e.message : MODEL_FAILED); }

  const lease = `suggest:${job.id}:${job.attempt}`;
  const [claimed] = await sql`UPDATE host_runs SET status = 'running', attempts = attempts + 1, lease_owner = ${lease},
      lease_expires_at = now() + interval '10 minutes', started_at = coalesce(started_at, now())
    WHERE id = ${runId}::uuid AND status IN ('queued', 'running') AND attempts < max_attempts
      AND (status = 'queued' OR lease_expires_at < now()) RETURNING id`;
  if (!claimed) return; // another worker already owns this run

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
  } catch (error) {
    const budgetError = error instanceof HttpError && ["tavily_monthly_limit", "tavily_budget_invalid"].includes(error.code);
    const code = budgetError ? error.code : "search_failed";
    await sql`UPDATE host_actions SET host_state = 'failed', error = ${code} WHERE id = ${searchAudit!.id}`;
    return failVersion(setId, version, runId, code, budgetError ? error.message : SEARCH_FAILED);
  }
  const unique = new Map<string, SourceResult>();
  for (const r of found) { const k = normaliseUrl(r.url); if (k && !unique.has(k)) unique.set(k, { ...r, url: k }); }
  const shown = prepareResults([...unique.values()]);
  // Audit keeps URLs, titles and a hash of the exact text checked — enough to
  // trace any option to its source without republishing third-party pages.
  await sql`UPDATE host_actions SET host_state = 'completed', dispatched_at = now(),
    output = ${JSON.stringify({ results: shown.map((r) => ({ url: r.url, title: r.title, content_sha256: sha256(r.content) })) })}
    WHERE id = ${searchAudit!.id}`;
  if (shown.length === 0) return failVersion(setId, version, runId, "no_search_results", NO_SUPPORTED_SUGGESTIONS);

  // Persist evidence and audit before handing the lease to the browser.
  const messages = browserPrompt(brief, shown);
  await sql.begin(async tx => {
    // Lock identity/membership before the set, matching departure/account deletion.
    const [live] = await tx`SELECT id FROM users WHERE id = ${userId}::uuid AND deleted_at IS NULL FOR SHARE`;
    const [member] = await tx`SELECT user_id FROM group_members WHERE group_id = ${set.group_id} AND user_id = ${userId}::uuid AND left_at IS NULL FOR SHARE`;
    const [group] = await tx`SELECT host_enabled, archived_at FROM groups WHERE id = ${set.group_id} FOR SHARE`;
    if (!live || !member || !group?.host_enabled || group.archived_at || !planSuggestionsEnabled()) {
      await failVersionInTx(tx, setId, version, runId, "request_cancelled", "This request is no longer active.");
      return;
    }
    const [cur] = await tx`SELECT generating_version, generating_stage FROM suggestion_sets WHERE id = ${setId}::uuid FOR UPDATE`;
    if (!cur || cur.generating_version !== version || cur.generating_stage !== 'searching') return;
    const [owned] = await tx`SELECT id FROM host_runs WHERE id = ${runId}::uuid AND status = 'running'
      AND lease_owner = ${lease} AND lease_expires_at > now() FOR UPDATE`;
    if (!owned) return;
    for (const [position, r] of shown.entries()) await tx`INSERT INTO suggestion_run_sources (run_id, position, url, title, content)
      VALUES (${runId}::uuid, ${position}, ${r.url}, ${r.title}, ${r.content})`;
    await tx`INSERT INTO host_actions (group_id, run_id, tool, input, host_state)
      VALUES (${set.group_id}, ${runId}::uuid, 'model_call',
        ${JSON.stringify({ provider: "firebase-ai-logic", prompt_sha256: sha256(JSON.stringify(messages)), result_urls: shown.map(r => r.url) })}, 'dispatching')`;
    await tx`UPDATE host_runs SET lease_owner = ${clientLease(setId, version)}, lease_expires_at = now() + interval '15 minutes'
      WHERE id = ${runId}::uuid`;
    await tx`UPDATE suggestion_sets SET generating_stage = 'awaiting_model', generating_since = now(), updated_at = now() WHERE id = ${setId}::uuid`;
  });
}

const clientLease = (id: string, version: number) => `client:${id}:${version}`;

function browserPrompt(brief: SuggestionBrief, sources: SourceResult[]) {
  const messages = buildSuggestionPrompt(brief, sources);
  // The browser wire schema uses strings instead of nullable numeric values.
  const system = messages[0]!.content + ' For this response, all fields are required strings. Prices must be plain decimal SGD strings (for example "5.50"), or "" when not stated. Use "" instead of null for area and hours_snippet. Follow the supplied response schema.';
  return { system, prompt: messages[1]!.content };
}

async function briefForSet(tx: Tx, set: Record<string, unknown>): Promise<SuggestionBrief> {
  const previous = (set.generating_version as number) > 1 && (set.current_version as number) > 0
    ? await tx`SELECT title, venue_name FROM suggestions WHERE set_id = ${set.id as string}::uuid AND version = ${set.current_version as number} AND removed_at IS NULL ORDER BY position` : [];
  return {
    description: set.description as string | null, budgetCapCents: set.budget_cap_cents as number | null,
    headcount: set.headcount as number, dates: set.candidate_dates as string[], activityHint: set.activity_hint as string | null,
    refine: set.refine_prompt ? { prompt: set.refine_prompt as string, previous: previous.map(r => ({title: r.title as string, venue_name: r.venue_name as string})) } : null,
  };
}

/** Serialise completion on the set. Membership locks prevent publishing after departure. */
async function withModelHandoff<T>(actor: Actor, id: string, version: number | undefined,
  action: (tx: Tx, set: postgres.Row, runId: string, sources: SourceResult[]) => Promise<T>) {
  assertFeatureEnabled();
  const initial = await visibleSet(actor, id);
  if (initial.created_by !== actor.id) throw NOT_FOUND();
  await expireStale(initial);
  return sql.begin(async tx => {
    const [live] = await tx`SELECT id FROM users WHERE id = ${actor.id} AND deleted_at IS NULL FOR SHARE`;
    const [member] = await tx`SELECT user_id FROM group_members WHERE group_id = ${initial.group_id} AND user_id = ${actor.id} AND left_at IS NULL FOR SHARE`;
    if (!live || !member) throw NOT_FOUND();
    const [group] = await tx`SELECT host_enabled, archived_at FROM groups WHERE id = ${initial.group_id} FOR SHARE`;
    if (group?.archived_at) throw forbidden("group_archived", "This group is archived and read-only");
    if (!group?.host_enabled) throw forbidden("group_ai_disabled", "AI is turned off for this group.");
    assertFeatureEnabled();
    const [set] = await tx`SELECT * FROM suggestion_sets WHERE id = ${id}::uuid FOR UPDATE`;
    if (!set || set.created_by !== actor.id) throw NOT_FOUND();
    if (set.generating_stage !== 'awaiting_model' || !set.generating_version || (version !== undefined && version !== set.generating_version))
      throw conflict("suggestion_model_not_pending", "This version is no longer waiting for an answer. Reload the options.");
    const [run] = await tx`SELECT id FROM host_runs WHERE group_id = ${set.group_id}
      AND idempotency_key = ${runKey(id, set.generating_version as number)} AND status = 'running'
      AND lease_owner = ${clientLease(id, set.generating_version as number)} AND lease_expires_at > now() FOR UPDATE`;
    if (!run) throw conflict("suggestion_model_not_pending", "This model run has expired or finished.");
    const rows = await tx`SELECT url, title, content FROM suggestion_run_sources WHERE run_id = ${run.id} ORDER BY position`;
    return action(tx, set, run.id as string, rows as unknown as SourceResult[]);
  });
}

export async function getModelInput(actor: Actor, id: string) {
  return withModelHandoff(actor, id, undefined, async (tx, set, _runId, sources) => ({
    version: set.generating_version as number, ...browserPrompt(await briefForSet(tx, set), sources), schema: SUGGESTIONS_RESPONSE_SCHEMA,
  }));
}

/** Convert the browser's bounded string prices before the existing numeric gate. */
function normaliseBrowserOutput(raw: string): string {
  let value: unknown;
  try { value = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch { return ""; }
  const parsed = BrowserModelSuggestionsSchema.safeParse(value);
  if (!parsed.success) return ""; // the truth gate reports malformed_output
  const price = (s: string) => {
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(s)) return null;
    const [whole, fraction = ""] = s.split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return cents <= 10_000_000 ? cents / 100 : null;
  };
  return JSON.stringify({ suggestions: parsed.data.suggestions.map(s => {
    const min = price(s.price_min_sgd), max = price(s.price_max_sgd);
    const invalid = (s.price_min_sgd !== "" && min === null) || (s.price_max_sgd !== "" && max === null);
    return {...s, price_min_sgd: invalid ? null : min, price_max_sgd: invalid ? null : max,
      area: s.area || null, hours_snippet: s.hours_snippet || null};
  }) });
}

export async function submitModelOutput(actor: Actor, setId: string, body: unknown) {
  const b = parse(ModelOutputBodySchema, body);
  await withModelHandoff(actor, setId, b.version, async (tx, cur, runId, shown) => {
    await completeModelOutput(tx, cur, runId, shown, b.raw, normaliseBrowserOutput(b.raw), b.source, b.model);
  });
  return getSuggestionSet(actor, setId);
}

/** Both browser protocols finish through the same locked evidence gate. */
async function completeModelOutput(tx: Tx, cur: postgres.Row, runId: string, shown: SourceResult[],
  raw: string, rawForGate: string, source: "ON_DEVICE" | "IN_CLOUD" | null, model: string) {
  const setId = cur.id as string;
  const version = cur.generating_version as number;
  const gate = gateSuggestions({ raw: rawForGate, results: shown, budgetCapCents: cur.budget_cap_cents as number | null });
  await tx`UPDATE host_actions SET host_state = 'completed', dispatched_at = now(),
    output = ${JSON.stringify({ response_sha256: sha256(raw), source: source, model: model, client_reported: true,
      accepted: gate.ok ? gate.suggestions.length : 0, dropped: gate.dropped, ...(gate.ok ? {} : { failure: gate.code }) })}
    WHERE run_id = ${runId}::uuid AND tool = 'model_call' AND host_state = 'dispatching'`;
  await tx`UPDATE host_runs SET model = ${`firebase-ai-logic:${model}`} WHERE id = ${runId}::uuid`;
  if (!gate.ok) return failVersionInTx(tx, setId, version, runId, gate.code, gate.reason);
  await publishVersion(tx, cur, runId, shown, gate);
}

export async function failModel(actor: Actor, id: string, body: unknown) {
  const b = parse(ModelFailedBodySchema, body);
  await withModelHandoff(actor, id, b.version, (tx, set, runId) =>
    failVersionInTx(tx, id, b.version, runId, b.code, MODEL_FAILED));
  return getSuggestionSet(actor, id);
}

async function publishVersion(tx: Tx, cur: postgres.Row, runId: string, shown: SourceResult[],
  gate: Extract<ReturnType<typeof gateSuggestions>, {ok: true}>) {
  const setId = cur.id as string;
  const version = cur.generating_version as number;
  const checkedAt = new Date();
  const contentByUrl = new Map(shown.map(r => [normaliseUrl(r.url)!, r.content]));
  const [finished] = await tx`SELECT status FROM finish_host_run(${runId}::uuid, ${clientLease(setId, version)}, 'succeeded',
    ${JSON.stringify({version, accepted: gate.suggestions.length, dropped: gate.dropped, neutralised: gate.suggestions.map(s => s.neutralised)})})`;
  if (finished?.status !== 'succeeded') throw conflict("suggestion_model_not_pending", "This request is no longer active.");
  for (const s of gate.suggestions) {
    await tx`INSERT INTO suggestions (set_id, version, position, run_id, title, activity_type, venue_name, area,
        price_min_cents, price_max_cents, over_budget, availability, hours_snippet, source_url, source_title,
        source_sha256, checked_at, why_it_fits)
      VALUES (${setId}::uuid, ${version}, ${s.position}, ${runId}::uuid, ${s.title}, ${s.activity_type}, ${s.venue_name}, ${s.area},
        ${s.price_min_cents}, ${s.price_max_cents}, ${s.over_budget}, ${s.availability}, ${s.hours_snippet}, ${s.source_url}, ${s.source_title},
        ${sha256(contentByUrl.get(s.source_url) ?? "")}, ${checkedAt.toISOString()}, ${s.why_it_fits})
      ON CONFLICT (set_id, version, position) DO NOTHING`;
  }
  await tx`UPDATE suggestion_sets SET current_version = ${version}, generating_version = NULL, generating_stage = NULL, generating_since = NULL,
    status = CASE WHEN shared_at IS NOT NULL THEN 'shared' ELSE 'ready' END, failure_reason = NULL, last_error = NULL, updated_at = now()
    WHERE id = ${setId}::uuid`;
  // A refine of a shared set updates the one card; it never posts a second.
  if (cur.shared_message_id) {
    await tx`UPDATE dev_messages SET meta = ${JSON.stringify(cardMeta(setId, version, gate.suggestions.length))}
      WHERE id = ${cur.shared_message_id}`;
  }
  await tx`DELETE FROM suggestion_run_sources WHERE run_id = ${runId}::uuid`;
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
  await tx`DELETE FROM suggestion_run_sources WHERE run_id IN (SELECT id FROM host_runs WHERE requested_by = ${userId})`;
  await tx`DELETE FROM suggestion_sets WHERE created_by = ${userId} AND shared_at IS NULL`;
  await tx`UPDATE suggestion_sets SET description = NULL, refine_prompt = NULL, generating_version = NULL, generating_stage = NULL, generating_since = NULL, updated_at = now()
    WHERE created_by = ${userId}`;
  await tx`UPDATE host_actions SET input = jsonb_set(input, '{queries}', '"removed on account deletion"'::jsonb)
    WHERE tool = 'web_search' AND input ? 'queries' AND run_id IN (
      SELECT id FROM host_runs WHERE requested_by = ${userId} AND idempotency_key LIKE ${`${RUN_KEY_PREFIX}%`})`;
  await tx`UPDATE host_runs SET status = 'cancelled', error_code = 'requester_deleted', result = NULL
    WHERE requested_by = ${userId} AND status IN ('queued', 'running') AND idempotency_key LIKE ${`${RUN_KEY_PREFIX}%`}`;
}


/** Compatibility with the browser screens merged on main. No server inference. */
export async function claimFirebaseSuggestions(actor: Actor, setId: string) {
  try {
    return await withModelHandoff(actor, setId, undefined, async (tx, set, runId, sources) => {
      const [run] = await tx`SELECT result FROM host_runs WHERE id = ${runId}::uuid`;
      const prior = run?.result?.firebase as {claimUntil?:number;clientAttempts?:number} | undefined;
      if ((prior?.claimUntil ?? 0) > Date.now() || (prior?.clientAttempts ?? 0) >= 3) return null;
      const claim = randomUUID();
      const model = (process.env.FIREBASE_SUGGESTION_MODEL ?? 'gemini-3.5-flash-lite').slice(0,80);
      await tx`UPDATE host_runs SET result = ${JSON.stringify({firebase:{claim,claimUntil:Date.now()+120_000,clientAttempts:(prior?.clientAttempts??0)+1,model}})} WHERE id = ${runId}::uuid`;
      const messages = buildSuggestionPrompt(await briefForSet(tx,set),sources);
      const input = {system:messages[0]!.content,prompt:messages[1]!.content};
      // This protocol uses numeric output, so audit the prompt actually served.
      await tx`UPDATE host_actions SET input = input || ${JSON.stringify({prompt_sha256:sha256(JSON.stringify(input)),prompt_protocol:'numeric'})}::jsonb
        WHERE run_id = ${runId}::uuid AND tool = 'model_call' AND host_state = 'dispatching'`;
      return {version:set.generating_version as number,claim,model,...input};
    });
  } catch(error) {
    if(error instanceof HttpError && error.code === 'suggestion_model_not_pending') return null;
    throw error;
  }
}

export async function submitFirebaseSuggestions(actor: Actor, setId: string, body: unknown) {
  const b = parse(z.object({version:z.number().int().positive(),claim:z.string().uuid(),raw:z.string().max(30_000).optional(),failed:z.boolean().optional()}).strict(),body);
  if(b.raw === undefined && b.failed !== true) throw badRequest('invalid_body','Invalid model response.');
  try {
    await withModelHandoff(actor,setId,b.version,async(tx,set,runId,sources)=>{
      const [run] = await tx`SELECT result FROM host_runs WHERE id = ${runId}::uuid`;
      const claim = run?.result?.firebase as {claim?:string;claimUntil?:number;model?:string} | undefined;
      if(!claim || claim.claim !== b.claim || (claim.claimUntil??0) <= Date.now())
        throw conflict('suggestion_outdated','This generation attempt expired. Try again.');
      if(b.failed) {
        await failVersionInTx(tx,setId,b.version,runId,'firebase_model_failed','Gemini could not complete this search. Check Firebase AI Logic, App Check and model access, then refine to retry.');
      } else {
        // The main frontend uses the existing numeric nullable Gemini schema.
        // It does not report inferenceSource, so do not invent a location label.
        await completeModelOutput(tx,set,runId,sources,b.raw!,b.raw!,null,claim.model!);
      }
    });
  } catch(error) {
    if(error instanceof HttpError && error.code === 'suggestion_model_not_pending')
      throw conflict('suggestion_outdated','This generation attempt expired. Reload the options.');
    throw error;
  }
  return getSuggestionSet(actor,setId);
}
