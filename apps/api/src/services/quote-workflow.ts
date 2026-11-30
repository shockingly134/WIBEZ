import { createHash } from "node:crypto";
import { RequestQuoteSchema, chosenTime, withDefaultEnd, type PlanFacts,
  type QuoteRequest, type QuoteSnapshot, type QuoteWorkflow } from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { requireGroupWritable, requireMember } from "./groups";
import { toQueueError } from "./request-queue";
import { planSuggestionsEnabled } from "../env";
import { QUOTE_DAILY_LIMIT, QUOTE_REVISION_LIMIT, todayStartSingapore, tomorrowStartSingapore } from "./usage-limits";

type Row = Record<string, any>;
const iso = (value: string | Date) => new Date(value).toISOString();
export function quoteRequestDto(row: Row): QuoteRequest {
  const s = row.snapshot as QuoteSnapshot;
  return { id: row.id, request_id: row.request_id, requested_by: row.requested_by, revision_number: row.revision_number,
    status: row.status, snapshot: { venue_name: s.venue_name, activity_type: s.activity_type, chosen_window: s.chosen_window,
      headcount: s.headcount, source_url: s.source_url }, created_at: iso(row.created_at), error: row.error, quote_id: row.quote_id };
}
async function planFor(actor: Actor, id: string) {
  const [plan] = await sql`SELECT * FROM activity_requests WHERE id=${id}::uuid`;
  if (!plan) throw notFound("request_not_found", "No such plan");
  if (actor.role !== "admin") {
    await requireMember(plan.group_id, actor);
    if ((plan.organiser_id ?? plan.created_by) !== actor.id) throw forbidden("plan_organiser_required", "Only the organiser can request or reject a quote");
  }
  return plan;
}
export async function quoteWorkflow(actor: Actor, id: string): Promise<QuoteWorkflow> {
  const plan = await planFor(actor, id);
  const account = actor.role === "admin" ? plan.organiser_id ?? plan.created_by : actor.id;
  const [usage] = await sql`SELECT count(*)::int AS used, ${tomorrowStartSingapore().toISOString()}::timestamptz AS reset_at
    FROM quote_requests WHERE requested_by=${account} AND created_at >= ${todayStartSingapore().toISOString()}::timestamptz`;
  const [latest] = await sql`SELECT * FROM quote_requests WHERE request_id=${id}::uuid ORDER BY revision_number DESC LIMIT 1`;
  const used = Number(usage!.used), revisions = Number(latest?.revision_number ?? 0);
  return { usage: { limit: QUOTE_DAILY_LIMIT, used, remaining: Math.max(0, QUOTE_DAILY_LIMIT - used), reset_at: iso(usage!.reset_at) },
    revisions: { limit: QUOTE_REVISION_LIMIT, used: revisions, remaining: Math.max(0, QUOTE_REVISION_LIMIT - revisions) }, latest: latest ? quoteRequestDto(latest) : null };
}

/** Canonical times and explicit fields make retries compare their original intent, not mutable plan state. */
const fingerprint = (body: unknown) => createHash("sha256").update(JSON.stringify(body)).digest("hex");
export function requireQuoteTime(window: { start: string; end: string }, now = Date.now()) {
  if (Date.parse(window.start) <= now + 24 * 60 * 60_000)
    throw badRequest("quote_time_too_soon", "Choose a time more than 24 hours away");
}

/**
 * Reserve quota before any retrieval or model call. Lock order: account, plan, quote request.
 * AI is optional: with W switched off for the service or the group, the request goes straight to the
 * admin as `awaiting_admin` with no draft, and the admin prices it by hand (docs/PLAN-LIFECYCLE.md).
 */
