import { formatCentsSGD, sgTime } from "@/lib/api";
import type { AdminPayment } from "@wibez/core";

const BUTTON = "bg-neutral-800 hover:bg-neutral-700 transition text-white px-3 py-2 rounded-lg text-sm";

export const PAYMENT_NOTICE: Record<string, string> = {
  received: "Marked as received.",
  not_received: "Marked as not received. The group can send it again.",
  refund: "Marked as received. This plan is closed, so a pending refund was added. Send it by hand, then mark it sent under Refunds.",
  booking_cancelled: "Booking cancelled. Send any refunds by hand, then mark them sent.",
  proposed: "Sent to the organiser.",
  proposal_withdrawn: "Proposal withdrawn.",
  attendance: "Attendance saved.",
  deposit_settled: "Deposit settled. Send the refunds by hand, then mark them sent.",
  booked: "Booking recorded.",
};

/**
 * One transfer to check against the bank account. Nothing here moves money: it
 * records what the admin saw. The API checks the admin role again.
 */
export function PaymentClaim({ payment, requestId, from }: {
  payment: AdminPayment; requestId: string; from: "queue" | "request";
}) {
  return (
    <div className="space-y-2 border-t border-neutral-800/60 pt-3 text-sm">
      <p>
        <span className="font-mono">{payment.reference ?? "no reference"}</span>
        <span className="text-neutral-500"> · {payment.payer_name} · asked for {formatCentsSGD(payment.amount_cents)} · {sgTime(payment.created_at)}</span>
      </p>
      <p className="text-neutral-400">{payment.status === "authorized" ? "Says they’ve paid." : "QR shown, not marked as paid yet."}</p>
      {payment.payer_note && <p className="text-neutral-400">Note: {payment.payer_note}</p>}
      {payment.rail !== "paynow" ? (
        <p className="text-neutral-500">Card checkout manages this payment.</p>
      ) : (
        <form action={`/admin/payments/${payment.id}/confirm`} method="post" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="request_id" value={requestId} />
          <input type="hidden" name="from" value={from} />
          <label className="text-xs text-neutral-500">
            Amount in the account (S$)
            <input name="amount" inputMode="decimal" defaultValue={(payment.amount_cents / 100).toFixed(2)}
              className="mt-1 block w-32 rounded-lg border border-neutral-800 bg-transparent p-2 text-sm text-neutral-100" />
          </label>
          <button type="submit" name="received" value="true" className={BUTTON}>Received</button>
          <button type="submit" name="received" value="false" className={BUTTON}>Not received</button>
        </form>
      )}
    </div>
  );
}
