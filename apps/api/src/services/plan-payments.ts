import type { PaymentSummary } from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { enqueueNotification } from "./notification-delivery";

export type PlanPayment = { paid: boolean; payment_summary: PaymentSummary };

/**
 * What each plan owes and what has landed, in integer cents. Due is the accepted
 * quote's total (0 before one is accepted). Captured is money an admin has seen
 * in the account; claimed is a member saying they sent it, which counts for
 * nothing until then. `paid` uses the same sum as booking (guard P0042).
 */
export async function paymentSummaries(db: DatabaseSql, requestIds: string[]): Promise<Map<string, PlanPayment>> {
  if (requestIds.length === 0) return new Map();
  const rows = await db`
    SELECT r.id,
      coalesce((SELECT q.total_cents FROM quotes q WHERE q.request_id = r.id AND q.status = 'accepted'
                ORDER BY q.created_at DESC LIMIT 1), 0) AS due_cents,
      coalesce(sum(p.amount_cents) FILTER (WHERE p.status = 'captured'), 0) AS captured_cents,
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
    const paid = payment_summary.due_cents > 0 && payment_summary.captured_cents >= payment_summary.due_cents;
    return [row.id as string, { paid, payment_summary }];
  }));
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
    ? `WIBEZ received a payment for ${payment.title}. This plan is closed, so it needs a refund from WIBEZ.`
    : `WIBEZ received a payment for ${payment.title}.`;
  for (const userId of new Set([payment.payerId, payment.organiserId])) {
    await enqueueNotification({
      userId, category: "plan", title: "Payment received", body, requestId: payment.requestId,
      dedupeKey: `payment:${payment.id}:captured`, data: { url: `/requests/${payment.requestId}` },
    });
  }
}
