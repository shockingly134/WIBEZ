/**
 * The Before we book card (ranking engine and booking review plan).
 *
 *   1. start:   the host asks to book an option. The server writes the audit
 *               row first (rule 7), reads the venue's pages (its source page
 *               plus one search for its terms) and builds the prompt.
 *   2. browser: the host's browser runs booking_review on cloud Gemini through
 *               Firebase AI Logic (only_in_cloud) and posts the raw answer.
 *   3. output:  the gate in @wibez/ai keeps only verbatim quotes, computes all
 *               money in cents, and the card is posted to the group chat.
 *   4. confirm: the host's second confirm, with the total they saw, turns the
 *               option into a plan that needs booking. The card then says
 *               "Request sent", never "Booked" (rule 7).
 *
 * Reviews live in host_actions (tool "booking_review"): the row is the audit
 * and the record, so no new table is needed.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  BOOKING_REVIEW_RESPONSE_SCHEMA, BookingReviewFailedBodySchema, BookingReviewOutputBodySchema, ConfirmBookingReviewSchema,
  StartBookingReviewSchema, type BookingModelInput, type BookingReview, type BookingReviewCardMeta,
} from "@wibez/core";
import { buildBookingReviewPrompt, gateBookingReview, normaliseUrl, prepareBookingPages, type SourceResult } from "@wibez/ai";
import { sql } from "../db";
import { searchConfigured } from "../env";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { membershipOf, requireGroupWritable } from "./groups";
import { assertFeatureEnabled, chooseSuggestion, requireCreator, seededUuid, visibleSet } from "./plan-suggestions";
import {
  tavilyExtractProvider, tavilyProvider, SEARCH_TIMEOUT_MS, type PageExtractProvider, type SearchProvider,
} from "./web-search";

export const BOOKING_REVIEW_TOOL = "booking_review";
/** Per group per Singapore day: the 50% budget rule keeps most credit for judges. */
export const BOOKING_REVIEW_DAILY_CAP = 20;
/** A card older than this must be checked again before the host can confirm. */
export const BOOKING_REVIEW_FRESH_HOURS = 24;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const NOT_FOUND = () => notFound("booking_review_not_found", "No such booking check.");

export type BookingReviewDeps = { search?: SearchProvider; extract?: PageExtractProvider; fetch?: typeof fetch };

function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.output<T> {
  const p = schema.safeParse(body);
  if (!p.success) throw badRequest("invalid_body", p.error.issues.map((i) => i.message).join("; "));
  return p.data;
}

type ReviewInput = {
  actor_id: string; set_id: string; suggestion_id: string; venue_name: string; date: string | null; headcount: number;
  pages?: SourceResult[]; system?: string; prompt?: string;
};
type ReviewOutput = {
  terms: BookingReview["terms"]; money: BookingReview["money"]; dropped?: unknown; source?: string; model?: string;
  response_sha256?: string; failure_reason?: string; message_id?: string; request_id?: string;
};

async function loadReview(actor: Actor, id: string) {
  if (!z.string().uuid().safeParse(id).success) throw NOT_FOUND();
  const [row] = await sql`SELECT * FROM host_actions WHERE id = ${id}::uuid AND tool = ${BOOKING_REVIEW_TOOL}`;
  if (!row || !(await membershipOf(row.group_id as string, actor.id))) throw NOT_FOUND();
  const input = row.input as ReviewInput;
  const output = (row.output as ReviewOutput | null) ?? null;
  // Before it is posted, only the host who started it may see it.
  if (!output?.message_id && input.actor_id !== actor.id) throw NOT_FOUND();
  return { row, input, output };
}

async function present(row: Record<string, unknown>, input: ReviewInput, output: ReviewOutput | null, viewerId: string): Promise<BookingReview> {
  const [t] = await sql`SELECT count(*) FILTER (WHERE r.reaction = 'up')::int AS up, count(*) FILTER (WHERE r.reaction = 'down')::int AS down
    FROM suggestion_reactions r JOIN group_members gm ON gm.group_id = ${row.group_id as string} AND gm.user_id = r.user_id AND gm.left_at IS NULL
    WHERE r.suggestion_id = ${input.suggestion_id}::uuid`;
  const state = row.host_state as string;
  return {
    id: row.id as string, group_id: row.group_id as string, set_id: input.set_id, suggestion_id: input.suggestion_id,
    venue_name: input.venue_name, headcount: input.headcount, is_host: input.actor_id === viewerId, request_sent: !!output?.request_id,
    status: state === "completed" ? "ready" : state === "failed" ? "failed" : "awaiting_model",
    terms: output?.terms ?? [], money: output?.money ?? null,
    sources: (input.pages ?? []).map((p) => ({ url: p.url, title: p.title })),
    checked_at: new Date(row.created_at as string).toISOString(),
    failure_reason: output?.failure_reason ?? null,
    reactions: { up: (t?.up as number) ?? 0, down: (t?.down as number) ?? 0 },
  };
}

export async function getBookingReview(actor: Actor, id: string): Promise<BookingReview> {
  const { row, input, output } = await loadReview(actor, id);
  return present(row, input, output, actor.id);
}

