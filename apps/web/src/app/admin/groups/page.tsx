import { adminApi, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Every group. Ones with an unresolved report first, then by most recent activity. */
export default async function GroupsPage({
  searchParams,
}: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;

  let rows: Awaited<ReturnType<Awaited<ReturnType<typeof adminApi>>["admin"]["groups"]>> = [];
  let error: string | null = null;
  try {
    rows = await (await adminApi()).admin.groups(q ?? "");
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load groups";
  }

  return (
    <div className="p-8">
      <header className="flex items-baseline justify-between mb-6">
        <h1 className="text-xl font-semibold">Groups</h1>
        <p className="text-sm text-neutral-500">{rows.length} shown</p>
      </header>

      <form className="mb-6">
        <input
          name="q" defaultValue={q ?? ""} placeholder="Search group name"
          className="w-full max-w-sm bg-neutral-900 border border-neutral-800 rounded
                     px-3 py-2 text-sm outline-none focus:border-neutral-600"
        />
      </form>

      {error && <p className="text-sm text-red-400 mb-4">{error}</p>}

      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
          <tr className="border-b border-neutral-800">
            <th className="py-2 font-medium">Group</th>
            <th className="py-2 font-medium">Members</th>
            <th className="py-2 font-medium">Requests</th>
            <th className="py-2 font-medium">Booked</th>
            <th className="py-2 font-medium">Last activity</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => (
            <tr key={g.id} className="border-b border-neutral-900 hover:bg-neutral-900/50">
              <td className="py-2.5">
                <a href={`/admin/groups/${g.id}`} className="hover:underline underline-offset-4">
                  {g.name}
                </a>
                <span className="block text-xs text-neutral-600">
                  {g.neighbourhood ?? "no neighbourhood"}
                  {g.kind === "matched" && " · matched"}
                  {g.archived_at && " · archived"}
                  {g.created_by_name && ` · by ${g.created_by_name}`}
                </span>
                {g.has_open_report && (
                  <span className="inline-block mt-1 bg-red-500/15 text-red-300 rounded px-1.5 py-0.5 text-xs">
                    open report
                  </span>
                )}
              </td>
              <td className="py-2.5 tabular-nums">{g.member_count}</td>
              <td className="py-2.5 tabular-nums">{g.request_count}</td>
              <td className="py-2.5 tabular-nums text-neutral-400">{g.booked_count}</td>
              <td className="py-2.5 text-xs text-neutral-500">
                {g.last_request_at
                  ? sgTime(g.last_request_at, { hour: undefined, minute: undefined })
                  : "never"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {rows.length === 0 && !error && (
        <p className="text-sm text-neutral-500 py-8">No groups match that.</p>
      )}
    </div>
  );
}
