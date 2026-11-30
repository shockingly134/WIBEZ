/**
 * Admin-proposed changes to a paid plan, a venue that falls through, and a
 * request to cancel a booking (docs/PLAN-LIFECYCLE.md, "After the quote is
 * accepted"). The admin proposes; the current organiser takes an option or
 * turns it down. Lock order: account, plan, proposal.
 */
import {
  CreateProposalSchema, RespondProposalSchema, isStewardRole,
  type ChangeProposal, type ProposalOption,
} from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { requireMember } from "./groups";
import { enqueueNotification } from "./notification-delivery";
import { addPlanLine, organiserWrite, withdrawOpenSuggestions } from "./plan-conversation";
import { recomputePriority } from "./priority";
import { requireQuoteTime } from "./quote-workflow";
import { CANCEL_REQUEST_LINE, tellAdmins } from "./refunds";
import { toQueueError } from "./request-queue";

type Row = Record<string, any>;
const MAX_CENTS = 2_147_483_647;
const organiserOf = (plan: Row): string => plan.organiser_id ?? plan.created_by;

export function proposalDto(row: Row): ChangeProposal {
  return {
    id: row.id, request_id: row.request_id, kind: row.kind, message: row.message, options: row.options as ProposalOption[],
    status: row.status, chosen_index: row.chosen_index,
    responded_at: row.responded_at ? new Date(row.responded_at).toISOString() : null,
    created_at: new Date(row.created_at).toISOString(),
  };
}

export async function planProposals(db: DatabaseSql, requestId: string): Promise<ChangeProposal[]> {
  const rows = await db`SELECT * FROM plan_change_proposals WHERE request_id=${requestId}::uuid ORDER BY created_at DESC, id DESC`;
  return rows.map(proposalDto);
}

async function lockPlan(tx: DatabaseSql, id: string): Promise<Row> {
  const [plan] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
  if (!plan) throw notFound("request_not_found", "No such plan");
  return plan;
}

const notOpen = () => conflict("proposal_not_open", "This proposal has already been dealt with");

async function openProposal(tx: DatabaseSql, planId: string, proposalId: string) {
  const [row] = await tx`SELECT * FROM plan_change_proposals WHERE id=${proposalId}::uuid AND request_id=${planId}::uuid FOR UPDATE`;
  if (!row) throw notFound("proposal_not_found", "No such proposal");
  if (row.status !== "open") throw notOpen();
  return row;
}

export async function createProposal(actor: Actor, id: string, raw: unknown) {
  const parsed = CreateProposalSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_proposal", "Send a message and one to three options, each with a label and an extra cost of zero or more");
  const { kind, message } = parsed.data;
  const options = parsed.data.options.map((o) => {
    if (!o.chosen_window) return o;
    requireQuoteTime(o.chosen_window);
    return { ...o, chosen_window: { start: new Date(o.chosen_window.start).toISOString(), end: new Date(o.chosen_window.end).toISOString() } };
  });

  const { plan, row } = await sql.begin(async (tx) => {
    const plan = await lockPlan(tx, id);
    const [money] = await tx`SELECT coalesce(plan_amount_due(${id}::uuid), 0) AS due, plan_settled_cents(${id}::uuid) AS settled`;
    const due = Number(money!.due);
    // Before booking only a fully paid plan; after booking only a venue that cannot honour it.
    const allowed = (plan.status === "accepted" && due > 0 && Number(money!.settled) >= due)
      || (plan.status === "booked" && kind === "venue_fell_through");
    if (!allowed) throw conflict("proposal_wrong_stage", "Propose changes to a fully paid plan awaiting booking, or when a booked venue falls through");
    if (options.some((o) => due + o.extra_cents > MAX_CENTS)) throw badRequest("total_out_of_range", "That total is not a plausible amount");
    const [open] = await tx`SELECT 1 FROM plan_change_proposals WHERE request_id=${id}::uuid AND status='open'`;
    if (open) throw conflict("proposal_in_progress", "A proposal is already waiting for the organiser");
    const [row] = await tx`INSERT INTO plan_change_proposals(request_id,kind,proposed_by,message,options)
      VALUES(${id}::uuid,${kind},${actor.id},${message},${JSON.stringify(options)}) RETURNING *`;
    await addPlanLine(tx, { planId: id, authorId: actor.id, role: "admin", kind: "system",
      body: `${kind === "venue_fell_through" ? "The venue fell through." : "Proposed change."} ${message}` });
    return { plan, row: row! };
  }).catch((error) => { throw toQueueError(error); });

  await enqueueNotification({
    userId: organiserOf(plan), category: "plan", title: "WIBEZ needs your decision", body: String(plan.title),
    requestId: id, dedupeKey: `proposal:${row.id}`, data: { url: `/requests/${id}` },
  }).catch(() => console.error("[change-proposals] notification failed"));
  return proposalDto(row);
}

export async function withdrawProposal(actor: Actor, id: string, proposalId: string) {
  return sql.begin(async (tx) => {
    await lockPlan(tx, id);
    await openProposal(tx, id, proposalId);
    const [row] = await tx`UPDATE plan_change_proposals SET status='withdrawn', responded_by=${actor.id}, responded_at=now()
      WHERE id=${proposalId}::uuid RETURNING *`;
    await addPlanLine(tx, { planId: id, authorId: actor.id, role: "admin", kind: "system", body: "Proposal withdrawn." });
    return proposalDto(row!);
  }).catch((error) => { throw toQueueError(error); });
}

