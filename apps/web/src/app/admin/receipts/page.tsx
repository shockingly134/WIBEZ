import { adminApi, formatCentsSGD, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function ReceiptsPage() {
  let rows: Record<string, any>[] = [];
  let error: string | null = null;
  try {
    rows = await (await adminApi()).admin.receipts();
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load receipts";
  }

  return (
    <div className="p-8">
      <h1 className="text-2xl font-bold mb-1">Receipts</h1>
      <p className="text-neutral-400 text-sm mb-6">
        Immutable once issued. A correction is a new receipt pointing at the old one.
      </p>

      {error && <p className="text-red-300 text-sm">{error}</p>}

      {!error && rows.length === 0 ? (
        <div className="rounded-lg border border-neutral-800 p-10 text-center">
          <p className="text-neutral-300 font-medium">Nothing issued yet.</p>
          <p className="text-neutral-500 text-sm mt-1">
            A receipt is generated when a booking is confirmed. The prose is written by
            the model; every figure comes from the quote.
          </p>
        </div>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-neutral-500 border-b border-neutral-800">
              <th className="pb-2 font-medium">No.</th>
              <th className="pb-2 font-medium">Issued</th>
              <th className="pb-2 font-medium">Group</th>
              <th className="pb-2 font-medium">Activity</th>
              <th className="pb-2 font-medium">Vendor</th>
              <th className="pb-2 font-medium">Total</th>
              <th className="pb-2 font-medium">Sent to</th>
              <th className="pb-2"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800/50">
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-neutral-900/50">
                <td className="py-3 pr-4 font-mono text-xs">
                  {r.receipt_no}
                  {r.supersedes_no && (
                    <span className="block text-neutral-500">
                      replaces {r.supersedes_no}
                    </span>
                  )}
                </td>
                <td className="py-3 pr-4 text-neutral-400">{sgTime(r.issued_at)}</td>
                <td className="py-3 pr-4">{r.group_name}</td>
                <td className="py-3 pr-4">{r.activity_type}</td>
                <td className="py-3 pr-4">{r.vendor}</td>
                <td className="py-3 pr-4 tabular-nums">{formatCentsSGD(r.total_cents)}</td>
                <td className="py-3 pr-4 text-neutral-400">
                  {Array.isArray(r.recipients) ? r.recipients.length : 0} people
                </td>
                <td className="py-3">
                  {r.pdf_url ? (
                    <a href={r.pdf_url} className="text-brand-primary hover:underline text-xs">
                      PDF
                    </a>
                  ) : (
                    <span className="text-neutral-600 text-xs">no PDF</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
