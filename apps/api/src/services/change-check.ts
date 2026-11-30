/**
 * AI advice on a change request (docs/PLAN-LIFECYCLE.md, "Change suggestions").
 *
 * The request is `awaiting_admin` from the moment it is sent. Nothing in this
 * file touches its status, the quote or the plan: advice is attached beside it
 * for the admin, and a check that fails, stalls or never runs changes nothing.
 *
 * The organiser's browser runs the models; the server fetches the public pages,
 * builds the cloud input and checks every quote against what it fetched.
 */
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  CHANGE_CHECK_RESPONSE_SCHEMA, CHANGE_DEVICE_REASON_MAX, ChangeCheckFailedSchema, ChangeCheckSubmitSchema,
  DeviceCheckSchema, safeAdviceText, type ChangeAdvice, type ChangeCheckModelInput, type ChangeCitation,
} from "@wibez/core";
import {
  buildChangeCheckPrompt, changePlanFacts, gateChangeCheck, prepareQuoteEvidence,
  type QuoteEvidence, type SourceResult,
} from "@wibez/ai";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { planSuggestionsEnabled, searchConfigured } from "../env";
import { HttpError, badRequest, conflict, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { requireGroupWritable, requireMember } from "./groups";
import { CHANGE_CHECK_DAILY_LIMIT, todayStartSingapore } from "./usage-limits";
import { SEARCH_TIMEOUT_MS, tavilyExtractProvider, tavilyProvider } from "./web-search";

type Row = Record<string, any>;
const iso = (value: string | Date | null) => (value === null ? null : new Date(value).toISOString());
const missing = () => notFound("suggestion_not_found", "No such change request");
const unavailable = () => conflict("change_check_unavailable", "W can't check this one. The admin has your request and decides it.");
const outdated = () => conflict("change_check_outdated", "This check is no longer needed.");

/** W on for the service and for the group. Off means no advice, nothing else. */
export async function adviceAllowed(groupId: string, db: DatabaseSql = sql) {
  if (!planSuggestionsEnabled()) return false;
  const [group] = await db`SELECT host_enabled FROM groups WHERE id=${groupId}`;
  return !!group?.host_enabled;
}

/** Part of the submit transaction. */
export async function createAdvice(tx: DatabaseSql, suggestionId: string, groupId: string) {
  const state = (await adviceAllowed(groupId, tx)) ? "pending" : "off";
  await tx`INSERT INTO plan_change_advice(suggestion_id,state) VALUES(${suggestionId}::uuid,${state})`;
  return state === "pending";
}

function adviceDto(row: Row): ChangeAdvice {
  return {
    suggestion_id: row.suggestion_id, state: row.state, error: row.error, reason: row.reason, citations: row.citations,
    sources: ((row.evidence ?? []) as QuoteEvidence[]).map((page) => ({ url: page.url, title: page.title })),
    checked_at: iso(row.checked_at), device_verdict: row.device_verdict, device_reason: row.device_reason,
    created_at: iso(row.created_at)!,
  };
}

/** For the admin console only. The organiser's routes never include this. */
export async function planAdvice(planId: string): Promise<ChangeAdvice[]> {
  const rows = await sql`SELECT a.* FROM plan_change_advice a JOIN plan_change_suggestions s ON s.id=a.suggestion_id
    WHERE s.request_id=${planId}::uuid ORDER BY a.created_at DESC`;
  return rows.map(adviceDto);
}

/** Only the organiser who sent the request, while still the organiser. Everyone else is told it does not exist. */
async function ownedAdvice(suggestionId: string, actor: Actor) {
  if (!z.string().uuid().safeParse(suggestionId).success) throw missing();
  const [row] = await sql`SELECT a.*, s.status AS suggestion_status, s.author_id, s.request_id, s.note, s.base,
      s.proposed_window, s.proposed_headcount, p.group_id, p.organiser_id, p.created_by, p.venue_preference, p.activity_type
    FROM plan_change_suggestions s JOIN plan_change_advice a ON a.suggestion_id=s.id
    JOIN activity_requests p ON p.id=s.request_id WHERE s.id=${suggestionId}::uuid`;
  if (!row || row.author_id !== actor.id || (row.organiser_id ?? row.created_by) !== actor.id) throw missing();
  await requireMember(row.group_id as string, actor);
  await requireGroupWritable(row.group_id as string, actor);
  return row;
}

const planFacts = (row: Row) => changePlanFacts({
  venue_name: row.venue_preference, activity_type: row.activity_type,
  chosen_window: row.base.chosen_window, headcount: row.base.headcount,
});

/** Ends a check that has not answered yet. A finished one is left alone. */
async function giveUp(suggestionId: string, state: "off" | "unavailable", error: string) {
  await sql`UPDATE plan_change_advice SET state=${state}, error=${error}, updated_at=now()
    WHERE suggestion_id=${suggestionId}::uuid AND state='pending'`;
  await sql`UPDATE host_actions SET host_state='failed', error=${error}
    WHERE tool='change_check' AND input->>'suggestion_id'=${suggestionId} AND host_state <> 'completed'`;
}

async function requireOpenCheck(row: Row) {
  if (row.suggestion_status === "awaiting_admin" && row.state === "off") throw unavailable();
  if (row.suggestion_status !== "awaiting_admin" || row.state !== "pending") {
    throw conflict("change_check_not_ready", "There is nothing to check for this request.");
  }
  if (!(await adviceAllowed(row.group_id as string))) {
    await giveUp(row.suggestion_id as string, "off", "ai_off");
    throw unavailable();
  }
}

/** One retrieval per request, within the organiser's daily allowance. The search query never carries their words. */
async function fetchEvidence(row: Row, actor: Actor) {
  const suggestionId = row.suggestion_id as string;
  const claim = randomUUID();
  const claimed = await sql.begin(async (tx) => {
    // The account lock makes the daily count safe against parallel checks.
    await tx`SELECT id FROM users WHERE id=${actor.id} FOR UPDATE`;
    const [used] = await tx`SELECT count(*)::int AS n FROM plan_change_advice a
      JOIN plan_change_suggestions s ON s.id=a.suggestion_id
      WHERE s.author_id=${actor.id} AND a.claimed_at >= ${todayStartSingapore().toISOString()}::timestamptz AND a.suggestion_id <> ${suggestionId}::uuid`;
    if (used!.n >= CHANGE_CHECK_DAILY_LIMIT) return "limit" as const;
    const [mine] = await tx`UPDATE plan_change_advice SET claim=${claim}::uuid, claimed_at=now(), updated_at=now()
      WHERE suggestion_id=${suggestionId}::uuid AND state='pending' AND evidence IS NULL
        AND (claim IS NULL OR claimed_at < now() - interval '2 minutes') RETURNING suggestion_id`;
    return mine ? ("ok" as const) : ("busy" as const);
  });
  if (claimed === "limit") { await giveUp(suggestionId, "unavailable", "daily_limit"); throw unavailable(); }
  if (claimed === "busy") throw conflict("change_check_not_ready", "W is already checking this request.");

  await sql`INSERT INTO host_actions(group_id,request_id,tool,input,host_state,dispatched_at)
    VALUES(${row.group_id},${row.request_id},'change_check',${JSON.stringify({ suggestion_id: suggestionId, actor_id: actor.id })},'dispatching',now())`;

  if (!searchConfigured()) { await giveUp(suggestionId, "unavailable", "search_not_configured"); throw unavailable(); }
  const key = process.env.TAVILY_API_KEY ?? "";
  const [chosen] = await sql`SELECT s.source_url FROM suggestion_sets ss JOIN suggestions s ON s.id=ss.chosen_suggestion_id
    WHERE ss.request_id=${row.request_id} LIMIT 1`;
  let found: SourceResult[] = [];
  let failure = "no_evidence";
  const note = (error: unknown) => { if (error instanceof HttpError) failure = error.code; };
  // Both adapters reserve Tavily credits before they call out.
  if (chosen?.source_url) {
    try { found = await tavilyExtractProvider(key).extract([chosen.source_url as string], { timeoutMs: SEARCH_TIMEOUT_MS }); }
    catch (error) { note(error); }
  }
  if (!found.length) {
    try {
      found = await tavilyProvider(key).search(`${row.venue_preference ?? ""} ${row.activity_type} Singapore opening hours booking capacity rules`.trim(),
        { maxResults: 4, timeoutMs: SEARCH_TIMEOUT_MS });
    } catch (error) { note(error); }
  }
  const evidence = prepareQuoteEvidence(found);
  // Without a page, "looks possible" would rest on nothing, so the admin gets no advice instead.
  if (!evidence.length) { await giveUp(suggestionId, "unavailable", failure); throw unavailable(); }

  const [stored] = await sql`UPDATE plan_change_advice SET evidence=${JSON.stringify(evidence)}, evidence_fetched_at=now(), updated_at=now()
    WHERE suggestion_id=${suggestionId}::uuid AND state='pending' AND claim=${claim}::uuid RETURNING suggestion_id`;
  if (!stored) throw outdated();
  await sql`UPDATE host_actions SET host_state='awaiting_model'
    WHERE tool='change_check' AND input->>'suggestion_id'=${suggestionId} AND host_state='dispatching'`;
}

/**
 * Built from the stored pages each time, so the organiser's note is not copied
 * anywhere else. Ownership and the W switches are checked again after retrieval.
 */
export async function changeCheckModelInput(suggestionId: string, actor: Actor): Promise<ChangeCheckModelInput> {
  let row = await ownedAdvice(suggestionId, actor);
  await requireOpenCheck(row);
  if (!row.evidence) {
    await fetchEvidence(row, actor);
    row = await ownedAdvice(suggestionId, actor);
    await requireOpenCheck(row);
  }
  const { system, prompt } = buildChangeCheckPrompt({
    facts: planFacts(row),
    proposed: {
      ...(row.proposed_window ? { chosen_window: row.proposed_window } : {}),
      ...(row.proposed_headcount !== null ? { headcount: row.proposed_headcount as number } : {}),
    },
    note: row.note,
  }, row.evidence as QuoteEvidence[]);
  return { suggestion_id: suggestionId, claim: row.claim as string, system, prompt, schema: CHANGE_CHECK_RESPONSE_SCHEMA as unknown as Record<string, unknown> };
}

export async function submitChangeCheck(suggestionId: string, actor: Actor, raw: unknown) {
  const parsed = ChangeCheckSubmitSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Send the cloud answer with its claim.");
  const body = parsed.data;
  const row = await ownedAdvice(suggestionId, actor);
  if (row.suggestion_status !== "awaiting_admin" || row.state !== "pending" || row.claim !== body.claim || !row.evidence) throw outdated();
  await requireOpenCheck(row);

  const result = gateChangeCheck({ raw: body.raw, evidence: row.evidence as QuoteEvidence[], planFacts: planFacts(row) });
  const state = result.outcome === "unusable" ? "unavailable" : result.outcome;
  const checkedAt = iso(row.evidence_fetched_at)!;
  const citations: ChangeCitation[] = result.outcome === "concern_verified"
    ? result.citations.map((citation) => ({ ...citation, checked_at: checkedAt })) : [];

  await sql.begin(async (tx) => {
    // Locked so an admin decision and a late answer cannot cross.
    const [open] = await tx`SELECT status FROM plan_change_suggestions WHERE id=${suggestionId}::uuid FOR UPDATE`;
    if (open?.status !== "awaiting_admin") throw outdated();
    const [saved] = await tx`UPDATE plan_change_advice SET state=${state},
        error=${result.outcome === "unusable" ? "unusable_answer" : null},
        reason=${"reason" in result ? result.reason : null}, citations=${JSON.stringify(citations)},
        model_name=${body.model}, checked_at=now(), updated_at=now()
      WHERE suggestion_id=${suggestionId}::uuid AND state='pending' AND claim=${body.claim}::uuid RETURNING suggestion_id`;
    if (!saved) throw outdated();
    await tx`UPDATE host_actions SET host_state='completed',
        output=${JSON.stringify({ outcome: state, model: body.model, response_sha256: createHash("sha256").update(body.raw).digest("hex") })}
      WHERE tool='change_check' AND input->>'suggestion_id'=${suggestionId}`;
  });
  return { suggestion_id: suggestionId };
}

export async function failChangeCheck(suggestionId: string, actor: Actor, raw: unknown) {
  const parsed = ChangeCheckFailedSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Send why the check could not run.");
  const row = await ownedAdvice(suggestionId, actor);
  // Without a claim only a check that never started can be ended.
  if (row.suggestion_status !== "awaiting_admin" || row.state !== "pending" || (row.claim ?? undefined) !== parsed.data.claim) throw outdated();
  await giveUp(suggestionId, "unavailable", parsed.data.code);
  return { suggestion_id: suggestionId };
}

/** The on-device read: kept once, as extra advice. It is the organiser's browser talking, and is labelled so. */
export async function submitDeviceCheck(suggestionId: string, actor: Actor, raw: unknown) {
  const parsed = DeviceCheckSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Send the device verdict and a short reason.");
  const row = await ownedAdvice(suggestionId, actor);
  if (!(await adviceAllowed(row.group_id as string))) throw unavailable();
  const [saved] = await sql`UPDATE plan_change_advice a SET device_verdict=${parsed.data.verdict},
      device_reason=${safeAdviceText(parsed.data.reason, CHANGE_DEVICE_REASON_MAX)}, updated_at=now()
    FROM plan_change_suggestions s
    WHERE s.id=a.suggestion_id AND a.suggestion_id=${suggestionId}::uuid AND s.status='awaiting_admin'
      AND a.device_verdict IS NULL AND a.state <> 'off' RETURNING a.suggestion_id`;
  if (!saved) throw outdated();
  return { suggestion_id: suggestionId };
}
