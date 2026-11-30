/**
 * The private organiser and admin conversation, and change requests
 * (docs/PLAN-LIFECYCLE.md). Only the current organiser and a platform admin
 * read any of it. Code refuses what is impossible; the admin decides everything
 * else. Lock order: account, plan, change request.
 */
import { createHash } from "node:crypto";
import {
  ApproveSuggestionSchema, ChangeSuggestionInputSchema, PlanMessageInputSchema, QUOTE_REVISION_LIMIT,
  RefuseSuggestionSchema, SUGGESTION_PLAN_STATUSES, chosenTime, suggestionChanges, suggestionProblem, withDefaultEnd,
  type ChangeSuggestion, type PlanConversation, type PlanConversationState, type PlanMessage,
  type SuggestionPlanFacts, type SuggestionProblem,
} from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { HttpError, badRequest, conflict, forbidden, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { createAdvice } from "./change-check";
import { requireGroupWritable, requireMember } from "./groups";
import { enqueueNotification } from "./notification-delivery";
import { recomputePriority } from "./priority";
import { applyConfirmedChange, quoteRequestDto } from "./quote-workflow";
import { toQueueError } from "./request-queue";

type Row = Record<string, any>;
const iso = (value: string | Date | null) => (value === null ? null : new Date(value).toISOString());
const organiserOf = (plan: Row): string => plan.organiser_id ?? plan.created_by;
/** A refused decision or a note approved at the same price keeps the quote usable for at least this long. */
const EXTEND_IF_UNDER_MS = 12 * 60 * 60_000;

export function suggestionDto(row: Row): ChangeSuggestion {
  return {
    id: row.id, request_id: row.request_id, author_id: row.author_id, status: row.status,
    proposed_window: row.proposed_window, proposed_headcount: row.proposed_headcount,
    note: row.note || null, base: row.base, needs_new_price: row.needs_new_price, admin_reason: row.admin_reason,
    decided_at: iso(row.decided_at), quote_request_id: row.quote_request_id, created_at: iso(row.created_at)!,
  };
}
const messageDto = (row: Row): PlanMessage => ({
  id: row.id, author_role: row.author_role, author_name: row.author_name ?? null, kind: row.kind,
  body: row.body, suggestion_id: row.suggestion_id, redacted: row.redacted_at !== null, created_at: iso(row.created_at)!,
});
const stateDto = (row: Row | undefined): PlanConversationState | null =>
  row ? { status: row.status, opened_at: iso(row.opened_at), closed_at: iso(row.closed_at) } : null;

async function loadPlan(id: string, tx: DatabaseSql = sql, lock = false): Promise<Row> {
  const [plan] = lock
    ? await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`
    : await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid`;
  if (!plan) throw notFound("request_not_found", "No such plan");
  return plan;
}

const notOrganiser = () => forbidden("plan_organiser_required", "Only this plan's organiser and the WIBEZ admin can see this");

/** A platform admin, or the current organiser who is still in the group. A former organiser loses access. */
export async function conversationAccess(actor: Actor, id: string) {
  const plan = await loadPlan(id);
  if (actor.role !== "admin") {
    await requireMember(plan.group_id, actor);
    if (organiserOf(plan) !== actor.id) throw notOrganiser();
  }
  return plan;
}

/** The organiser's own writes: current organiser, still a member, in a group that is not archived. */
export async function organiserWrite(actor: Actor, id: string) {
  const plan = await loadPlan(id);
  await requireMember(plan.group_id, actor);
  if (organiserOf(plan) !== actor.id) throw notOrganiser();
  await requireGroupWritable(plan.group_id, actor);
  return plan;
}

export async function addPlanLine(tx: DatabaseSql, line: {
  planId: string; authorId: string | null; role: PlanMessage["author_role"]; kind: PlanMessage["kind"];
  body: string; suggestionId?: string | null;
}) {
  const [row] = await tx`INSERT INTO plan_messages(request_id,author_id,author_role,kind,body,suggestion_id)
    VALUES(${line.planId}::uuid,${line.authorId},${line.role},${line.kind},${line.body.slice(0, 2000)},${line.suggestionId ?? null})
    RETURNING *`;
  return row!;
}

/** Cancelling, declining or accepting the quote settles the question: an open request is withdrawn, with a line saying why. */
export async function withdrawOpenSuggestions(tx: DatabaseSql, planId: string, why: string) {
  const rows = await tx`UPDATE plan_change_suggestions SET status='withdrawn', decided_at=now(), updated_at=now()
    WHERE request_id=${planId}::uuid AND status='awaiting_admin' RETURNING id`;
  for (const row of rows) await addPlanLine(tx, { planId, authorId: null, role: "system", kind: "system", body: why, suggestionId: row.id as string });
}

const when = (window: { start: string; end: string }) => {
  const day = new Intl.DateTimeFormat("en-SG", { timeZone: "Asia/Singapore", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const time = new Intl.DateTimeFormat("en-SG", { timeZone: "Asia/Singapore", hour: "numeric", minute: "2-digit" });
  return `${day.format(new Date(window.start))} to ${time.format(new Date(window.end))}`;
};

function requestBody(changes: { chosen_window?: { start: string; end: string }; headcount?: number }, note: string | null) {
  const parts = [
    ...(changes.chosen_window ? [when(changes.chosen_window)] : []),
    ...(changes.headcount !== undefined ? [`${changes.headcount} ${changes.headcount === 1 ? "person" : "people"}`] : []),
  ];
  if (!parts.length) return `Change request: ${note}`;
  return `Change request: ${parts.join(" · ")}.${note ? ` Note: ${note}` : ""}`;
}

const PROBLEMS: Record<SuggestionProblem, [number, string]> = {
  suggestion_wrong_stage: [409, "Changes can only be asked for from Review until the quote is accepted"],
  suggestion_empty: [400, "Change the time or the number of people, or write a note"],
  suggestion_headcount_invalid: [400, "Enter at least one person"],
  suggestion_time_passed: [400, "That time has already passed"],
  quote_time_too_soon: [400, "Choose a time more than 24 hours away"],
  suggestion_unchanged: [400, "That is the time and number the plan already has"],
  quote_revision_limit: [409, "This plan has used its three changes. Start a new plan."],
};
function refuseProblem(problem: SuggestionProblem | null) {
  if (problem) throw new HttpError(PROBLEMS[problem][0] as 400 | 409, problem, PROBLEMS[problem][1]);
}

async function latestRevision(tx: DatabaseSql, planId: string): Promise<number | null> {
  const [row] = await tx`SELECT revision_number FROM quote_requests WHERE request_id=${planId}::uuid ORDER BY revision_number DESC LIMIT 1`;
  return row ? Number(row.revision_number) : null;
}

export async function readConversation(actor: Actor, id: string): Promise<PlanConversation> {
  const plan = await conversationAccess(actor, id);
  const [conversation] = await sql`SELECT * FROM plan_conversations WHERE request_id=${id}::uuid`;
  const messages = await sql`SELECT m.*, u.display_name AS author_name FROM plan_messages m
    LEFT JOIN users u ON u.id=m.author_id WHERE m.request_id=${id}::uuid ORDER BY m.created_at, m.id`;
  const suggestions = await sql`SELECT * FROM plan_change_suggestions WHERE request_id=${id}::uuid ORDER BY created_at DESC, id DESC`;
  const [group] = await sql`SELECT archived_at FROM groups WHERE id=${plan.group_id}`;
  const writer = organiserOf(plan) === actor.id && !group?.archived_at;
  const used = (await latestRevision(sql, id)) ?? 0;
  return {
    conversation: stateDto(conversation),
    messages: messages.map(messageDto),
    suggestions: suggestions.map(suggestionDto),
    can_message: writer && conversation?.status === "open",
    can_suggest: writer && SUGGESTION_PLAN_STATUSES.has(plan.status) && !!plan.decided_at && !!plan.needs_booking
      && !suggestions.some((s) => s.status === "awaiting_admin"),
    requotes: { used, limit: QUOTE_REVISION_LIMIT, remaining: Math.max(0, QUOTE_REVISION_LIMIT - used) },
  };
}

/* ── the organiser ──────────────────────────────────────────────────────── */

function messageBody(raw: unknown) {
  const parsed = PlanMessageInputSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_message", "Write a message of up to 2000 characters");
  return parsed.data.body;
}

export async function sendOrganiserMessage(actor: Actor, id: string, raw: unknown) {
  await organiserWrite(actor, id);
  const body = messageBody(raw);
  return sql.begin(async (tx) => {
    await tx`SELECT id FROM users WHERE id=${actor.id} FOR UPDATE`;
    const plan = await loadPlan(id, tx, true);
    if (organiserOf(plan) !== actor.id) throw notOrganiser();
    return messageDto(await addPlanLine(tx, { planId: id, authorId: actor.id, role: "organiser", kind: "message", body }));
  }).catch((error) => { throw toQueueError(error); });
}

export async function submitSuggestion(actor: Actor, id: string, raw: unknown) {
  const parsed = ChangeSuggestionInputSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_change_suggestion", "Send a time, a number of people or a note of up to 500 characters");
  const input = parsed.data;
  const note = input.note || null;
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  await organiserWrite(actor, id);
  return sql.begin(async (tx) => {
    await tx`SELECT id FROM users WHERE id=${actor.id} FOR UPDATE`;
    const plan = await loadPlan(id, tx, true);
    if (organiserOf(plan) !== actor.id) throw notOrganiser();
    const [replay] = await tx`SELECT * FROM plan_change_suggestions WHERE author_id=${actor.id} AND idempotency_key=${input.idempotency_key}::uuid`;
    if (replay) {
      if (replay.request_id !== id || replay.input_hash !== hash) throw conflict("suggestion_intent_reused", "Use a new request for different details");
      const [advice] = await tx`SELECT state FROM plan_change_advice WHERE suggestion_id=${replay.id}`;
      const aiCheck = replay.status === "awaiting_admin" && advice?.state === "pending";
      return { suggestion: { ...suggestionDto(replay), ai_check: aiCheck }, created: false };
    }
    const facts = plan as unknown as SuggestionPlanFacts;
    const revision = await latestRevision(tx, id);
    refuseProblem(suggestionProblem({ plan: facts, latestRevision: revision, change: input, now: Date.now() }));
    const [open] = await tx`SELECT id FROM plan_change_suggestions WHERE request_id=${id}::uuid AND status='awaiting_admin'`;
    if (open) throw conflict("suggestion_in_progress", "A change request is already waiting for the admin");
    const changes = suggestionChanges(facts, input);
    const time = chosenTime(facts);
    const window = time ? withDefaultEnd(time) : null;
    const [quote] = await tx`SELECT id FROM quotes WHERE request_id=${id}::uuid AND status='sent' ORDER BY created_at DESC LIMIT 1`;
    const base = {
      chosen_window: window ? { start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString() } : null,
      headcount: Number(plan.headcount_requested), plan_status: plan.status, quote_id: quote?.id ?? null, revision_number: revision,
    };
    const [row] = await tx`INSERT INTO plan_change_suggestions(request_id,author_id,idempotency_key,input_hash,proposed_window,proposed_headcount,note,base)
      VALUES(${id}::uuid,${actor.id},${input.idempotency_key}::uuid,${hash},
        ${changes.chosen_window ? JSON.stringify(changes.chosen_window) : null},${changes.headcount ?? null},${note},${JSON.stringify(base)})
      RETURNING *`;
    await addPlanLine(tx, { planId: id, authorId: actor.id, role: "organiser", kind: "suggestion", body: requestBody(changes, note), suggestionId: row!.id });
    // It is already with the admin: W's advice is attached later, if at all, and nothing waits for it.
    const aiCheck = await createAdvice(tx, row!.id as string, plan.group_id as string);
    return { suggestion: { ...suggestionDto(row!), ai_check: aiCheck }, created: true };
  }).catch((error) => { throw toQueueError(error); });
}

export async function withdrawSuggestion(actor: Actor, id: string, suggestionId: string) {
  await organiserWrite(actor, id);
  return sql.begin(async (tx) => {
    await tx`SELECT id FROM users WHERE id=${actor.id} FOR UPDATE`;
    const plan = await loadPlan(id, tx, true);
    if (organiserOf(plan) !== actor.id) throw notOrganiser();
    const [found] = await tx`SELECT * FROM plan_change_suggestions WHERE id=${suggestionId}::uuid AND request_id=${id}::uuid FOR UPDATE`;
    if (!found) throw notFound("suggestion_not_found", "No such change request");
    if (found.status !== "awaiting_admin") throw conflict("suggestion_not_open", "This change request has already been dealt with");
    const [row] = await tx`UPDATE plan_change_suggestions SET status='withdrawn', decided_at=now(), updated_at=now()
      WHERE id=${suggestionId}::uuid RETURNING *`;
    await addPlanLine(tx, { planId: id, authorId: actor.id, role: "organiser", kind: "system", body: "Change request withdrawn.", suggestionId });
    return suggestionDto(row!);
  }).catch((error) => { throw toQueueError(error); });
}

/* ── the admin ──────────────────────────────────────────────────────────── */

function requireTalkStage(plan: Row) {
  if (["draft", "voting"].includes(plan.status)) throw conflict("conversation_stage", "The group is still deciding. Messages start at Review.");
}

/** Private, one person, never the text itself: only the plan's title travels. */
async function tellOrganiser(plan: Row, title: string, dedupeKey: string) {
  await enqueueNotification({
    userId: organiserOf(plan), category: "plan", title, body: String(plan.title),
    requestId: plan.id, dedupeKey, data: { url: `/requests/${plan.id}` },
  }).catch(() => console.error("[plan-conversation] notification failed"));
}

async function openConversationRow(tx: DatabaseSql, planId: string, adminId: string) {
  const [row] = await tx`INSERT INTO plan_conversations(request_id,status,opened_by,opened_at)
    VALUES(${planId}::uuid,'open',${adminId},now())
    ON CONFLICT (request_id) DO UPDATE SET status='open', updated_at=now(),
      opened_by=CASE WHEN plan_conversations.status='open' THEN plan_conversations.opened_by ELSE excluded.opened_by END,
      opened_at=CASE WHEN plan_conversations.status='open' THEN plan_conversations.opened_at ELSE excluded.opened_at END
    RETURNING *`;
  return row!;
}

export async function openConversation(actor: Actor, id: string) {
  return sql.begin(async (tx) => {
    requireTalkStage(await loadPlan(id, tx, true));
    return stateDto(await openConversationRow(tx, id, actor.id))!;
  });
}

export async function closeConversation(actor: Actor, id: string) {
  return sql.begin(async (tx) => {
    await loadPlan(id, tx, true);
    await tx`UPDATE plan_conversations SET status='closed', closed_by=${actor.id}, closed_at=now(), updated_at=now()
      WHERE request_id=${id}::uuid AND status='open'`;
    const [row] = await tx`SELECT * FROM plan_conversations WHERE request_id=${id}::uuid`;
    return stateDto(row);
  });
}

export async function sendAdminMessage(actor: Actor, id: string, raw: unknown) {
  const body = messageBody(raw);
  const { plan, message } = await sql.begin(async (tx) => {
    const plan = await loadPlan(id, tx, true);
    requireTalkStage(plan);
    await openConversationRow(tx, id, actor.id);
    const message = await addPlanLine(tx, { planId: id, authorId: actor.id, role: "admin", kind: "message", body });
    return { plan, message };
  });
  await tellOrganiser(plan, "New private message from WIBEZ", `plan-message:${message.id}`);
  return messageDto(message);
}

/**
 * The quote stays live, so give the organiser time to act on it: with under 12
 * hours left it gets a fresh 24. Returns the sentence to add to the decision.
 */
async function keepQuoteUsable(tx: DatabaseSql, plan: Row) {
  if (plan.status !== "quoted") return "";
  const [quote] = await tx`SELECT id, expires_at FROM quotes WHERE request_id=${plan.id} AND status='sent'
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE`;
  if (!quote) return "";
  if (new Date(quote.expires_at).getTime() >= Date.now() + EXTEND_IF_UNDER_MS) return " The quote stays as it is.";
  await tx`UPDATE quotes SET expires_at = now() + interval '24 hours' WHERE id=${quote.id}`;
  return " The quote stays as it is and now has another 24 hours.";
}

async function suggestionPlanId(suggestionId: string): Promise<string> {
  const [row] = await sql`SELECT request_id FROM plan_change_suggestions WHERE id=${suggestionId}::uuid`;
  if (!row) throw notFound("suggestion_not_found", "No such change request");
  return row.request_id as string;
}

async function openSuggestion(tx: DatabaseSql, suggestionId: string) {
  const [row] = await tx`SELECT * FROM plan_change_suggestions WHERE id=${suggestionId}::uuid FOR UPDATE`;
  if (row?.status !== "awaiting_admin") throw conflict("suggestion_not_open", "This change request has already been dealt with");
  return row;
}

export async function approveSuggestion(actor: Actor, suggestionId: string, raw: unknown) {
  const parsed = ApproveSuggestionSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Send needs_new_price as true or false, or nothing");
  const planId = await suggestionPlanId(suggestionId);
  const before = await loadPlan(planId);
  const result = await sql.begin(async (tx) => {
    // The new quote request counts against the organiser, so their account locks first, as in a quote request.
    const organiserId = organiserOf(before);
    await tx`SELECT id FROM users WHERE id=${organiserId} FOR UPDATE`;
    const plan = await loadPlan(planId, tx, true);
    if (organiserOf(plan) !== organiserId) throw conflict("organiser_changed", "The organiser changed. Reload and try again.");
    const suggestion = await openSuggestion(tx, suggestionId);
    const [group] = await tx`SELECT archived_at FROM groups WHERE id=${plan.group_id} FOR SHARE`;
    if (group?.archived_at) throw forbidden("group_archived", "This group is archived and read-only");

    const noteOnly = !suggestion.proposed_window && suggestion.proposed_headcount === null;
    const choice = parsed.data.needs_new_price;
    if (noteOnly && choice === undefined) throw badRequest("price_choice_required", "Say whether this note needs a new price");
    if (!noteOnly && choice === false) throw badRequest("invalid_body", "A change of time or number always needs a new price");
    const needsNewPrice = noteOnly ? choice! : true;

    const change = {
      ...(suggestion.proposed_window ? { chosen_window: suggestion.proposed_window } : {}),
      ...(suggestion.proposed_headcount !== null ? { headcount: suggestion.proposed_headcount as number } : {}),
    };
    refuseProblem(suggestionProblem({
      plan: plan as unknown as SuggestionPlanFacts, latestRevision: await latestRevision(tx, planId),
      // A redacted note still marks the request as a note, so the choice still applies.
      change: { ...change, note: noteOnly ? suggestion.note || "(removed)" : suggestion.note }, now: Date.now(), needsNewPrice,
    }));

    let quoteRequest: Row | null = null;
    let outcome: string;
    if (needsNewPrice) {
      const applied = await applyConfirmedChange(tx, plan, change, { organiserId, adminId: actor.id, intent: suggestion.id });
      quoteRequest = applied.quoteRequest;
      outcome = applied.withdrewQuote
        ? "Approved. The old quote was withdrawn and the plan is back in Review."
        : "Approved. The plan is updated and stays in Review.";
    } else {
      outcome = `Approved.${await keepQuoteUsable(tx, plan)}`;
    }
    const [row] = await tx`UPDATE plan_change_suggestions SET status='approved', needs_new_price=${needsNewPrice},
      admin_id=${actor.id}, decided_at=now(), quote_request_id=${quoteRequest?.id ?? null}, updated_at=now()
      WHERE id=${suggestionId}::uuid RETURNING *`;
    await addPlanLine(tx, { planId, authorId: actor.id, role: "admin", kind: "decision", body: outcome, suggestionId });
    return { suggestion: row!, quoteRequest };
  }).catch((error) => { throw toQueueError(error); });

  await recomputePriority(planId);
  const plan = await loadPlan(planId);
  await tellOrganiser(plan, "WIBEZ approved your change request", `suggestion:${suggestionId}:approved`);
  return {
    suggestion: suggestionDto(result.suggestion), request: plan,
    quote_request: result.quoteRequest ? quoteRequestDto(result.quoteRequest) : null,
  };
}

export async function refuseSuggestion(actor: Actor, suggestionId: string, raw: unknown) {
  const parsed = RefuseSuggestionSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Give a reason of up to 500 characters");
  const planId = await suggestionPlanId(suggestionId);
  const { plan, row } = await sql.begin(async (tx) => {
    const plan = await loadPlan(planId, tx, true);
    await openSuggestion(tx, suggestionId);
    const [row] = await tx`UPDATE plan_change_suggestions SET status='refused', admin_id=${actor.id},
      admin_reason=${parsed.data.reason}, decided_at=now(), updated_at=now() WHERE id=${suggestionId}::uuid RETURNING *`;
    const quote = await keepQuoteUsable(tx, plan);
    await addPlanLine(tx, { planId, authorId: actor.id, role: "admin", kind: "decision",
      body: `Not approved: ${parsed.data.reason}${quote ? `\n${quote.trim()}` : ""}`, suggestionId });
    return { plan, row: row! };
  }).catch((error) => { throw toQueueError(error); });
  await tellOrganiser(plan, "WIBEZ answered your change request", `suggestion:${suggestionId}:refused`);
  return suggestionDto(row);
}

/** Keeps a legacy plan's booking note: text typed at confirmation is added, never written over it. */
export async function addToBookingNote(tx: DatabaseSql, planId: string, authorId: string, text: string) {
  await addPlanLine(tx, { planId, authorId, role: "organiser", kind: "system", body: `Added to the booking note: ${text}` });
}
