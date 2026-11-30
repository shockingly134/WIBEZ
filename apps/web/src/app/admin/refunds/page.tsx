import type { AdminRefund, BookedAttention } from "@wibez/core";
import { adminApi } from "@/lib/api";
import { REFUND_NOTICE, RefundRow } from "@/components/refund-row";

export const dynamic = "force-dynamic";

const WHY: Record<BookedAttention["why"], string> = {
  cancel_requested: "The group asked to cancel",
  alternatives_declined: "The venue fell through and the organiser declined the alternatives: cancel with a fee of 0",
};

export default async function AdminRefundsPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { error: actionError, notice } = await searchParams;
  let pending: AdminRefund[] = [];
  let cancelled: AdminRefund[] = [];
  let waiting: BookedAttention[] = [];
  let error: string | null = actionError ?? null;
  let loaded = false;
  try {
    const { admin } = await adminApi();
    [pending, cancelled, waiting] = await Promise.all([admin.refunds("pending"), admin.refunds("cancelled"), admin.bookedAttention()]);
    loaded = true;
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load refunds";
  }
  const restorable = cancelled.filter((r) => r.restorable);

  return (
    <div className="p-8 max-w-3xl">
      <h1 className="text-2xl font-bold mb-1">Refunds</h1>
      <p className="text-neutral-400 text-sm mb-6">
        WIBEZ sends nothing from here. Make each bank transfer yourself, then mark it sent.
      </p>
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-900/50 bg-red-950/30 p-4 text-sm text-red-300">{error}</p>}
      {notice && REFUND_NOTICE[notice] && <p role="status" className="mb-4 rounded-lg border border-neutral-800 p-4 text-sm">{REFUND_NOTICE[notice]}</p>}

      {waiting.length > 0 && (
        <section className="mb-6 rounded-lg border border-amber-900/50 p-4 space-y-2 text-sm">
          <h2 className="font-semibold">Booked plans waiting for you</h2>
          {waiting.map((w) => (
            <p key={w.request_id}>
              <a href={`/admin/requests/${w.request_id}`} className="underline underline-offset-4">{w.title}</a>
              <span className="text-neutral-500"> · {w.group_name} · {WHY[w.why]}</span>
            </p>
          ))}
        </section>
      )}

      <section className="space-y-4">
        <h2 className="font-semibold">To send</h2>
        {loaded && pending.length === 0 && <p className="text-neutral-500 text-sm">No refunds waiting.</p>}
        {pending.map((r) => <RefundRow key={r.id} refund={r} />)}
      </section>

      {restorable.length > 0 && (
        <section className="mt-8 space-y-4">
          <h2 className="font-semibold">Cancelled</h2>
          {restorable.map((r) => <RefundRow key={r.id} refund={r} />)}
        </section>
      )}
    </div>
  );
}