/** Step 1. Returns exactly what the browser sends to Gemini; it cannot add anything. */
export async function startBookingReview(actor: Actor, setId: string, body: unknown, deps: BookingReviewDeps = {}): Promise<BookingModelInput> {
  assertFeatureEnabled();
  const b = parse(StartBookingReviewSchema, body);
  const set = await visibleSet(actor, setId);
  requireCreator(set, actor);
  await requireGroupWritable(set.group_id as string, actor);
  const [group] = await sql`SELECT host_enabled FROM groups WHERE id = ${set.group_id}`;
  if (!group?.host_enabled) throw forbidden("group_ai_disabled", "AI is turned off for this group.");
  if (!searchConfigured()) throw new HttpError(503, "search_not_configured", "Web search is not set up, so W can't read the venue's terms yet.");
  const [s] = await sql`SELECT * FROM suggestions WHERE id = ${b.suggestion_id}::uuid AND set_id = ${setId}::uuid
    AND version = ${set.current_version} AND removed_at IS NULL`;
  if (!s) throw notFound("suggestion_not_found", "No such option.");
  const [cap] = await sql`SELECT count(*)::int AS n FROM host_actions WHERE group_id = ${set.group_id} AND tool = ${BOOKING_REVIEW_TOOL}
    AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Singapore') AT TIME ZONE 'Asia/Singapore')`;
  if (Number(cap?.n) >= BOOKING_REVIEW_DAILY_CAP) throw new HttpError(429, "booking_review_daily_cap", "This group has checked as many venues as it can today. Try again tomorrow.");

  const windows = (set.windows as { start: string }[] | null) ?? [];
  const date = windows[0] ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore" }).format(new Date(windows[0].start)) : null;
  const venueName = s.venue_name as string;
  const base: ReviewInput = { actor_id: actor.id, set_id: setId, suggestion_id: s.id as string, venue_name: venueName, date, headcount: b.headcount };
  // Rule 7: the action is recorded before anything leaves WIBEZ.
  const [audit] = await sql`INSERT INTO host_actions (group_id, tool, input, host_state)
    VALUES (${set.group_id}, ${BOOKING_REVIEW_TOOL}, ${JSON.stringify(base)}, 'dispatching') RETURNING id`;

  const key = process.env.TAVILY_API_KEY ?? "";
  const extract = deps.extract ?? tavilyExtractProvider(key, deps.fetch);
  const search = deps.search ?? tavilyProvider(key, deps.fetch);
  const found: SourceResult[] = [];
  let budgetError: HttpError | undefined;
  const rememberBudgetError = (error: unknown) => {
    if (error instanceof HttpError && ["tavily_monthly_limit", "tavily_budget_invalid"].includes(error.code)) budgetError = error;
  };
  try {
    found.push(...await extract.extract([s.source_url as string], { timeoutMs: SEARCH_TIMEOUT_MS }));
  } catch (error) { rememberBudgetError(error); /* the search below may still find the terms */ }
  try {
    found.push(...await search.search(`${venueName} Singapore booking terms cancellation deposit`, { maxResults: 3, timeoutMs: SEARCH_TIMEOUT_MS }));
  } catch (error) { rememberBudgetError(error); /* handled by the empty check */ }
  const unique = new Map<string, SourceResult>();
  for (const r of found) { const u = normaliseUrl(r.url); if (u && !unique.has(u)) unique.set(u, { ...r, url: u }); }
  const pages = prepareBookingPages([...unique.values()]);
  if (pages.length === 0) {
    if (budgetError) {
      await sql`UPDATE host_actions SET host_state = 'failed', error = ${budgetError.code},
        output = ${JSON.stringify({ terms: [], money: null, failure_reason: budgetError.message })} WHERE id = ${audit!.id}`;
      throw budgetError;
    }
    await sql`UPDATE host_actions SET host_state = 'failed', error = 'no_pages',
      output = ${JSON.stringify({ terms: [], money: null, failure_reason: "We couldn't find this venue's terms online. Check its own page before booking." })}
      WHERE id = ${audit!.id}`;
    throw new HttpError(502, "booking_pages_not_found", "We couldn't find this venue's terms online. Check its own page before booking.");
  }
  const { system, prompt } = buildBookingReviewPrompt({ venueName, date, headcount: b.headcount }, pages);
  await sql`UPDATE host_actions SET host_state = 'awaiting_model', dispatched_at = now(),
    input = ${JSON.stringify({ ...base, pages, system, prompt, prompt_sha256: sha256(prompt) })} WHERE id = ${audit!.id}`;
  return { review_id: audit!.id as string, system, prompt, schema: BOOKING_REVIEW_RESPONSE_SCHEMA as unknown as Record<string, unknown> };
}

