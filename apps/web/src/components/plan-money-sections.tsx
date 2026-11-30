import { formatCentsSGD, sgTime } from "@/lib/api";
import { RefundRow } from "@/components/refund-row";
import { chosenTime, planStage, type AdminRefund, type CancellationBreakdown, type ChangeProposal, type PlanFacts } from "@wibez/core";

const BUTTON = "bg-neutral-800 hover:bg-neutral-700 transition text-white px-3 py-2 rounded-lg text-sm";
const FIELD = "w-full rounded-lg border border-neutral-800 bg-transparent p-2 text-sm";
const SECTION = "rounded-lg border border-neutral-800 p-4 space-y-3";

export type MoneyDetail = {
  paid: boolean;
  quotes: Record<string, any>[];
  members: { id: string; display_name: string; vote: string | null }[];
  refunds: AdminRefund[];
  cancellation: CancellationBreakdown | null;
  proposals: ChangeProposal[];
  attendance: { user_id: string; outcome: string }[];
  deposit_settlement: { no_show_count: number; charged_cents: number; refund_cents: number; settled_at: string } | null;
};

const PROPOSAL_STATUS: Record<ChangeProposal["status"], string> = {
  open: "Waiting for the organiser", accepted: "Accepted", declined: "Declined", withdrawn: "Withdrawn",
};

