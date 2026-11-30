/**
 * Refunds, the booked-cancellation fee and the no-show deposit
 * (docs/PLAN-LIFECYCLE.md, Money). Nothing here sends money: an admin makes
 * each transfer by hand and records it.
 *
 * Postgres (migration 0045) is what stops refunds exceeding a payment, makes the
 * full refund when a plan closes before Booked, and refuses to close a booked
 * plan without its fee. Lock order: plan, then refund, then payment.
 */
import {
  CancelBookingSchema, RefundCancelSchema, RefundSendSchema, allocateRefund, bookedCancellation, depositSettlement, planStage,
  type AdminRefund, type BookedAttention, type CancellationBreakdown, type PlanFacts, type PlanRefund, type Refundable, type RefundReason,
} from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { badRequest, conflict, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { enqueueNotification } from "./notification-delivery";
import { addPlanLine } from "./plan-conversation";
import { recomputePriority } from "./priority";
import { toQueueError } from "./request-queue";

type Row = Record<string, any>;
const iso = (value: string | Date | null) => (value === null ? null : new Date(value).toISOString());
const money = (cents: number) => `S$${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
const organiserOf = (plan: Row): string => plan.organiser_id ?? plan.created_by;

/** The line a cancel request starts with; the console's waiting list looks for it. */
export const CANCEL_REQUEST_LINE = "Asked WIBEZ to cancel this booked plan.";

async function lockPlan(tx: DatabaseSql, id: string): Promise<Row> {
  const [plan] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
  if (!plan) throw notFound("request_not_found", "No such plan");
  return plan;
}

/* ── reading ─────────────────────────────────────────────────────────────── */

/** What members of the group see: how much, why and whether it has been sent. */
export async function planRefunds(db: DatabaseSql, requestId: string): Promise<PlanRefund[]> {
  const rows = await db`SELECT amount_cents, status, reason FROM refunds
    WHERE request_id=${requestId}::uuid AND status<>'cancelled' ORDER BY created_at, id`;
  return rows.map((r) => ({ amount_cents: Number(r.amount_cents), status: r.status, reason: r.reason }));
}

export async function cancellationBreakdown(db: DatabaseSql, requestId: string): Promise<CancellationBreakdown | null> {
  const [row] = await db`SELECT venue_fee_cents, wibez_fee_cents, refund_cents FROM cancellation_charges WHERE request_id=${requestId}::uuid`;
  return row ? { venue_fee_cents: Number(row.venue_fee_cents), wibez_fee_cents: Number(row.wibez_fee_cents), refund_cents: Number(row.refund_cents) } : null;
}

export async function adminRefunds(filter: { status?: string; requestId?: string }): Promise<AdminRefund[]> {
  const { status, requestId } = filter;
  const rows = await sql`
    SELECT f.*, r.title, g.name AS group_name, u.display_name AS payer_name,
           p.reference AS payment_reference, p.rail, p.amount_cents AS payment_amount_cents,
           (f.status='cancelled' AND NOT EXISTS (SELECT 1 FROM refunds n WHERE n.replaces_id=f.id)) AS restorable
    FROM refunds f
    JOIN payments p ON p.id=f.payment_id
    JOIN users u ON u.id=p.user_id
    JOIN activity_requests r ON r.id=f.request_id
    JOIN groups g ON g.id=r.group_id
    WHERE TRUE
      ${status ? sql`AND f.status=${status}` : sql``}
      ${requestId ? sql`AND f.request_id=${requestId}::uuid` : sql``}
    ORDER BY f.created_at, f.id`;
  return rows.map((r) => ({
    id: r.id, request_id: r.request_id, payment_id: r.payment_id, amount_cents: Number(r.amount_cents), reason: r.reason, status: r.status,
    title: r.title, group_name: r.group_name, payer_name: r.payer_name, payment_reference: r.payment_reference, rail: r.rail,
    payment_amount_cents: Number(r.payment_amount_cents), bank_reference: r.bank_reference, note: r.note,
    created_at: iso(r.created_at)!, sent_at: iso(r.sent_at), restorable: r.restorable,
  }));
}

export async function listRefunds(status: string) {
  if (!["pending", "sent", "cancelled"].includes(status)) throw badRequest("unknown_status", `Not a refund status: ${status}`);
  return adminRefunds({ status });
}

/** Booked plans waiting on the admin to cancel. They are not in the queue, so they are listed here. */
export async function bookedAttention(): Promise<BookedAttention[]> {
  const rows = await sql`
    SELECT r.id AS request_id, r.title, g.name AS group_name,
      coalesce((SELECT p.kind='venue_fell_through' AND p.status='declined' FROM plan_change_proposals p
                WHERE p.request_id=r.id AND p.status<>'withdrawn' ORDER BY p.created_at DESC, p.id DESC LIMIT 1), false) AS declined,
      EXISTS (SELECT 1 FROM plan_messages m WHERE m.request_id=r.id AND m.kind='system' AND starts_with(m.body, ${CANCEL_REQUEST_LINE})
              AND NOT EXISTS (SELECT 1 FROM plan_conversations c WHERE c.request_id=r.id AND c.closed_at > m.created_at)) AS asked
    FROM activity_requests r JOIN groups g ON g.id=r.group_id
    WHERE r.status='booked'
    ORDER BY r.updated_at, r.id`;
  return rows.filter((r) => r.declined || r.asked).map((r) => ({
    request_id: r.request_id, title: r.title, group_name: r.group_name,
    why: r.declined ? "alternatives_declined" : "cancel_requested",
  }));
}

export async function tellAdmins(title: string, plan: Row, dedupeKey: string) {
  const admins = await sql`SELECT id FROM users WHERE role='admin' AND deleted_at IS NULL`;
  for (const admin of admins) {
    await enqueueNotification({
      userId: admin.id as string, category: "plan", title, body: String(plan.title), requestId: plan.id,
      dedupeKey, data: { url: `/requests/${plan.id}` },
    }).catch(() => console.error("[refunds] admin notification failed"));
  }
}

/* ── writing ─────────────────────────────────────────────────────────────── */

type HeldPayment = Refundable & { user_id: string; collection_mode: string };

/** Money still held for this plan, payment by payment, with the rows locked. */
async function heldPayments(tx: DatabaseSql, requestId: string): Promise<HeldPayment[]> {
  const payments = await tx`SELECT id, user_id, amount_cents, collection_mode, created_at FROM payments
    WHERE request_id=${requestId}::uuid AND kind='activity' AND status='captured' ORDER BY id FOR UPDATE`;
  const taken = await tx`SELECT payment_id, sum(amount_cents)::bigint AS cents FROM refunds
    WHERE request_id=${requestId}::uuid AND status<>'cancelled' GROUP BY payment_id`;
  const used = new Map(taken.map((r) => [r.payment_id as string, Number(r.cents)]));
  return payments.map((p) => ({
    id: p.id as string, user_id: p.user_id as string, collection_mode: p.collection_mode as string,
    created_at: p.created_at as Date, refundable_cents: Number(p.amount_cents) - (used.get(p.id as string) ?? 0),
  }));
}

async function addRefunds(tx: DatabaseSql, requestId: string, lines: { payment_id: string; amount_cents: number }[], reason: RefundReason) {
  for (const line of lines) {
    await tx`INSERT INTO refunds(request_id,payment_id,amount_cents,reason)
      VALUES(${requestId}::uuid,${line.payment_id}::uuid,${line.amount_cents},${reason})`;
  }
}

/**
 * Cancels a booked plan: the venue's fee as the admin entered it, plus WIBEZ's
 * 10% of it, are kept and the rest is owed back. When the venue fell through
 * there is no fee.
 */
export async function cancelBooking(actor: Actor, id: string, raw: unknown) {
  const parsed = CancelBookingSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Enter the venue's fee in whole cents, zero or more");
  const { venue_fee_cents, reason } = parsed.data;

  const plan = await sql.begin(async (tx) => {
    const plan = await lockPlan(tx, id);
    if (plan.status !== "booked") throw conflict("request_not_booked", "Only a booked plan is cancelled this way");
    const [settled] = await tx`SELECT 1 FROM deposit_settlements WHERE request_id=${id}::uuid`;
    if (settled) throw conflict("deposit_already_settled", "The deposit has been settled after the plan, so the booking can no longer be cancelled");
    // A withdrawn proposal says nothing either way, so it cannot lift the rule an earlier one set.
    const [latest] = await tx`SELECT kind, status FROM plan_change_proposals WHERE request_id=${id}::uuid AND status<>'withdrawn' ORDER BY created_at DESC, id DESC LIMIT 1`;
    const fellThrough = latest?.kind === "venue_fell_through" && ["open", "declined"].includes(latest.status as string);
    if (fellThrough && venue_fee_cents > 0) throw conflict("fee_not_allowed", "The venue fell through, so cancel with a fee of 0 and a full refund");

    const held = await heldPayments(tx, id);
    const result = bookedCancellation({ captured_cents: held.reduce((s, p) => s + p.refundable_cents, 0), venue_fee_cents });
    if (!result.ok) {
      if (result.error === "invalid_amount") throw badRequest("invalid_amount", "That is not a plausible amount");
      throw conflict("fee_exceeds_payment", "The fee plus WIBEZ's 10% is more than was received");
    }
    await tx`INSERT INTO cancellation_charges(request_id,captured_cents,venue_fee_cents,wibez_fee_cents,refund_cents,entered_by,reason)
      VALUES(${id}::uuid,${result.venue_fee_cents + result.wibez_fee_cents + result.refund_cents},${result.venue_fee_cents},
        ${result.wibez_fee_cents},${result.refund_cents},${actor.id},${reason || null})`;
    await tx`UPDATE bookings SET status='cancelled' WHERE request_id=${id}::uuid AND status<>'cancelled'`;
    await tx`SELECT transition_request(${id}::uuid,'cancelled'::request_status,${actor.id}::uuid,${reason || null})`;
    await addRefunds(tx, id, allocateRefund(held, result.refund_cents), fellThrough ? "venue_fell_through" : "cancelled_after_booking");
    await addPlanLine(tx, { planId: id, authorId: actor.id, role: "admin", kind: "system",
      body: `Booking cancelled. Venue fee ${money(result.venue_fee_cents)}, WIBEZ fee ${money(result.wibez_fee_cents)}, refund ${money(result.refund_cents)}.` });
    return plan;
  }).catch((error) => { throw toQueueError(error); });

  await recomputePriority(id);
  await enqueueNotification({
    userId: organiserOf(plan), category: "plan", title: "Your booking was cancelled", body: String(plan.title),
    requestId: id, dedupeKey: `booking-cancelled:${id}`, data: { url: `/requests/${id}` },
  }).catch(() => console.error("[refunds] notification failed"));
  const [request] = await sql`SELECT * FROM activity_requests WHERE id=${id}::uuid`;
  return { request: request!, cancellation: (await cancellationBreakdown(sql, id))!, refunds: await planRefunds(sql, id) };
}

/** Locks a refund's plan, then the refund. */
async function withRefund<T>(refundId: string, work: (tx: DatabaseSql, refund: Row) => Promise<T>): Promise<T> {
  const [found] = await sql`SELECT request_id FROM refunds WHERE id=${refundId}::uuid`;
  if (!found) throw notFound("refund_not_found", "No such refund");
  return sql.begin(async (tx) => {
    await lockPlan(tx, found.request_id as string);
    const [refund] = await tx`SELECT * FROM refunds WHERE id=${refundId}::uuid FOR UPDATE`;
    return work(tx, refund!);
  }).catch((error) => { throw toQueueError(error); }) as Promise<T>;
}

const notPending = () => conflict("refund_not_editable", "This refund has already been dealt with");

/** The admin has made the transfer by hand and says so. Records it once. */
export async function sendRefund(actor: Actor, refundId: string, raw: unknown) {
  const parsed = RefundSendSchema.safeParse(raw ?? {});
  if (!parsed.success) throw badRequest("invalid_body", "A bank reference of up to 100 characters and a note of up to 500 are optional");
  const { row, payerId, title } = await withRefund(refundId, async (tx, refund) => {
    if (refund.status !== "pending") throw notPending();
    const [payment] = await tx`SELECT * FROM payments WHERE id=${refund.payment_id} FOR UPDATE`;
    const [row] = await tx`UPDATE refunds SET status='sent', approved_by=${actor.id}, sent_at=now(),
      bank_reference=${parsed.data.bank_reference || null}, note=${parsed.data.note || null} WHERE id=${refundId}::uuid RETURNING *`;
    const [sent] = await tx`SELECT sum(amount_cents)::bigint AS cents FROM refunds WHERE payment_id=${refund.payment_id} AND status='sent'`;
    if (Number(sent!.cents) === Number(payment!.amount_cents)) {
      await tx`UPDATE payments SET status='refunded', refunded_at=now() WHERE id=${refund.payment_id}`;
    }
    const [plan] = await tx`SELECT title FROM activity_requests WHERE id=${refund.request_id}`;
    return { row: row!, payerId: payment!.user_id as string, title: plan!.title as string };
  });
  // Private, to whoever paid. The record is committed whether or not this arrives.
  await enqueueNotification({
    userId: payerId, category: "plan", title: "Refund sent", body: `WIBEZ recorded a refund of ${money(Number(row.amount_cents))} for ${title}.`,
    requestId: row.request_id as string, dedupeKey: `refund:${refundId}:sent`, data: { url: `/requests/${row.request_id}` },
  }).catch(() => console.error("[refunds] notification failed"));
  return row;
}

/** A correction: this refund should not be paid. It can be put back once. */
export async function cancelRefund(actor: Actor, refundId: string, raw: unknown) {
  const parsed = RefundCancelSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Say why, in up to 500 characters");
  return withRefund(refundId, async (tx, refund) => {
    if (refund.status !== "pending") throw notPending();
    const [row] = await tx`UPDATE refunds SET status='cancelled', approved_by=${actor.id}, note=${parsed.data.note} WHERE id=${refundId}::uuid RETURNING *`;
    return row!;
  });
}

export async function restoreRefund(refundId: string) {
  return withRefund(refundId, async (tx, refund) => {
    if (refund.status !== "cancelled") throw notPending();
    const [replaced] = await tx`SELECT 1 FROM refunds WHERE replaces_id=${refundId}::uuid`;
    if (replaced) throw notPending();
    const [row] = await tx`INSERT INTO refunds(request_id,payment_id,amount_cents,reason,replaces_id)
      VALUES(${refund.request_id},${refund.payment_id},${refund.amount_cents},${refund.reason},${refundId}::uuid) RETURNING *`;
    return row!;
  });
}

/**
 * After the plan's time: keep one head's deposit for each recorded no-show and
 * owe the rest back. With per-member collection a no-show's own share gets none
 * of it back while anybody who came still can.
 */
export async function settleDeposit(actor: Actor, id: string) {
  return sql.begin(async (tx) => {
    const plan = await lockPlan(tx, id);
    if (plan.status !== "booked" || planStage(plan as unknown as PlanFacts) !== "completed") {
      throw conflict("plan_not_finished", "Settle the deposit after a booked plan's time has passed");
    }
    const [quote] = await tx`SELECT deposit_per_head_cents, deposit_cents FROM quotes WHERE request_id=${id}::uuid AND status='accepted' ORDER BY created_at DESC LIMIT 1`;
    if (!quote || Number(quote.deposit_cents) <= 0) throw conflict("no_deposit", "This plan has no deposit");
    const [already] = await tx`SELECT 1 FROM deposit_settlements WHERE request_id=${id}::uuid`;
    if (already) throw conflict("deposit_already_settled", "The deposit has already been settled");
    const attendance = await tx`SELECT user_id, outcome FROM attendance WHERE request_id=${id}::uuid`;
    if (attendance.length === 0) throw conflict("attendance_not_recorded", "Record who attended first");
    const absent = new Set(attendance.filter((a) => a.outcome === "no_show").map((a) => a.user_id as string));

    const perHead = Number(quote.deposit_per_head_cents);
    const result = depositSettlement({ deposit_per_head_cents: perHead, headcount: Number(quote.deposit_cents) / perHead, no_show_count: absent.size });
    const noShows = Math.min(absent.size, Number(quote.deposit_cents) / perHead);

    const held = await heldPayments(tx, id);
    const perMember = held.some((p) => p.collection_mode === "per_member");
    const first = perMember ? held.filter((p) => !absent.has(p.user_id)) : held;
    const rest = held.filter((p) => !first.includes(p));
    const room = (rows: HeldPayment[]) => rows.reduce((s, p) => s + p.refundable_cents, 0);
    const toFirst = Math.min(result.refund_cents, room(first));
    const lines = [...allocateRefund(first, toFirst), ...allocateRefund(rest, Math.min(result.refund_cents - toFirst, room(rest)))];

    const [settlement] = await tx`INSERT INTO deposit_settlements(request_id,no_show_count,charged_cents,refund_cents,settled_by)
      VALUES(${id}::uuid,${noShows},${result.charged_cents},${result.refund_cents},${actor.id}) RETURNING *`;
    await addRefunds(tx, id, lines, "deposit_returned");
    return { settlement: settlement!, refunds: await planRefunds(tx, id) };
  }).catch((error) => { throw toQueueError(error); });
}
