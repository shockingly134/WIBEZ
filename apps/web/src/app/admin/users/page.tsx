import { adminApi, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * Everybody.
 *
 * Sorted by open reports first, then newest — the screen's job is to put the
 * person who needs a decision in front of you, not to be an alphabetical list.
 */
export default async function PeoplePage({
  searchParams,
}: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;

  let rows: Awaited<ReturnType<Awaited<ReturnType<typeof adminApi>>["admin"]["users"]>> = [];
  let error: string | null = null;
  try {
    rows = await (await adminApi()).admin.users(q ?? "");
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load people";
  }

  return (
    <div className="p-8">
      <header className="flex items-baseline justify-between mb-6">
        <h1 className="text-xl font-semibold">People</h1>
        <p className="text-sm text-neutral-500">{rows.length} shown</p>
      </header>

      <form className="mb-6">
        <input
          name="q" defaultValue={q ?? ""} placeholder="Search name or email"
          className="w-full max-w-sm bg-neutral-900 border border-neutral-800 rounded
                     px-3 py-2 text-sm outline-none focus:border-neutral-600"
        />
      </form>

      {error && <p className="text-sm text-red-400 mb-4">{error}</p>}

      <table className="w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
          <tr className="border-b border-neutral-800">
            <th className="py-2 font-medium">Name</th>
            <th className="py-2 font-medium">Meter</th>
            <th className="py-2 font-medium">Groups</th>
            <th className="py-2 font-medium">Requested</th>
            <th className="py-2 font-medium">Attended</th>
            <th className="py-2 font-medium">Reports</th>
            <th className="py-2 font-medium">Joined</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => (
            <tr key={u.id} className="border-b border-neutral-900 hover:bg-neutral-900/50">
              <td className="py-2.5">
                <a href={`/admin/users/${u.id}`} className="hover:underline underline-offset-4">
                  {u.display_name}
                </a>
                <span className="block text-xs text-neutral-600">{u.email ?? "no email"}</span>
                {u.deleted_at && (
                  <span className="text-xs text-neutral-600">deleted account</span>
                )}
              </td>
              <td className="py-2.5 tabular-nums">{u.wibez_score}</td>
              <td className="py-2.5 tabular-nums">{u.group_count}</td>
              <td className="py-2.5 tabular-nums">{u.request_count}</td>
              <td className="py-2.5 tabular-nums text-neutral-400">
                {u.attended_count}
                {u.no_show_count > 0 && (
                  <span className="text-amber-400"> · {u.no_show_count} no-show</span>
                )}
              </td>
              <td className="py-2.5">
                {u.open_reports > 0 ? (
                  <span className="bg-red-500/15 text-red-300 rounded px-1.5 py-0.5 text-xs">
                    {u.open_reports} open
                  </span>
                ) : u.reports_against > 0 ? (
                  <span className="text-xs text-neutral-500">{u.reports_against} resolved</span>
                ) : (
                  <span className="text-xs text-neutral-700">—</span>
                )}
              </td>
              <td className="py-2.5 text-neutral-500 text-xs">{sgTime(u.created_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {rows.length === 0 && !error && (
        <p className="text-sm text-neutral-500 py-8">Nobody matches that.</p>
      )}

      {/* Said once, here, because it is the question this screen invites. */}
      <p className="text-xs text-neutral-600 mt-8 max-w-prose leading-relaxed">
        Dates of birth are not shown. The 18+ check runs when an account is created and
        cannot be skipped, so there is nothing an admin needs a birthday for.
      </p>
    </div>
  );
}
