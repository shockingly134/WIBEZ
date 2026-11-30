import { formatCentsSGD, sgTime } from "@/lib/api";
import type { AdminRefund } from "@wibez/core";

const BUTTON = "bg-neutral-800 hover:bg-neutral-700 transition text-white px-3 py-2 rounded-lg text-sm";
const FIELD = "rounded-lg border border-neutral-800 bg-transparent p-2 text-sm";

export const REFUND_NOTICE: Record<string, string> = {
  sent: "Recorded as sent. The payer is told privately.",
  cancelled: "Refund cancelled.",
  restored: "Refund put back.",
};

export const REFUND_REASON: Record<AdminRefund["reason"], string> = {
  closed_before_booking: "Closed before booking",
  cancelled_after_booking: "Booking cancelled",
  venue_fell_through: "Venue fell through",
  proposal_declined: "Organiser declined a proposed change",
  deposit_returned: "No-show deposit returned",
};

/** One refund. Nothing here moves money: it records a transfer the admin made. */
export function RefundRow({ refund }: { refund: AdminRefund }) {
  const action = (name: string) => `/admin/refunds/${refund.id}/${name}`;
  return (
    <div className="space-y-2 rounded-lg border border-neutral-800 p-4 text-sm">
      <p>
        <strong>{formatCentsSGD(refund.amount_cents)}</strong> to {refund.payer_name}
        <span className="text-neutral-500"> · {REFUND_REASON[refund.reason]} · {sgTime(refund.created_at)}</span>
      </p>
      <p className="text-neutral-400">
        <a href={`/admin/requests/${refund.request_id}`} className="underline underline-offset-4">{refund.title}</a> · {refund.group_name} · paid {formatCentsSGD(refund.payment_amount_cents)} by {refund.rail === "paynow" ? "PayNow" : "card checkout"}
        {refund.payment_reference && <> · reference <span className="font-mono">{refund.payment_reference}</span></>}
      </p>
      {refund.note && <p className="text-neutral-400">Note: {refund.note}</p>}
      {refund.status === "pending" && (
        <>
          <form action={action("send")} method="post" className="flex flex-wrap items-center gap-2">
            <input name="bank_reference" maxLength={100} aria-label="Bank reference of your transfer" placeholder="Your transfer's reference" className={FIELD} />
            <label className="flex items-center gap-2 text-neutral-300">
              <input type="checkbox" required /> I have sent {formatCentsSGD(refund.amount_cents)}
            </label>
            <button type="submit" className={BUTTON}>Mark sent</button>
          </form>
          <form action={action("cancel")} method="post" className="flex flex-wrap items-center gap-2">
            <input name="note" required maxLength={500} aria-label="Why this refund should not be paid" placeholder="Why it should not be paid" className={FIELD} />
            <button type="submit" className={BUTTON}>Cancel this refund</button>
          </form>
        </>
      )}
      {refund.status === "cancelled" && refund.restorable && (
        <form action={action("restore")} method="post"><button type="submit" className={BUTTON}>Put it back</button></form>
      )}
      {refund.status === "sent" && refund.sent_at && (
        <p className="text-neutral-500">Sent {sgTime(refund.sent_at)}{refund.bank_reference && ` · ${refund.bank_reference}`}</p>
      )}
    </div>
  );
}