/** Step 3. The gate decides; the browser's answer is untrusted. */
export async function submitBookingReview(actor: Actor, id: string, body: unknown): Promise<BookingReview> {
  assertFeatureEnabled();
  const b = parse(BookingReviewOutputBodySchema, body);
  const { row, input } = await loadReview(actor, id);
  if (input.actor_id !== actor.id) throw forbidden("booking_review_host_only", "Only the person booking can do that.");
  if (row.host_state !== "awaiting_model") throw conflict("booking_review_not_waiting", "This booking check already has an answer.");
  await requireGroupWritable(row.group_id as string, actor);
  const [group] = await sql`SELECT host_enabled FROM groups WHERE id = ${row.group_id as string}`;
  if (!group?.host_enabled) throw forbidden("group_ai_disabled", "AI is turned off for this group.");

  const gate = gateBookingReview({ raw: b.raw, pages: input.pages ?? [], headcount: input.headcount });
  const meta: BookingReviewCardMeta = { card: "booking_review", review_id: id, set_id: input.set_id };
  const done = await sql.begin(async (tx) => {
    const [cur] = await tx`SELECT host_state FROM host_actions WHERE id = ${id}::uuid FOR UPDATE`;
    if (cur?.host_state !== "awaiting_model") return false;
    if (!gate.ok) {
      await tx`UPDATE host_actions SET host_state = 'failed', error = ${gate.code},
        output = ${JSON.stringify({ terms: [], money: null, failure_reason: gate.reason, source: b.source, model: b.model, response_sha256: sha256(b.raw) })}
        WHERE id = ${id}::uuid`;
      return true;
    }
    const [thread] = await tx`SELECT id FROM threads WHERE group_id = ${row.group_id as string}`;
    let messageId: string | undefined;
    if (thread) {
      const nonce = seededUuid(`booking-review-card:${id}`);
      await tx`INSERT INTO dev_messages (thread_id, author_id, body, kind, meta, client_nonce)
        VALUES (${thread.id}, ${actor.id}, ${`${actor.display_name} wants to book ${input.venue_name}. W, the AI assistant, checked the venue's terms.`}, 'host', ${JSON.stringify(meta)}, ${nonce})
        ON CONFLICT (thread_id, author_id, client_nonce) WHERE client_nonce IS NOT NULL DO NOTHING`;
      const [m] = await tx`SELECT id FROM dev_messages WHERE thread_id = ${thread.id} AND author_id = ${actor.id} AND client_nonce = ${nonce}`;
      messageId = m?.id as string | undefined;
    }
    await tx`UPDATE host_actions SET host_state = 'completed',
      output = ${JSON.stringify({ terms: gate.terms, money: gate.money, dropped: gate.dropped, source: b.source, model: b.model, response_sha256: sha256(b.raw), message_id: messageId })}
      WHERE id = ${id}::uuid`;
    return true;
  });
  if (!done) throw conflict("booking_review_not_waiting", "This booking check already has an answer.");
  return getBookingReview(actor, id);
}

/** The browser could not run the model (offline, cloud off, error): fail at once rather than leave the host waiting. */
export async function failBookingReview(actor: Actor, id: string, body: unknown): Promise<BookingReview> {
  const b = parse(BookingReviewFailedBodySchema, body);
  const { row, input } = await loadReview(actor, id);
  if (input.actor_id !== actor.id) throw forbidden("booking_review_host_only", "Only the person booking can do that.");
  await sql`UPDATE host_actions SET host_state = 'failed', error = ${b.code},
    output = ${JSON.stringify({ terms: [], money: null, failure_reason: "Couldn't check the terms. Check the venue's own page before booking." })}
    WHERE id = ${id}::uuid AND host_state = 'awaiting_model'`;
  return getBookingReview(actor, row.id as string);
}

/** Step 4. The second confirm. The total the host saw must be the total on the card. */
export async function confirmBookingReview(actor: Actor, id: string, body: unknown, now: () => number = Date.now) {
  const b = parse(ConfirmBookingReviewSchema, body);
  const { row, input, output } = await loadReview(actor, id);
  if (input.actor_id !== actor.id) throw forbidden("booking_review_host_only", "Only the person booking can do that.");
  if (row.host_state !== "completed" || !output) throw conflict("booking_review_not_ready", "Check the venue's terms before sending a booking request.");
  if (now() - new Date(row.created_at as string).getTime() > BOOKING_REVIEW_FRESH_HOURS * 3_600_000)
    throw conflict("booking_review_stale", "These terms were checked more than a day ago. Check them again.");
  if (b.headcount !== input.headcount) throw conflict("booking_review_headcount_changed", "The headcount changed since the terms were checked. Check them again.");
  const total = output.money?.group_total_cents ?? null;
  if (b.acknowledged_total_cents !== total) throw conflict("booking_review_total_changed", "The total changed. Read the card again before confirming.");
  if (output.request_id) {
    const [plan] = await sql`SELECT * FROM activity_requests WHERE id = ${output.request_id}`;
    return { review: await present(row, input, output, actor.id), request: plan! };
  }
  const { request } = await chooseSuggestion(actor, input.set_id, {
    suggestion_id: input.suggestion_id, windows: b.windows, headcount: b.headcount, needs_booking: true,
  });
  const next = { ...output, request_id: request.id as string };
  await sql`UPDATE host_actions SET request_id = ${request.id as string}, output = ${JSON.stringify(next)} WHERE id = ${id}::uuid`;
  return { review: await present(row, input, next, actor.id), request };
}
