import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  QUOTE_DRAFT_RESPONSE_SCHEMA, QuoteDraftFailedSchema, QuoteDraftSnapshotSchema, QuoteDraftSubmitSchema,
  chosenTime, withDefaultEnd, type QuoteDraftGenerationState, type QuoteDraftModelInput, type QuoteDraftSnapshot,
} from "@wibez/core";
import { buildQuoteDraftPrompt, gateQuoteDraft, prepareQuoteEvidence, type QuoteEvidence, type SourceResult } from "@wibez/ai";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { searchConfigured } from "../env";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { requireGroupWritable } from "./groups";
import { assertFeatureEnabled } from "./plan-suggestions";
import { SEARCH_TIMEOUT_MS, tavilyExtractProvider, tavilyProvider, type PageExtractProvider, type SearchProvider } from "./web-search";

export type QuoteGenerationDeps = { search?: SearchProvider; extract?: PageExtractProvider; fetch?: typeof fetch };
const WORKING = "generation_in_progress";
const missing = () => notFound("quote_request_not_found", "No such quote request");
const state = (row: Record<string, unknown>): QuoteDraftGenerationState => ({ id: row.id as string,
  status: row.status as QuoteDraftGenerationState["status"], error: row.error === WORKING ? null : row.error as string | null });
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Model work is only accessible to the current organiser who reserved this request. */
async function ownedGeneration(id: string, actor: Actor, connection: DatabaseSql = sql) {
  if (!z.string().uuid().safeParse(id).success) throw missing();
  const [row] = await connection`SELECT q.*, p.group_id, p.organiser_id, p.created_by, p.venue_preference, p.activity_type,
      p.preferred_windows, p.selected_window_index, p.decided_at, p.status AS plan_status, p.headcount_requested,
      EXISTS (SELECT 1 FROM quote_requests newer WHERE newer.request_id=q.request_id AND newer.revision_number>q.revision_number) AS superseded
    FROM quote_requests q JOIN activity_requests p ON p.id=q.request_id WHERE q.id=${id}::uuid`;
  if (!row || row.requested_by !== actor.id || (row.organiser_id ?? row.created_by) !== actor.id) throw missing();
  await requireGroupWritable(row.group_id as string, actor);
  const raw = row.snapshot as Record<string, unknown>;
  // The stored snapshot also carries server metadata such as input_hash. The cloud gets only this allow-list.
  const parsed = QuoteDraftSnapshotSchema.safeParse({ venue_name:raw?.venue_name, activity_type:raw?.activity_type,
    chosen_window:raw?.chosen_window, headcount:raw?.headcount, source_url:raw?.source_url });
  const time = chosenTime({ status: row.plan_status as string, decided_at: row.decided_at as string,
    preferred_windows: row.preferred_windows, selected_window_index: row.selected_window_index as number });
  const fixed = time ? withDefaultEnd(time) : null;
  if (!parsed.success || !fixed || row.superseded || !["queued", "under_review", "info_needed", "held"].includes(row.plan_status as string)
    || parsed.data.venue_name !== row.venue_preference || parsed.data.activity_type !== row.activity_type
    || parsed.data.headcount !== row.headcount_requested
    || Date.parse(parsed.data.chosen_window.start) !== fixed.start || Date.parse(parsed.data.chosen_window.end) !== fixed.end)
    throw conflict("quote_request_outdated", "The confirmed booking has changed. Refresh the plan before continuing.");
  return { row, snapshot: parsed.data };
}

async function assertGenerationAllowed(row: Record<string, unknown>) {
  assertFeatureEnabled();
  const [group] = await sql`SELECT host_enabled FROM groups WHERE id=${row.group_id as string}`;
  if (!group?.host_enabled) throw forbidden("group_ai_disabled", "AI is turned off for this group.");
}