export async function reserveQuoteRequest(actor: Actor, id: string, raw: unknown) {
  const parsed = RequestQuoteSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_quote_request", "Confirm time and headcount; revisions must keep the same place and activity");
  const b = parsed.data;
  const intentHash = fingerprint(b);
  const initial = await planFor(actor, id);
  if ((initial.organiser_id ?? initial.created_by) !== actor.id) throw forbidden("plan_organiser_required", "Only the organiser can request a quote");
  await requireGroupWritable(initial.group_id, actor);
  return sql.begin(async tx => {
    const [user] = await tx`SELECT id FROM users WHERE id=${actor.id} AND deleted_at IS NULL FOR UPDATE`;
    if (!user) throw forbidden("account_unavailable", "This account is no longer available");
    const [p] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    if (!p || (p.organiser_id ?? p.created_by) !== actor.id) throw forbidden("plan_organiser_required", "The organiser changed; refresh this plan");
    const [liveGroup] = await tx`SELECT archived_at,host_enabled FROM groups WHERE id=${p.group_id} FOR SHARE`;
    const [member] = await tx`SELECT user_id FROM group_members WHERE group_id=${p.group_id} AND user_id=${actor.id} AND left_at IS NULL FOR SHARE`;
    if (!liveGroup || liveGroup.archived_at || !member) throw forbidden("group_unavailable", "This group is no longer writable");
    const aiDraft = planSuggestionsEnabled() && !!liveGroup.host_enabled;
    const [replay] = await tx`SELECT * FROM quote_requests WHERE requested_by=${actor.id} AND idempotency_key=${b.idempotency_key}::uuid`;
    if (replay) {
      if (replay.request_id !== id || replay.snapshot.input_hash !== intentHash) throw conflict("quote_intent_reused", "Use a new request for different booking details");
      return { row: replay, created: false };
    }
    if (!p.decided_at || !p.needs_booking || !["queued", "under_review", "info_needed", "held", "quoted"].includes(p.status))
      throw conflict("quote_confirmation_required", "The organiser must confirm every booking detail before requesting a quote");
    const venue = String(p.venue_preference ?? "").trim();
    if (!venue) throw conflict("quote_location_required", "Confirm the exact venue or location first");
    const [prior] = await tx`SELECT * FROM quote_requests WHERE request_id=${id}::uuid ORDER BY revision_number DESC LIMIT 1 FOR UPDATE`;
    // Changes go through a change request the admin approves (plan-conversation.ts).
    if (b.revision) throw conflict("change_suggestion_required", "Suggest a change instead");
    if (prior) throw conflict("quote_revision_required", "Suggest a change to this quote instead");
    const selected = chosenTime(p as unknown as PlanFacts);
    if (!selected) throw conflict("quote_confirmation_required", "Confirm a valid time first");
    const time = withDefaultEnd(selected);
    const canonicalWindow = { start: iso(new Date(time.start)), end: iso(new Date(time.end)) };
    requireQuoteTime(canonicalWindow);
    const [usage] = await tx`SELECT count(*)::int AS n FROM quote_requests WHERE requested_by=${actor.id} AND created_at >= ${todayStartSingapore().toISOString()}::timestamptz`;
    if (Number(usage!.n) >= QUOTE_DAILY_LIMIT) throw new HttpError(429, "quote_daily_limit", "You have used all 10 quote requests for today. Try again after midnight Singapore time.");
    const snapshot = await quoteSnapshot(tx, p, canonicalWindow, Number(p.headcount_requested), intentHash);
    const [row] = await tx`INSERT INTO quote_requests(request_id,requested_by,idempotency_key,revision_number,status,snapshot,admin_note)
      VALUES(${id}::uuid,${actor.id},${b.idempotency_key}::uuid,0,${aiDraft ? "preparing" : "awaiting_admin"},
        ${JSON.stringify(snapshot)},${p.notes}) RETURNING *`;
    return { row: row!, created: true };
  }).catch(error => { throw toQueueError(error); });
}

/** What a quote request freezes: the booking as it stands, plus the chosen venue page if there is one. */
async function quoteSnapshot(tx: DatabaseSql, plan: Row, window: { start: string; end: string }, headcount: number, inputHash: string) {
  const [source] = await tx`SELECT s.source_url FROM suggestion_sets ss JOIN suggestions s ON s.id=ss.chosen_suggestion_id WHERE ss.request_id=${plan.id} LIMIT 1`;
  return { venue_name: String(plan.venue_preference ?? "").trim(), activity_type: plan.activity_type, chosen_window: window, headcount,
    source_url: source?.source_url ?? null, input_hash: inputHash };
}

/**
 * Apply a change the admin approved, inside their transaction with the plan
 * already locked: withdraw the sent quote, return the plan to Review, update the
 * time and number, and open the next quote revision for the admin to price. The
 * booking note is never touched. A plan that was never priced is only updated,
 * and uses none of its three changes.
 */
