import { adminApi, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

/** PRODUCT §8: every report answered inside 24 hours. */
const SLA_HOURS = 24;

export default async function AdminReportsPage() {
  let rows: Record<string, any>[] = [];
  let error: string | null = null;
  try {
    rows = await (await adminApi()).admin.reports();
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load reports";
  }

  const breached = rows.filter((r) => Number(r.hours_open) > SLA_HOURS);

  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold mb-1">Reports</h1>
      <p className="text-neutral-400 text-sm mb-6">
        24-hour SLA. {rows.length} open
        {breached.length > 0 && (
          <span className="text-red-400"> · {breached.length} already past it</span>
        )}
      </p>

      {error && <p className="text-red-300 text-sm">{error}</p>}

      {!error && rows.length === 0 ? (
        <div className="rounded-lg border border-neutral-800 p-10 text-center">
          <p className="text-neutral-300 font-medium">Nothing open.</p>
          <p className="text-neutral-500 text-sm mt-1">Every report has been answered.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => {
            const overdue = Number(r.hours_open) > SLA_HOURS;
            return (
              <div key={r.id}
                   className={`rounded-lg border p-4 ${overdue ? "border-red-900/60 bg-red-950/20" : "border-neutral-800"}`}>
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-sm">
                      <span className="text-neutral-400">{r.reporter_name}</span> reported{" "}
                      <span className="font-medium">{r.reported_name}</span>
                      {r.group_name && <span className="text-neutral-500"> in {r.group_name}</span>}
                    </p>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      {r.reason} · {sgTime(r.created_at)}
                    </p>
                  </div>
                  <span className={`text-sm tabular-nums ${overdue ? "text-red-400" : "text-neutral-400"}`}>
                    {Number(r.hours_open).toFixed(0)}h open
                  </span>
                </div>
                {r.detail && <p className="text-sm text-neutral-300 mt-3">{r.detail}</p>}
                <div className="flex gap-2 mt-4">
                  {(["investigating", "resolved", "dismissed"] as const).map((s) => (
                    <form key={s} action={`/admin/reports/${r.id}/resolve`} method="post">
                      <input type="hidden" name="status" value={s} />
                      <button type="submit"
                              className="bg-neutral-800 hover:bg-neutral-700 transition
                                         px-3 py-1.5 rounded text-xs">
                        {s}
                      </button>
                    </form>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
