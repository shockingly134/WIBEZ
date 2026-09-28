import { adminApi, formatCentsSGD, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function AdminBookingsPage() {
  let rows: Record<string, any>[] = [];
  let error: string | null = null;
  try {
    rows = await (await adminApi()).admin.bookings();
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load bookings";
  }

  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold mb-1">Bookings</h1>
      <p className="text-neutral-400 text-sm mb-6">
        Everything booked, with the vendor reference you would quote on the phone.
      </p>

      {error && <p className="text-red-300 text-sm">{error}</p>}

      {!error && rows.length === 0 ? (
        <p className="text-neutral-500 text-sm">Nothing booked yet.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-neutral-500 border-b border-neutral-800">
              <th className="pb-2 font-medium">Booked</th>
              <th className="pb-2 font-medium">Group</th>
              <th className="pb-2 font-medium">Activity</th>
              <th className="pb-2 font-medium">Vendor</th>
              <th className="pb-2 font-medium">Ref</th>
              <th className="pb-2 font-medium">Total</th>
              <th className="pb-2 font-medium">Per head</th>
              <th className="pb-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800/50">
            {rows.map((b) => (
              <tr key={b.id} className="hover:bg-neutral-900/50">
                <td className="py-3 pr-4 text-neutral-400">
                  {b.booked_at ? sgTime(b.booked_at) : "—"}
                </td>
                <td className="py-3 pr-4">{b.group_name}</td>
                <td className="py-3 pr-4">{b.activity_type}</td>
                <td className="py-3 pr-4">{b.vendor}</td>
                <td className="py-3 pr-4 font-mono text-xs text-neutral-400">
                  {b.external_ref ?? "—"}
                </td>
                <td className="py-3 pr-4 tabular-nums">{formatCentsSGD(b.total_cents)}</td>
                <td className="py-3 pr-4 tabular-nums text-neutral-400">
                  {formatCentsSGD(b.per_head_cents)}
                </td>
                <td className="py-3">
                  <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                    {b.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
