import type { PaymentSummary } from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { enqueueNotification } from "./notification-delivery";

export type PlanPayment = { paid: boolean; payment_summary: PaymentSummary };

/**
 * What each plan owes and what has landed, in integer cents. Due is the accepted
 * quote's total plus any accepted extra costs (0 before a quote is accepted).
 * Captured is money an admin has seen arrive, including any since refunded;
 * claimed is a member saying they sent it, which counts for nothing until then.
 * `paid` uses the same Postgres sums as booking (guard P0042): captured, less
 * refunds other than a returned deposit, covers what is due.
 */
export async function paymentSummaries(db: DatabaseSql, requestIds: string[]): Promise<Map<string, PlanPayment>> {
  if (requestIds.length === 0) return new Map();
  const rows = await db`
    SELECT r.id,
      coalesce(plan_amount_due(r.id), 0) AS due_cents,
      plan_settled_cents(r.id) AS settled_cents,
      coalesce(sum(p.amount_cents) FILTER (WHERE p.status IN ('captured','refunded')), 0) AS captured_cents,
      coalesce(sum(p.amount_cents) FILTER (WHERE p.status = 'authorized'), 0) AS claimed_cents
    FROM activity_requests r
    LEFT JOIN payments p ON p.request_id = r.id AND p.kind = 'activity'
    WHERE r.id = ANY(${requestIds}::uuid[])
    GROUP BY r.id`;
  return new Map(rows.map((row) => {
    // Sums arrive as bigint strings; they are whole cents.
    const payment_summary = {
      due_cents: Number(row.due_cents),
      captured_cents: Number(row.captured_cents),
      claimed_cents: Number(row.claimed_cents),
    };
    const paid = payment_summary.due_cents > 0 && Number(row.settled_cents) >= payment_summary.due_cents;
    return [row.id as string, { paid, payment_summary }];
  }));
}

/**
 * For taking another transfer: what is still owed, and whether only an accepted
 * extra cost is left. The quote's deadline governs the quote; once it is covered,
 * an extra cost agreed later has no deadline of its own.
 */
export async function amountOutstanding(db: DatabaseSql, requestId: string, quoteTotalCents: number) {
  const [row] = await db`SELECT coalesce(plan_amount_due(${requestId}::uuid), 0) AS due, plan_settled_cents(${requestId}::uuid) AS settled`;
  const due = Number(row!.due), settled = Number(row!.settled);
  return { outstanding: Math.max(0, due - settled), extrasOnly: settled >= quoteTotalCents && due > settled };
}

/**
 * Tells the payer and the organiser, on their own devices only, that WIBEZ has
 * received money. No group id: a muted group must not silence it. The body
 * carries the plan title and nothing the payer wrote.
 */
export async function notifyPaymentReceived(payment: {
  id: string; payerId: string; organiserId: string; requestId: string; title: string; closed: boolean;
}) {
  const body = payment.closed
    ? `WIBEZ received a payment for ${payment.title}. This plan is closed, so WIBEZ will refund it.`
    : `WIBEZ received a payment for ${payment.title}.`;
  for (const userId of new Set([payment.payerId, payment.organiserId])) {
    await enqueueNotification({
      userId, category: "plan", title: "Payment received", body, requestId: payment.requestId,
      dedupeKey: `payment:${payment.id}:captured`, data: { url: `/requests/${payment.requestId}` },
    });
  }
}
