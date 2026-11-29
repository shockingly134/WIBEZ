import { adminApi, formatCentsSGD, sgTime } from "@/lib/api";
import { withDefaultEnd } from "@wibez/core";

export const dynamic = "force-dynamic";

const PLATFORM_FEE_PER_HEAD_CENTS = 200;

/** `datetime-local` wants a naive Singapore-time string. */
function sgLocalInput(iso: string): string {
  const d = new Date(iso);
  const sg = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Singapore" }));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${sg.getFullYear()}-${pad(sg.getMonth() + 1)}-${pad(sg.getDate())}T${pad(sg.getHours())}:${pad(sg.getMinutes())}`;
}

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
  const windows = (r.preferred_windows ?? []) as { start: string; end: string }[];
  const confirmed = !!r.decided_at;
  const headcount = confirmed ? r.headcount_requested : (r.headcount_confirmed || r.headcount_requested);
  const first = windows[confirmed ? r.selected_window_index ?? 0 : 0];
  const confirmedEnd = first ? new Date(withDefaultEnd({ start: Date.parse(first.start), end: first.end ? Date.parse(first.end) : null }).end).toISOString() : "";

  /**
   * Most bookings are the same court at the same price as last month, so the
   * lines start filled in from the last quote for this activity. Retyping them
   * is pure friction on the one screen where throughput is the point.
   */
  const prior = (detail.last_quote?.line_items ?? []) as
    { label: string; qty: number; unit_cents: number }[];

  return (
    <div className="p-8 max-w-2xl">
      <a href={`/admin/requests/${id}`}
         className="text-neutral-400 text-sm mb-5 block hover:text-neutral-200">← Request</a>
      <h1 className="text-2xl font-bold">Quote</h1>
      <p className="text-neutral-400 text-sm mt-1 mb-6">
        {r.group_name} · {r.title} · {headcount} people
      </p>

      {error && (
        <div className="mb-5 rounded-lg border border-red-900/50 bg-red-950/30 p-3 text-sm text-red-300">
          {error}
        </div>
      )}

      <form action={`/admin/requests/${id}/quote/submit`} method="post" className="space-y-6">
        <section>
          <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
            Line items
          </h2>
          {prior.length > 0 && (
            <p className="text-xs text-neutral-400 mb-3">
              Prefilled from the last {r.activity_type} quote
              {detail.last_quote?.vendor ? ` (${detail.last_quote.vendor})` : ""}
              {detail.last_quote?.created_at
                ? `, ${sgTime(detail.last_quote.created_at, { hour: undefined, minute: undefined })}`
                : ""}. Check it before sending.
            </p>
          )}
          <p className="text-xs text-neutral-500 mb-3">
            Real venue cost only. The S$2 per-head WIBEZ fee is added as its own line and is
            never folded into these — a hidden margin is how you lose a group permanently.
          </p>
          <div className="space-y-2">
            {[0, 1, 2].map((i) => {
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
          <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
            Chosen window
          </h2>
          {confirmed ? <>
            <p className="text-neutral-300">{first ? `${sgTime(first.start)} – ${sgTime(confirmedEnd)}` : "Confirmed time missing"}</p>
            <p className="text-neutral-400 mt-2">Confirmed by the organiser for {headcount} people. A different time or number needs a revised plan.</p>
            <input type="hidden" name="start" value={first?.start ?? ""} />
            <input type="hidden" name="end" value={confirmedEnd} />
          </> : <>
            <p className="text-xs text-neutral-500 mb-2">Legacy request: choose a window before sending the quote.</p>
            <div className="grid grid-cols-2 gap-2">
              <input name="start" type="datetime-local" defaultValue={first ? sgLocalInput(first.start) : ""} className="bg-neutral-900 border border-neutral-800 rounded px-3 py-2 text-sm" />
              <input name="end" type="datetime-local" defaultValue={first ? sgLocalInput(first.end) : ""} className="bg-neutral-900 border border-neutral-800 rounded px-3 py-2 text-sm" />
            </div>
          </>}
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
            An unanswered quote auto-expires and the seat is released.
          </p>
        </section>

        <button type="submit"
                className="w-full bg-brand-primary hover:bg-brand-primary-dark transition
                           text-white font-semibold py-3 rounded-lg">
          Send quote
        </button>
      </form>
    </div>
  );
}
