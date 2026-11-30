/**
 * Refunds, the booked-cancellation fee, the no-show deposit and admin-proposed
 * changes (docs/PLAN-LIFECYCLE.md, Money). Pure arithmetic on integer cents.
 *
 * Nothing here, or anywhere in WIBEZ, sends money: a refund is a bank transfer
 * an admin makes by hand and then records.
 */
import { z } from "zod";
import { QuoteWindowSchema } from "./quote-workflow";

/** The cents columns are int4. */
const MAX_CENTS = 2_147_483_647;
const isCents = (value: number, max = MAX_CENTS) => Number.isSafeInteger(value) && value >= 0 && value <= max;

export const WIBEZ_CANCELLATION_SHARE_PERCENT = 10;

export type BookedCancellation =
  | { ok: true; venue_fee_cents: number; wibez_fee_cents: number; refund_cents: number }
  | { ok: false; error: "fee_exceeds_payment" | "invalid_amount" };

/**
 * Cancelling after Booked costs the venue's fee plus 10% of that fee, which
 * WIBEZ keeps; the rest of what was received is refunded. The 10% is rounded
 * down (DECISIONS 2026-11-29). Postgres checks the same sum.
 */
export function bookedCancellation({ captured_cents, venue_fee_cents }: { captured_cents: number; venue_fee_cents: number }): BookedCancellation {
  if (!isCents(captured_cents) || !isCents(venue_fee_cents)) return { ok: false, error: "invalid_amount" };
  const wibez_fee_cents = Math.floor((venue_fee_cents * WIBEZ_CANCELLATION_SHARE_PERCENT) / 100);
  const refund_cents = captured_cents - venue_fee_cents - wibez_fee_cents;
  if (refund_cents < 0) return { ok: false, error: "fee_exceeds_payment" };
  return { ok: true, venue_fee_cents, wibez_fee_cents, refund_cents };
}

export type Refundable = { id: string; refundable_cents: number; created_at: string | Date };

/**
 * Splits a refund across the payments the money came from, in proportion to
 * what is left on each (largest remainder; ties go to the older payment, then
 * the lower id). The lines sum to the total and none exceeds its payment.
 */
export function allocateRefund(payments: readonly Refundable[], total_cents: number): { payment_id: string; amount_cents: number }[] {
  if (!Number.isSafeInteger(total_cents) || total_cents < 0) throw new Error("A refund is a whole, non-negative number of cents");
  if (payments.some((p) => !Number.isSafeInteger(p.refundable_cents) || p.refundable_cents < 0)) {
    throw new Error("A payment cannot have a negative or fractional amount left");
  }
  const available = payments.reduce((sum, p) => sum + BigInt(p.refundable_cents), 0n);
  const total = BigInt(total_cents);
  if (total > available) throw new Error("A refund cannot exceed the money received");
  if (total === 0n) return [];

  // BigInt: total times one payment can pass 2^53.
  const sorted = [...payments].sort((a, b) =>
    new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const lines = sorted.map((p) => {
    const share = total * BigInt(p.refundable_cents);
    return { payment_id: p.id, amount: share / available, remainder: share % available };
  });
  let left = total - lines.reduce((sum, l) => sum + l.amount, 0n);
  // Array.sort is stable, so equal remainders keep the age order above.
  for (const line of [...lines].sort((a, b) => (a.remainder > b.remainder ? -1 : a.remainder < b.remainder ? 1 : 0))) {
    if (left === 0n) break;
    line.amount += 1n;
    left -= 1n;
  }
  return lines.filter((l) => l.amount > 0n).map((l) => ({ payment_id: l.payment_id, amount_cents: Number(l.amount) }));
}

/** After the plan's time: the deposit is kept for each no-show, up to the number booked, and the rest returned. */
export function depositSettlement({ deposit_per_head_cents, headcount, no_show_count }: {
  deposit_per_head_cents: number; headcount: number; no_show_count: number;
}) {
  if (![deposit_per_head_cents, headcount, no_show_count].every((n) => isCents(n)) || !isCents(deposit_per_head_cents * headcount)) {
    throw new Error("Deposit figures are whole, non-negative numbers");
  }
  const charged_cents = deposit_per_head_cents * Math.min(no_show_count, headcount);
  return { charged_cents, refund_cents: deposit_per_head_cents * headcount - charged_cents };
}

/* ── records ─────────────────────────────────────────────────────────────── */

export const REFUND_REASONS = [
  "closed_before_booking", "cancelled_after_booking", "venue_fell_through", "proposal_declined", "deposit_returned",
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];
export type RefundStatus = "pending" | "sent" | "cancelled";

/** What any member of the group sees about a refund on their plan. */
export type PlanRefund = { amount_cents: number; status: RefundStatus; reason: RefundReason };

/** The console's row: which payment to send the money back for. */
export type AdminRefund = PlanRefund & {
  id: string; request_id: string; payment_id: string; title: string; group_name: string;
  payer_name: string; payment_reference: string | null; rail: string; payment_amount_cents: number;
  bank_reference: string | null; note: string | null; created_at: string; sent_at: string | null;
  /** A cancelled refund can be put back once. */
  restorable: boolean;
};

export type CancellationBreakdown = { venue_fee_cents: number; wibez_fee_cents: number; refund_cents: number };

export type ProposalKind = "change" | "venue_fell_through";
export type ProposalOption = { label: string; chosen_window?: { start: string; end: string }; extra_cents: number };
export type ChangeProposal = {
  id: string; request_id: string; kind: ProposalKind; message: string; options: ProposalOption[];
  status: "open" | "accepted" | "declined" | "withdrawn"; chosen_index: number | null;
  responded_at: string | null; created_at: string;
};

/** A booked plan whose organiser or group is waiting on the admin to cancel it. */
export type BookedAttention = { request_id: string; title: string; group_name: string; why: "cancel_requested" | "alternatives_declined" };

const cents = z.number().int().nonnegative().max(MAX_CENTS);
const note = z.string().trim().max(500);

export const CancelBookingSchema = z.object({ venue_fee_cents: cents, reason: note.optional() }).strict();
export type CancelBookingInput = z.infer<typeof CancelBookingSchema>;

export const ProposalOptionSchema = z.object({
  label: z.string().trim().min(1).max(120),
  chosen_window: QuoteWindowSchema.optional(),
  extra_cents: cents,
}).strict();
export const CreateProposalSchema = z.object({
  kind: z.enum(["change", "venue_fell_through"]),
  message: z.string().trim().min(1).max(1000),
  options: z.array(ProposalOptionSchema).min(1).max(3),
}).strict();
export type CreateProposalInput = z.infer<typeof CreateProposalSchema>;

export const RespondProposalSchema = z.discriminatedUnion("choice", [
  z.object({ choice: z.literal("accept"), option_index: z.number().int().min(0).max(2) }).strict(),
  z.object({ choice: z.literal("cancel") }).strict(),
]);
export type RespondProposalInput = z.infer<typeof RespondProposalSchema>;

export const RefundSendSchema = z.object({ bank_reference: z.string().trim().max(100).optional(), note: note.optional() }).strict();
export type RefundSendInput = z.infer<typeof RefundSendSchema>;
export const RefundCancelSchema = z.object({ note: note.min(1) }).strict();