/** Quota is already reserved by the caller. A technical retry reuses this row and invalidates earlier model claims. */
export async function prepareQuoteGeneration(id: string, actor: Actor, deps: QuoteGenerationDeps = {}): Promise<QuoteDraftGenerationState> {
  const { row, snapshot } = await ownedGeneration(id, actor);
  if (!["preparing", "failed"].includes(row.status as string)) return state(row);
  const claim = randomUUID();
  const [working] = await sql`UPDATE quote_requests SET status='preparing', generation_claim=${claim}::uuid,
      generation_version=generation_version + CASE WHEN status='failed' THEN 1 ELSE 0 END,
      error=${WORKING}, system_prompt=NULL, model_prompt=NULL, response_schema=NULL, evidence=NULL, model_output=NULL,
      model_source=NULL, model_name=NULL, updated_at=now()
    WHERE id=${id}::uuid AND status IN ('preparing','failed')
      AND (error IS DISTINCT FROM ${WORKING} OR updated_at < now()-interval '2 minutes') RETURNING *`;
  if (!working) {
    const [current] = await sql`SELECT id,status,error FROM quote_requests WHERE id=${id}::uuid`;
    return state(current!);
  }
  const [audit] = await sql`INSERT INTO host_actions(group_id,request_id,tool,input,host_state,dispatched_at)
    VALUES(${row.group_id},${row.request_id},'quote_draft',${JSON.stringify({ quote_request_id:id, generation_version:working.generation_version, actor_id:actor.id })},'dispatching',now()) RETURNING id`;
  try {
    await assertGenerationAllowed(row);
    if (!searchConfigured() && !deps.extract && !deps.search)
      throw new HttpError(503, "search_not_configured", "Venue research is not configured. Retry this quote request when it is available.");
    const key = process.env.TAVILY_API_KEY ?? "";
    const extract = deps.extract ?? tavilyExtractProvider(key, deps.fetch);
    const search = deps.search ?? tavilyProvider(key, deps.fetch);
    let found: SourceResult[] = [];
    let retrievalError: unknown;
    if (snapshot.source_url) {
      try { found = await extract.extract([snapshot.source_url], { timeoutMs: SEARCH_TIMEOUT_MS }); }
      catch (error) { retrievalError = error; }
    }
    if (!found.length) {
      try { found = await search.search(`${snapshot.venue_name} ${snapshot.activity_type} Singapore booking price terms`, { maxResults:4, timeoutMs:SEARCH_TIMEOUT_MS }); }
      catch (error) { retrievalError = error; }
    }
    const evidence = prepareQuoteEvidence(found);
    if (!evidence.length) throw retrievalError instanceof HttpError ? retrievalError
      : new HttpError(502,"quote_evidence_unavailable","No venue evidence was found. Retry this same quote request later.");
    const prompt = buildQuoteDraftPrompt(snapshot, evidence);
    // Recheck ownership, confirmation and group privacy switches after external retrieval.
    await ownedGeneration(id, actor);
    await assertGenerationAllowed(row);
    const [ready] = await sql`UPDATE quote_requests SET status='awaiting_model', system_prompt=${prompt.system},model_prompt=${prompt.prompt},
        response_schema=${JSON.stringify(QUOTE_DRAFT_RESPONSE_SCHEMA)},evidence=${JSON.stringify(evidence)},error=NULL,updated_at=now()
      WHERE id=${id}::uuid AND status='preparing' AND generation_claim=${claim}::uuid RETURNING id,status,error`;
    await sql`UPDATE host_actions SET host_state=${ready ? "awaiting_model" : "failed"}, error=${ready ? null : "quote_request_outdated"}
      WHERE id=${audit!.id}`;
    if (!ready) throw conflict("quote_request_outdated","This quote draft has been replaced. Refresh the plan.");
    return state(ready);
  } catch (error) {
    const code = error instanceof HttpError ? error.code : "quote_generation_failed";
    await sql`UPDATE quote_requests SET status='failed',error=${code},updated_at=now()
      WHERE id=${id}::uuid AND generation_claim=${claim}::uuid AND status='preparing'`;
    await sql`UPDATE host_actions SET host_state='failed',error=${code} WHERE id=${audit!.id}`;
    const [failed] = await sql`SELECT id,status,error FROM quote_requests WHERE id=${id}::uuid`;
    return state(failed!);
  }
}

