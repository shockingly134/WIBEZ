import type { AdminPlanPayments } from "@wibez/core";
import { adminApi, formatCentsSGD } from "@/lib/api";
import { PAYMENT_NOTICE, PaymentClaim } from "@/components/payment-claim";

export const dynamic = "force-dynamic";

const CLOSED = ["cancelled", "declined", "expired"];

export default async function AdminPaymentsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error: actionError, notice } = await searchParams;
  let plans: AdminPlanPayments[] = [];
  let error: string | null = actionError ?? null;
  let loaded = false;
  try {
    plans = await (await adminApi()).admin.paymentsByRequest("authorized");
    loaded = true;
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load payments";
  }

  return (
    <div className="p-8 max-w-3xl">
      <h1 className="text-2xl font-bold mb-1">Payments</h1>
      <p className="text-neutral-400 text-sm mb-6">
        PayNow transfers members say they sent. Check each reference in the bank account before marking it received.
      </p>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-900/50 bg-red-950/30 p-4 text-sm text-red-300">{error}</p>}
      {notice && PAYMENT_NOTICE[notice] && <p role="status" className="mb-4 rounded-lg border border-neutral-800 p-4 text-sm">{PAYMENT_NOTICE[notice]}</p>}
      {loaded && plans.length === 0 && <p className="text-neutral-500 text-sm">No transfers waiting.</p>}
      <div className="space-y-6">
        {plans.map((plan) => (
          <section key={plan.request_id} className="rounded-lg border border-neutral-800 p-4 space-y-3">
            <h2 className="font-semibold">
              <a href={`/admin/requests/${plan.request_id}`} className="underline underline-offset-4">{plan.title}</a>
              <span className="ml-2 text-sm font-normal text-neutral-500">{plan.group_name}</span>
            </h2>
            <p className="text-sm text-neutral-400">
              Due {plan.quote_total_cents === null ? "—" : formatCentsSGD(plan.quote_total_cents)} · received {formatCentsSGD(plan.captured_cents)} · claimed {formatCentsSGD(plan.collected_cents)}
            </p>
            {CLOSED.includes(plan.request_status) && (
              <p className="text-sm text-amber-300">This plan is {plan.request_status}. Anything marked received gets a pending refund to send by hand.</p>
            )}
            {plan.payments.map((p) => <PaymentClaim key={p.id} payment={p} requestId={plan.request_id} from="queue" />)}
          </section>
        ))}
      </div>
    </div>
  );
}
