import { adminApi, sgTime, formatCentsSGD } from "@/lib/api";
import type { QueueRow } from "@wibez/core";

export const dynamic = "force-dynamic";

const OPEN = ["queued", "under_review", "info_needed", "quoted", "accepted", "held"];

const STATUS_STYLE: Record<string, string> = {
  queued:       "bg-neutral-800 text-neutral-200",
  under_review: "bg-blue-500/15 text-blue-300",
  info_needed:  "bg-amber-500/15 text-amber-300",
  quoted:       "bg-violet-500/15 text-violet-300",
  accepted:     "bg-emerald-500/15 text-emerald-300",
  held:         "bg-red-500/15 text-red-300",
};

function earliestWindow(windows: { start: string }[]): string {
  const times = windows.map((w) => Date.parse(w.start)).filter((n) => !Number.isNaN(n));
  if (times.length === 0) return "—";
  return sgTime(new Date(Math.min(...times)), { hour: undefined, minute: undefined });
}

/** Anything waiting longer than this is a promise you are close to breaking. */
const SLA_HOURS = 24;

export default async function AdminQueuePage({
  searchParams,
}: { searchParams: Promise<{ status?: string }> }) {
  const { status } = await searchParams;
  const api = await adminApi();

  let rows: QueueRow[] = [];
  let summary: { by_status: { status: string; count: number }[]; median_hours_to_first_touch: number } | null = null;
  let bundles: Awaited<ReturnType<typeof api.admin.bundles>> = [];
  let error: string | null = null;

  try {
    [rows, summary, bundles] = await Promise.all([
      api.admin.queue({ status: status ?? OPEN.join(",") }),
      api.admin.summary(),
      api.admin.bundles(),
    ]);
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not reach the API";
  }

  if (error) {
    return (
      <div className="p-8">
        <h1 className="text-2xl font-bold mb-2">Request Queue</h1>
        <div className="mt-6 rounded-lg border border-red-900/50 bg-red-950/30 p-4 text-sm">
          <p className="text-red-300 font-medium mb-1">The console cannot reach the API.</p>
          <p className="text-neutral-400 font-mono text-xs">{error}</p>
          <p className="text-neutral-500 mt-3">
            Start it with <code className="text-neutral-300">pnpm dev --filter=api</code>, and set{" "}
            <code className="text-neutral-300">ADMIN_DEV_USER_ID</code> to a seeded admin&apos;s id.
          </p>
        </div>
      </div>
    );
  }

  const breached = rows.filter((r) => r.hours_waiting > SLA_HOURS).length;

  return (
    <div className="p-8">
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">Request Queue</h1>
          <p className="text-neutral-400 text-sm mt-0.5">
            Priority-ranked · {rows.length} open
            {breached > 0 && (
              <span className="text-red-400"> · {breached} past the 24h SLA</span>
            )}
          </p>
        </div>
        {summary && (
          <div className="text-right">
            <p className="text-xs text-neutral-500 uppercase tracking-wide">Median to first touch</p>
            <p className="text-xl font-mono">
              {summary.median_hours_to_first_touch.toFixed(1)}
              <span className="text-sm text-neutral-500 ml-1">h</span>
            </p>
          </div>
        )}
      </div>

      {bundles.length > 0 && (
        <section className="mb-6">
          <p className="text-xs uppercase tracking-widest text-neutral-500 mb-2">
            One phone call each
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {bundles.slice(0, 6).map((b) => (
              <div key={`${b.activity_type}-${b.day}`}
                   className="rounded-lg border border-brand-primary/25 bg-brand-primary/[0.06] p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{b.activity_type}</span>
                  <span className="text-xs text-neutral-400">
                    {sgTime(b.day, { hour: undefined, minute: undefined, weekday: "short" })}
                  </span>
                </div>
                <p className="text-sm text-neutral-300 mt-1">
                  {b.request_count} groups · {b.heads} people
                  {b.value_cents > 0 && ` · ${formatCentsSGD(b.value_cents)}`}
                </p>
                <p className="text-xs text-neutral-500 mt-1">
                  {(b.neighbourhoods ?? []).join(", ") || "no neighbourhood set"}
                </p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {b.requests.map((q) => (
                    <a key={q.id} href={`/admin/requests/${q.id}`}
                       className="text-xs text-brand-primary hover:underline">
                      {q.group_name}
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-neutral-600 mt-2">
            Same activity, same day. Booking them together is one vendor call and usually a
            better rate.
          </p>
        </section>
      )}

      <div className="flex flex-wrap gap-1.5 mb-5 text-xs">
        <a href="/admin"
           className={`px-2.5 py-1 rounded border ${!status ? "border-brand-primary text-brand-primary" : "border-neutral-800 text-neutral-400 hover:border-neutral-600"}`}>
          Open
        </a>
        {summary?.by_status.map((s) => (
          <a key={s.status} href={`/admin?status=${s.status}`}
             className={`px-2.5 py-1 rounded border ${status === s.status ? "border-brand-primary text-brand-primary" : "border-neutral-800 text-neutral-400 hover:border-neutral-600"}`}>
            {s.status.replace(/_/g, " ")} <span className="text-neutral-600">{s.count}</span>
          </a>
        ))}
      </div>

      {rows.length === 0 ? (
        <div className="rounded-lg border border-neutral-800 p-10 text-center">
          <p className="text-neutral-300 font-medium">Queue clear.</p>
          <p className="text-neutral-500 text-sm mt-1">
            Nothing is waiting on you. This is the state to end every day in.
          </p>
        </div>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-neutral-500 border-b border-neutral-800">
              <th className="pb-2 font-medium">Score</th>
              <th className="pb-2 font-medium">Group</th>
              <th className="pb-2 font-medium">Activity</th>
              <th className="pb-2 font-medium">Window</th>
              <th className="pb-2 font-medium">Confirmed</th>
              <th className="pb-2 font-medium">Budget</th>
              <th className="pb-2 font-medium">Waiting</th>
              <th className="pb-2 font-medium">Status</th>
              <th className="pb-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800/50">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-neutral-900/50">
                <td className="py-3 pr-4 font-mono text-brand-primary">
                  {Number(r.priority_score).toFixed(3)}
                </td>
                <td className="py-3 pr-4">
                  <div>{r.group_name}</div>
                  <div className="text-xs text-neutral-500">
                    {r.member_count} members
                    {r.group_reliability !== null && ` · meter ${r.group_reliability}`}
                  </div>
                </td>
                <td className="py-3 pr-4">
                  {r.activity_type}
                  {!r.is_bookable && (
                    <span className="ml-2 text-xs text-amber-400/80">unfamiliar</span>
                  )}
                </td>
                <td className="py-3 pr-4 text-neutral-400">
                  {earliestWindow(r.preferred_windows)}
                </td>
                <td className="py-3 pr-4 tabular-nums">
                  {r.headcount_confirmed}/{r.headcount_requested}
                  {r.decided_at && (
                    <span className="block text-xs text-amber-400/80" title="Set by the group's owner rather than voted in">
                      decided
                    </span>
                  )}
                </td>
                <td className="py-3 pr-4 text-neutral-400 tabular-nums">
                  {r.budget_per_head_cents === null
                    ? "—"
                    : `${formatCentsSGD(r.budget_per_head_cents)}/head`}
                </td>
                <td className={`py-3 pr-4 tabular-nums ${r.hours_waiting > SLA_HOURS ? "text-red-400" : "text-neutral-400"}`}>
                  {r.hours_waiting.toFixed(0)}h
                </td>
                <td className="py-3 pr-4">
                  <span className={`text-xs px-2 py-0.5 rounded ${STATUS_STYLE[r.status] ?? "bg-neutral-800 text-neutral-300"}`}>
                    {r.status.replace(/_/g, " ")}
                  </span>
                  {r.open_suggestions > 0 && (
                    <span className="block mt-1 text-xs text-amber-300">
                      {r.open_suggestions} change request{r.open_suggestions === 1 ? "" : "s"}
                    </span>
                  )}
                </td>
                <td className="py-3">
                  <a href={`/admin/requests/${r.id}`}
                     className="text-brand-primary hover:underline text-xs">Review →</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