/** Returns exactly the server-constructed public input; never the private admin note or draft prices. */
export async function quoteDraftModelInput(id: string, actor: Actor, deps: QuoteGenerationDeps = {}): Promise<QuoteDraftModelInput> {
  let current = await ownedGeneration(id,actor);
  if (["failed","preparing"].includes(current.row.status as string)) {
    await prepareQuoteGeneration(id,actor,deps);
    current = await ownedGeneration(id,actor);
  }
  await assertGenerationAllowed(current.row);
  const row = current.row;
  if (row.status !== "awaiting_model" || !row.system_prompt || !row.model_prompt || !row.response_schema)
    throw conflict(row.status === "preparing" ? "quote_draft_preparing" : "quote_draft_not_ready", "The quote evidence is not ready. Refresh or retry this same quote request.");
  return { quote_request_id:id, claim:row.generation_claim as string, generation_version:row.generation_version as number,
    snapshot:current.snapshot,system:row.system_prompt as string,prompt:row.model_prompt as string,
    schema:row.response_schema as Record<string,unknown> };
}

export async function submitQuoteDraft(id: string, actor: Actor, body: unknown): Promise<QuoteDraftGenerationState> {
  const parsed = QuoteDraftSubmitSchema.safeParse(body);
  if (!parsed.success) throw badRequest("invalid_body","Send the cloud draft with its current claim and version.");
  const b = parsed.data;
  const current = await ownedGeneration(id,actor);
  await assertGenerationAllowed(current.row);
  const result = gateQuoteDraft({raw:b.raw,evidence:(current.row.evidence ?? []) as QuoteEvidence[],snapshot:current.snapshot});
  const completed = await sql.begin(async tx => {
    // The plan row and quote request are locked so a revision cannot race a model response.
    await tx`SELECT id FROM activity_requests WHERE id=${current.row.request_id} FOR UPDATE`;
    const locked = await ownedGeneration(id,actor,tx);
    const [row] = await tx`UPDATE quote_requests SET status=${result.ok ? "awaiting_admin" : "failed"},
        model_output=${result.ok ? JSON.stringify(result.draft) : null},model_source='in_cloud',model_name=${b.model},
        error=${result.ok ? null : result.code},updated_at=now()
      WHERE id=${id}::uuid AND status='awaiting_model' AND generation_claim=${b.claim}::uuid AND generation_version=${b.generation_version}
      RETURNING id,status,error`;
    if (!row || locked.row.generation_claim !== b.claim) throw conflict("quote_draft_outdated","This model answer has expired or was already submitted. Refresh the plan.");
    await tx`UPDATE host_actions SET host_state=${result.ok ? "completed" : "failed"},
      output=${JSON.stringify({quote_request_id:id,generation_version:b.generation_version,source:"in_cloud",model:b.model,response_sha256:sha(b.raw)})},
      error=${result.ok ? null : result.code} WHERE tool='quote_draft'
      AND input->>'quote_request_id'=${id} AND (input->>'generation_version')::int=${b.generation_version}`;
    return row;
  });
  return state(completed);
}

export async function failQuoteDraft(id: string, actor: Actor, body: unknown): Promise<QuoteDraftGenerationState> {
  const parsed = QuoteDraftFailedSchema.safeParse(body);
  if (!parsed.success) throw badRequest("invalid_body","Send the failure with its current claim and version.");
  await ownedGeneration(id,actor);
  const b = parsed.data;
  const [row] = await sql`UPDATE quote_requests SET status='failed',error=${b.code},updated_at=now()
    WHERE id=${id}::uuid AND status='awaiting_model' AND generation_claim=${b.claim}::uuid AND generation_version=${b.generation_version}
    RETURNING id,status,error`;
  if (!row) throw conflict("quote_draft_outdated","This model attempt has expired. Refresh the plan.");
  await sql`UPDATE host_actions SET host_state='failed',error=${b.code} WHERE tool='quote_draft'
    AND input->>'quote_request_id'=${id} AND (input->>'generation_version')::int=${b.generation_version}`;
  return state(row);
}