/** Proposals, cancelling a booking, the deposit and refunds for one plan. The API checks every action again. */
export function PlanMoneySections({ id, plan, detail }: { id: string; plan: PlanFacts & { status: string }; detail: MoneyDetail }) {
  const booked = plan.status === "booked";
  const open = detail.proposals.find((p) => p.status === "open");
  const canPropose = !open && ((plan.status === "accepted" && detail.paid) || booked);
  const deposit = Number(detail.quotes.find((q) => q.status === "accepted")?.deposit_cents ?? 0);
  const finished = booked && !!chosenTime(plan) && planStage(plan) === "completed";
  const latest = detail.proposals.find((p) => p.status !== "withdrawn");
  const fellThrough = latest?.kind === "venue_fell_through" && ["open", "declined"].includes(latest.status);

  return (
    <>
      {(detail.proposals.length > 0 || canPropose) && (
        <section className={SECTION}>
          <h2 className="font-semibold">Proposed changes</h2>
          {detail.proposals.map((p) => (
            <div key={p.id} className="space-y-1 border-t border-neutral-800/60 pt-3 text-sm">
              <p className="text-neutral-400">{PROPOSAL_STATUS[p.status]} · {p.kind === "venue_fell_through" ? "venue fell through" : "change"} · {sgTime(p.created_at)}</p>
              <p>{p.message}</p>
              {p.options.map((o, i) => (
                <p key={i} className="text-neutral-400">
                  {p.chosen_index === i ? "✓ " : ""}{o.label}{o.chosen_window && ` · ${sgTime(o.chosen_window.start)}`} · extra {formatCentsSGD(o.extra_cents)}
                </p>
              ))}
              {p.status === "open" && (
                <form action={`/admin/requests/${id}/proposals`} method="post">
                  <input type="hidden" name="action" value="withdraw" />
                  <input type="hidden" name="proposal_id" value={p.id} />
                  <button type="submit" className={BUTTON}>Withdraw</button>
                </form>
              )}
            </div>
          ))}
          {canPropose && (
            <form action={`/admin/requests/${id}/proposals`} method="post" className="space-y-2 border-t border-neutral-800/60 pt-3 text-sm">
              <input type="hidden" name="action" value="create" />
              <label className="block">What happened
                <select name="kind" defaultValue={booked ? "venue_fell_through" : "change"} className={FIELD}>
                  {!booked && <option value="change">Something changed before booking</option>}
                  <option value="venue_fell_through">The venue can’t take the booking</option>
                </select>
              </label>
              <textarea name="message" required maxLength={1000} rows={2} aria-label="Message to the organiser" placeholder="Tell the organiser what changed" className={FIELD} />
              {[0, 1, 2].map((i) => (
                <fieldset key={i} className="grid grid-cols-2 gap-2">
                  <legend className="text-neutral-500">Option {i + 1}{i > 0 && " (optional)"}</legend>
                  <input name={`label_${i}`} required={i === 0} maxLength={120} aria-label={`Option ${i + 1}`} placeholder="What you offer" className={FIELD} />
                  <input name={`extra_${i}`} inputMode="decimal" aria-label={`Option ${i + 1} extra cost in S$`} placeholder="Extra cost S$ (0 if none)" className={FIELD} />
                  <label className="text-xs text-neutral-500">New start (Singapore)<input name={`start_${i}`} type="datetime-local" className={FIELD} /></label>
                  <label className="text-xs text-neutral-500">New end<input name={`end_${i}`} type="datetime-local" className={FIELD} /></label>
                </fieldset>
              ))}
              <p className="text-neutral-500">The organiser accepts one, or {booked ? "declines and you cancel with a fee of 0." : "cancels with a full refund."}</p>
              <button type="submit" className={BUTTON}>Send to organiser</button>
            </form>
          )}
        </section>
      )}

      {booked && !detail.deposit_settlement && (
        <section className={SECTION}>
          <h2 className="font-semibold">Cancel booking</h2>
          <form action={`/admin/requests/${id}/cancel-booking`} method="post" className="space-y-2 text-sm">
            {fellThrough
              ? <p className="text-amber-300">The venue fell through, so the fee is 0 and everything is refunded.</p>
              : <p className="text-neutral-400">Enter only the venue’s fee. WIBEZ keeps another 10% of it, rounded down, and the rest is added as refunds for you to send.</p>}
            <input name="venue_fee" required inputMode="decimal" defaultValue={fellThrough ? "0" : ""} readOnly={fellThrough} aria-label="Venue cancellation fee in S$" placeholder="Venue’s fee S$" className={FIELD} />
            <input name="reason" maxLength={500} aria-label="Reason" placeholder="Reason (optional)" className={FIELD} />
            <label className="flex items-center gap-2 text-neutral-300"><input type="checkbox" required /> Cancel this booking. This cannot be undone.</label>
            <button type="submit" className={BUTTON}>Cancel booking</button>
          </form>
        </section>
      )}

      {finished && deposit > 0 && (
        <section className={SECTION}>
          <h2 className="font-semibold">No-show deposit · {formatCentsSGD(deposit)}</h2>
          {detail.deposit_settlement ? (
            <p className="text-sm text-neutral-400">
              Settled {sgTime(detail.deposit_settlement.settled_at)}: {detail.deposit_settlement.no_show_count} did not turn up,
              {" "}{formatCentsSGD(detail.deposit_settlement.charged_cents)} kept, {formatCentsSGD(detail.deposit_settlement.refund_cents)} to refund.
            </p>
          ) : (
            <>
              <form action={`/admin/requests/${id}/deposit`} method="post" className="space-y-2 text-sm">
                <input type="hidden" name="action" value="attendance" />
                {detail.members.map((m) => (
                  <label key={m.id} className="flex items-center justify-between gap-2">
                    <span>{m.display_name} <span className="text-neutral-500">voted {m.vote ?? "nothing"}</span></span>
                    <select name={`outcome_${m.id}`} className="rounded-lg border border-neutral-800 bg-transparent p-1"
                      defaultValue={detail.attendance.find((a) => a.user_id === m.id)?.outcome ?? ""}>
                      <option value="">Not recorded</option>
                      <option value="attended">Attended</option>
                      <option value="no_show">No-show</option>
                      <option value="excused">Excused</option>
                    </select>
                  </label>
                ))}
                <button type="submit" className={BUTTON}>Save attendance</button>
              </form>
              <form action={`/admin/requests/${id}/deposit`} method="post" className="space-y-2 text-sm">
                <input type="hidden" name="action" value="settle" />
                <p className="text-neutral-500">Only “No-show” keeps a deposit. This is done once.</p>
                <label className="flex items-center gap-2 text-neutral-300"><input type="checkbox" required /> Attendance is complete</label>
                <button type="submit" className={BUTTON}>Settle deposit</button>
              </form>
            </>
          )}
        </section>
      )}

      {(detail.refunds.length > 0 || detail.cancellation) && (
        <section className={SECTION}>
          <h2 className="font-semibold">Refunds</h2>
          {detail.cancellation && (
            <p className="text-sm text-neutral-400">
              Booking cancelled: venue fee {formatCentsSGD(detail.cancellation.venue_fee_cents)}, WIBEZ fee {formatCentsSGD(detail.cancellation.wibez_fee_cents)},
              refund {formatCentsSGD(detail.cancellation.refund_cents)}.
            </p>
          )}
          {detail.refunds.map((r) => <RefundRow key={r.id} refund={r} />)}
        </section>
      )}
    </>
  );
}