export async function applyConfirmedChange(
  tx: DatabaseSql,
  plan: Row,
  change: { chosen_window?: { start: string; end: string }; headcount?: number },
  { organiserId, adminId, intent }: { organiserId: string; adminId: string; intent: string },
) {
  const superseded = await tx`UPDATE quotes SET status='superseded' WHERE request_id=${plan.id} AND status='sent' RETURNING id`;
  if (plan.status === "quoted") await tx`SELECT transition_request(${plan.id}::uuid,'queued'::request_status,${adminId}::uuid,NULL)`;
  const [prior] = await tx`SELECT * FROM quote_requests WHERE request_id=${plan.id} ORDER BY revision_number DESC LIMIT 1 FOR UPDATE`;
  // No earlier draft may be priced after this, including one for the same time and number.
  await tx`UPDATE quote_requests SET status='rejected', error='superseded_by_change', updated_at=now()
    WHERE request_id=${plan.id} AND status<>'rejected'`;

  const headcount = change.headcount ?? Number(plan.headcount_requested);
  const selected = chosenTime(plan as unknown as PlanFacts);
  if (!selected) throw conflict("quote_confirmation_required", "Confirm a valid time first");
  const current = withDefaultEnd(selected);
  const window = change.chosen_window
    ? { start: iso(change.chosen_window.start), end: iso(change.chosen_window.end) }
    : { start: iso(new Date(current.start)), end: iso(new Date(current.end)) };

  // A change of time or number keeps who said "in"; a new time still records a plan version (migration 0042).
  await tx`SELECT set_config('wibez.carry_votes','on',true)`;
  if (change.chosen_window) {
    await tx`UPDATE activity_requests SET preferred_windows=${JSON.stringify([{ ...window, preference: 0 }])},selected_window_index=0 WHERE id=${plan.id}`;
  }
  await tx`UPDATE activity_requests SET headcount_requested=${headcount},decided_at=now(),decided_by=${organiserId},updated_at=now() WHERE id=${plan.id}`;

  let quoteRequest: Row | null = null;
  if (prior) {
    const revision = Number(prior.revision_number) + 1;
    if (revision > QUOTE_REVISION_LIMIT) throw conflict("quote_revision_limit", "This plan has used its three changes. Start a new plan.");
    const snapshot = await quoteSnapshot(tx, plan, window, headcount, fingerprint(intent));
    const [row] = await tx`INSERT INTO quote_requests(request_id,requested_by,idempotency_key,revision_number,status,snapshot,admin_note)
      VALUES(${plan.id},${organiserId},gen_random_uuid(),${revision},'awaiting_admin',${JSON.stringify(snapshot)},${plan.notes}) RETURNING *`;
    quoteRequest = row!;
  }
  return { quoteRequest, withdrewQuote: superseded.length > 0 };
}

export async function rejectQuote(actor: Actor, id: string, quoteId: string) {
  const p = await planFor(actor, id);
  if ((p.organiser_id ?? p.created_by) !== actor.id) throw forbidden("plan_organiser_required", "Only the organiser can reject a quote");
  await requireGroupWritable(p.group_id, actor);
  return sql.begin(async tx => {
    const [plan] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    if ((plan!.organiser_id ?? plan!.created_by) !== actor.id) throw forbidden("plan_organiser_required", "The organiser changed");
    const [quote] = await tx`SELECT * FROM quotes WHERE id=${quoteId}::uuid AND request_id=${id}::uuid FOR UPDATE`;
    if (!quote) throw notFound("quote_not_found", "No such quote");
    if (quote.status === "rejected") return plan!;
    if (plan!.status !== "quoted" || quote.status !== "sent") throw conflict("quote_not_rejectable", "Only a current, unaccepted quote can be rejected");
    await tx`UPDATE quotes SET status='rejected' WHERE id=${quoteId}::uuid`;
    await tx`UPDATE quote_requests SET status='rejected',updated_at=now() WHERE id=${quote.quote_request_id}::uuid`;
    const [result] = await tx`SELECT * FROM transition_request(${id}::uuid,'queued'::request_status,${actor.id}::uuid,'Quote rejected by organiser')`;
    return result!;
  }).catch(error => { throw toQueueError(error); });
}

/** Validate admin approval against both immutable booking identity and current confirmed details. */
export async function quoteForApproval(tx: DatabaseSql, plan: Row, quoteRequestId: string) {
  if (!plan.decided_at) throw conflict("quote_confirmation_required", "The organiser must confirm all booking details first");
  const [request] = await tx`SELECT * FROM quote_requests WHERE id=${quoteRequestId}::uuid AND request_id=${plan.id}::uuid FOR UPDATE`;
  // The admin may price a request by hand at any point before it is rejected: AI is a helper, never a gate.
  if (!request || request.status === "rejected") throw conflict("quote_request_not_open", "This quote request is no longer open");
  const snapshot = request.snapshot as QuoteSnapshot;
  const selected = chosenTime(plan as PlanFacts);
  const window = selected ? withDefaultEnd(selected) : null;
  if (snapshot.venue_name !== String(plan.venue_preference ?? "").trim() || snapshot.activity_type !== plan.activity_type
    || snapshot.headcount !== plan.headcount_requested || !window || Date.parse(snapshot.chosen_window.start) !== window.start || Date.parse(snapshot.chosen_window.end) !== window.end)
    throw conflict("quote_snapshot_changed", "The booking details changed after the draft. Request a new revision.");
  if (Date.parse(snapshot.chosen_window.start) <= Date.now()) throw conflict("quote_time_passed", "The confirmed time has passed");
  return request;
}
