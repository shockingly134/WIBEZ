import type { CancellationBreakdown, PaymentSummary, PlanRefund, ProposalOption } from "@wibez/core";
import { money, sgTime } from "./format";
import { CANCEL_CONFIRM } from "./plan-page";

/** Words for refunds, fees and proposed changes. No network, no React. */

/** "Sent" only once a WIBEZ admin has recorded the transfer. */
export function refundLine(refund: PlanRefund): string {
  const what = refund.reason === "deposit_returned" ? "Deposit refund" : "Refund";
  return `${what} of ${money(refund.amount_cents)} · ${refund.status === "sent" ? "sent" : "waiting for WIBEZ"}`;
}

export function cancellationLines(c: CancellationBreakdown): [string, string][] {
  return [
    ["Venue's cancellation fee", money(c.venue_fee_cents)],
    ["WIBEZ fee (10% of it)", money(c.wibez_fee_cents)],
    ["Refunded to the group", money(c.refund_cents)],
  ];
}

export function optionDetail(option: ProposalOption): string {
  const parts = [
    ...(option.chosen_window ? [sgTime(option.chosen_window.start, { weekday: "short" })] : []),
    option.extra_cents > 0 ? `${money(option.extra_cents)} more` : "No extra cost",
  ];
  return parts.join(" · ");
}

export const FEE_COPY = "The venue may charge a cancellation fee. WIBEZ adds 10% of that fee; the rest of your payment is refunded.";

/** What cancelling before Booked means, including for money already sent. */
export function cancelConfirm(plan: { payment_summary?: PaymentSummary }): { title: string; message: string } {
  const { captured_cents = 0, claimed_cents = 0 } = plan.payment_summary ?? {};
  const refund = captured_cents > 0 ? " Money WIBEZ has received for it is refunded in full once WIBEZ approves it."
    : claimed_cents > 0 ? " If a transfer arrives, WIBEZ refunds it in full." : "";
  return { title: CANCEL_CONFIRM.title, message: `${CANCEL_CONFIRM.message}${refund}` };
}
