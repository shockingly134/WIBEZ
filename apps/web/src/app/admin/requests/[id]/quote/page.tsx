import { adminApi, formatCentsSGD, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

const PLATFORM_FEE_PER_HEAD_CENTS = 200;

export default async function QuoteBuilderPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;

  let detail: any;
  try {
    detail = await (await adminApi()).admin.requestDetail(id);
  } catch (e) {
    return (
      <div className="p-8">
        <a href={`/admin/requests/${id}`} className="text-neutral-400 text-sm">← Request</a>
        <p className="text-red-300 mt-4">{e instanceof Error ? e.message : "Could not load"}</p>
      </div>
    );
  }

  const r = detail.request;
  const draft = detail.quote_draft;
  // AI is a helper, never a gate: an open request with no draft (AI off, unavailable or failed) is priced by hand.
  const open = ["preparing", "awaiting_model", "awaiting_admin", "failed"].includes(draft?.status);
  const ready = !!r.decided_at && open;
  const aiDraft = ready && draft.status === "awaiting_admin" ? draft.model_output : null;
  const snapshot = draft?.snapshot;
  const headcount = snapshot?.headcount ?? r.headcount_requested;
  const prior = (aiDraft?.line_items ?? []) as { label: string; qty: number; unit_cents: number; source_url: string; price_quote: string; basis: string }[];

  if (!ready) return <div className="p-8 max-w-2xl">
    <a href={`/admin/requests/${id}`} className="text-neutral-400 text-sm">← Request</a>
    <h1 className="text-2xl font-bold mt-6">Quote not ready for approval</h1>
    <p className="text-neutral-300 mt-3">{!r.decided_at ? "The organiser must confirm every booking detail before requesting a quote. This applies to older plans too." : draft?.status === "approved" ? "This request already has a quote. The organiser can ask for a change." : "The organiser must request a quote first."}</p>
    <p className="text-neutral-400 mt-3">Current draft: {draft?.status ?? "not requested"}. No quote has been sent from this screen.</p>
  </div>;

  return (
    <div className="p-8 max-w-2xl">
      <a href={`/admin/requests/${id}`}
         className="text-neutral-400 text-sm mb-5 block hover:text-neutral-200">← Request</a>
      <h1 className="text-2xl font-bold">Review and approve quote</h1>
      <p className="text-neutral-400 text-sm mt-1 mb-6">
        {r.group_name} · {r.title} · {headcount} people
      </p>

      {error && (
        <div className="mb-5 rounded-lg border border-red-900/50 bg-red-950/30 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <section className="mb-6 rounded-lg border border-neutral-800 p-4 space-y-3">
        <h2 className="font-semibold">{aiDraft ? "Cloud AI draft · not yet sent" : "No AI draft · price this by hand"}</h2>
        <p className="text-sm text-neutral-300">{snapshot.venue_name} · {snapshot.activity_type} · {headcount} people</p>
        <p className="text-sm text-neutral-400">{sgTime(snapshot.chosen_window.start)} – {sgTime(snapshot.chosen_window.end)}</p>
        <p className="text-sm text-neutral-400">Check the source, current price, availability and terms. Code calculates money; AI does not confirm availability.</p>
        {!aiDraft && <p className="text-sm text-neutral-300">{draft.status === "failed" ? "AI drafting failed" : draft.status === "awaiting_admin" ? "AI is off for this group or service" : "AI is still drafting; you can price it now"}. Check the venue yourself.</p>}
        {(aiDraft?.warnings ?? []).map((warning: string, i: number) => <p key={i} className="text-sm text-amber-200">{warning}</p>)}
        {prior.map((line, i) => <div key={i} className="text-sm border-t border-neutral-800 pt-3"><p>{line.price_quote}</p><a href={line.source_url} target="_blank" rel="noreferrer" className="text-blue-300 underline">Source · {line.basis.replace(/_/g, " ")}</a></div>)}
        {(aiDraft?.terms ?? []).map((term: { kind: string; quote: string; source_url: string }, i: number) => <div key={i} className="text-sm"><strong>{term.kind.replace(/_/g, " ")}</strong><p>{term.quote}</p><a href={term.source_url} target="_blank" rel="noreferrer" className="text-blue-300 underline">Check term source</a></div>)}
        {draft.admin_note && <p className="text-sm text-neutral-300">Private booking requirements: {draft.admin_note}</p>}
      </section>

      <form action={`/admin/requests/${id}/quote/submit`} method="post" className="space-y-6">
        <input type="hidden" name="quote_request_id" value={draft.id} />
        <input type="hidden" name="headcount" value={headcount} />
        <section>
          <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
            Line items
          </h2>
          <p className="text-xs text-neutral-400 mb-3">Drafted from this request’s fetched venue evidence. Correct the lines before approval, including any verified taxes or additional costs.</p>
          <p className="text-xs text-neutral-500 mb-3">
            Real venue cost only. The S$2 per-head WIBEZ fee is added as its own line and is
            never folded into these — a hidden margin is how you lose a group permanently.
          </p>
          <div className="space-y-2">
            {Array.from({ length: Math.max(3, prior.length + 2) }, (_, i) => i).map((i) => {
              const seed = prior[i];
              return (
                <div key={i} className="grid grid-cols-[1fr_5rem_7rem] gap-2">
                  <input name="label" defaultValue={seed?.label ?? ""}
                         placeholder={i === 0 ? "Court hire, 2 hours" : "Another line"}
                         className="bg-neutral-900 border border-neutral-800 rounded px-3 py-2 text-sm" />
                  <input name="qty" type="number" min="1" defaultValue={seed?.qty ?? 1}
                         className="bg-neutral-900 border border-neutral-800 rounded px-3 py-2 text-sm tabular-nums" />
                  <input name="unit_dollars" type="number" step="0.01" min="0"
                         defaultValue={seed ? (seed.unit_cents / 100).toFixed(2) : ""}
                         placeholder="0.00"
                         className="bg-neutral-900 border border-neutral-800 rounded px-3 py-2 text-sm tabular-nums" />
                </div>
              );
            })}
          </div>
          <div className="grid grid-cols-[1fr_5rem_7rem] gap-2 mt-2 text-xs text-neutral-500 px-1">
            <span>Label</span><span>Qty</span><span>Unit (S$)</span>
          </div>
        </section>

        <section className="rounded-lg border border-neutral-800 p-4 text-sm">
          <div className="flex justify-between text-neutral-400">
            <span>WIBEZ fee, added automatically</span>
            <span className="tabular-nums">
              {formatCentsSGD(PLATFORM_FEE_PER_HEAD_CENTS)} × {headcount} ={" "}
              {formatCentsSGD(PLATFORM_FEE_PER_HEAD_CENTS * headcount)}
            </span>
          </div>
          <p className="text-xs text-neutral-500 mt-2">
            Totals and the per-head split are computed by the API from integer cents. The
            receipt&apos;s prose is written around those numbers, never instead of them.
          </p>
        </section>

        <section>
          <label className="text-sm text-neutral-400">
            No-show deposit per person (S$, optional)
            <input name="deposit_dollars" inputMode="decimal" defaultValue="" placeholder="0.00"
                   className="ml-2 w-28 bg-neutral-900 border border-neutral-800 rounded px-2 py-1 text-sm tabular-nums" />
          </label>
          <p className="text-xs text-neutral-500 mt-1">
            Refundable. It is added to the total for {headcount} people and shown on its own line. After the plan you keep it for each no-show and refund the rest.
          </p>
        </section>

        <section>
          <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
            Chosen window
          </h2>
          <p className="text-neutral-300">{sgTime(snapshot.chosen_window.start)} – {sgTime(snapshot.chosen_window.end)}</p>
          <p className="text-neutral-400 mt-2">Confirmed at {snapshot.venue_name} for {headcount} people, doing {snapshot.activity_type}. These details cannot be changed during approval.</p>
          <input type="hidden" name="start" value={snapshot.chosen_window.start} />
          <input type="hidden" name="end" value={snapshot.chosen_window.end} />
        </section>

        <section>
          <label className="text-sm text-neutral-400">
            Expires in
            <select name="ttl_hours" defaultValue="48"
                    className="ml-2 bg-neutral-900 border border-neutral-800 rounded px-2 py-1 text-sm">
              <option value="24">24 hours</option>
              <option value="48">48 hours</option>
              <option value="72">72 hours</option>
            </select>
          </label>
          <p className="text-xs text-neutral-500 mt-1">
            An unanswered quote expires. Expiry does not imply a venue held or released a place.
          </p>
        </section>

        <label className="flex items-start gap-3 text-sm text-neutral-300"><input type="checkbox" required className="mt-1" />I checked the venue evidence, booking details, availability, final costs and terms. Approve this quote for the group.</label>
        <button type="submit"
                className="w-full bg-brand-primary hover:bg-brand-primary-dark transition
                           text-white font-semibold py-3 rounded-lg">
          Approve and send quote
        </button>
      </form>
    </div>
  );
}