export async function respondToProposal(actor: Actor, id: string, proposalId: string, raw: unknown) {
  await organiserWrite(actor, id);
  const parsed = RespondProposalSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Accept one of the options, or cancel");
  const choice = parsed.data;

  const { plan, row, declinedAfterBooking } = await sql.begin(async (tx) => {
    await tx`SELECT id FROM users WHERE id=${actor.id} FOR UPDATE`;
    const plan = await lockPlan(tx, id);
    if (organiserOf(plan) !== actor.id) throw forbidden("plan_organiser_required", "The organiser changed");
    const proposal = await openProposal(tx, id, proposalId);
    if (!["accepted", "booked"].includes(plan.status as string)) throw notOpen();

    if (choice.choice === "accept") {
      const option = (proposal.options as ProposalOption[])[choice.option_index];
      if (!option) throw badRequest("invalid_option", "Choose one of the options offered");
      if (option.chosen_window) {
        if (Date.parse(option.chosen_window.start) <= Date.now()) throw conflict("proposal_time_passed", "That time has already passed");
        // A new time keeps who said "in" (migration 0042).
        await tx`SELECT set_config('wibez.carry_votes','on',true)`;
        await tx`UPDATE activity_requests SET preferred_windows=${JSON.stringify([{ ...option.chosen_window, preference: 0 }])},
          selected_window_index=0, updated_at=now() WHERE id=${id}::uuid`;
      }
      const [row] = await tx`UPDATE plan_change_proposals SET status='accepted', chosen_index=${choice.option_index},
        responded_by=${actor.id}, responded_at=now() WHERE id=${proposalId}::uuid RETURNING *`;
      await addPlanLine(tx, { planId: id, authorId: actor.id, role: "organiser", kind: "system", body: `Accepted: ${option.label}` });
      return { plan, row: row!, declinedAfterBooking: false };
    }

    const [row] = await tx`UPDATE plan_change_proposals SET status='declined', responded_by=${actor.id}, responded_at=now()
      WHERE id=${proposalId}::uuid RETURNING *`;
    if (plan.status === "accepted") {
      await addPlanLine(tx, { planId: id, authorId: actor.id, role: "organiser", kind: "system", body: "Declined, and cancelled the plan for a full refund." });
      // The close trigger writes the full refunds with this reason.
      await tx`SELECT set_config('wibez.refund_reason',${proposal.kind === "venue_fell_through" ? "venue_fell_through" : "proposal_declined"},true)`;
      await tx`SELECT transition_request(${id}::uuid,'cancelled'::request_status,${actor.id}::uuid,NULL)`;
      await withdrawOpenSuggestions(tx, id, "The plan was cancelled, so the open change request was withdrawn.");
      return { plan, row: row!, declinedAfterBooking: false };
    }
    // A booked plan is closed only by the admin, who cancels with no fee.
    await addPlanLine(tx, { planId: id, authorId: actor.id, role: "organiser", kind: "system",
      body: "Declined the alternatives. Please cancel with a full refund." });
    return { plan, row: row!, declinedAfterBooking: true };
  }).catch((error) => { throw toQueueError(error); });

  await recomputePriority(id);
  if (declinedAfterBooking) await tellAdmins("Alternatives declined: cancel and refund", plan, `proposal:${proposalId}:declined`);
  return proposalDto(row);
}

/** The organiser, or the group's owner or an admin, asks WIBEZ to cancel a booked plan. */
export async function askToCancel(actor: Actor, id: string, raw: unknown) {
  const [found] = await sql`SELECT group_id, organiser_id, created_by FROM activity_requests WHERE id=${id}::uuid`;
  if (!found) throw notFound("request_not_found", "No such plan");
  const role = await requireMember(found.group_id as string, actor);
  const isOrganiser = organiserOf(found) === actor.id;
  if (!isStewardRole({ isOrganiser, role })) throw forbidden("plan_organiser_required", "Only this plan's organiser or a group owner or admin can do that");
  const note = raw && typeof raw === "object" && "note" in raw ? (raw as { note?: unknown }).note : undefined;
  if (note !== undefined && (typeof note !== "string" || note.length > 500)) throw badRequest("invalid_body", "A note of up to 500 characters is optional");

  const { plan, lineId } = await sql.begin(async (tx) => {
    const plan = await lockPlan(tx, id);
    if (plan.status !== "booked") throw conflict("request_not_booked", "Only a booked plan needs WIBEZ to cancel it");
    if (await cancelRequested(tx, id)) return { plan, lineId: null };
    const line = await addPlanLine(tx, { planId: id, authorId: actor.id, role: isOrganiser ? "organiser" : "system", kind: "system",
      body: typeof note === "string" && note.trim() ? `${CANCEL_REQUEST_LINE} Note: ${note.trim()}` : CANCEL_REQUEST_LINE });
    return { plan, lineId: line.id as string };
  }).catch((error) => { throw toQueueError(error); });

  if (lineId) await tellAdmins("Cancellation requested", plan, `cancel-request:${lineId}`);
  return { created: !!lineId };
}

/** A request still waiting: one the admin has not closed the conversation on. */
export async function cancelRequested(db: DatabaseSql, id: string): Promise<boolean> {
  const [row] = await db`SELECT 1 FROM plan_messages m WHERE m.request_id=${id}::uuid AND m.kind='system'
    AND starts_with(m.body, ${CANCEL_REQUEST_LINE})
    AND NOT EXISTS (SELECT 1 FROM plan_conversations c WHERE c.request_id=m.request_id AND c.closed_at > m.created_at)`;
  return !!row;
}
