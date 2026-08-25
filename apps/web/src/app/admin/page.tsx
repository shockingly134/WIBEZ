export default function AdminQueuePage() {
  const requests = [
    { id: "r1", group: "The Crew",         activity: "Bouldering",    score: 0.82, status: "queued",       date: "30 Aug" },
    { id: "r2", group: "Weekend Warriors", activity: "Kayaking",       score: 0.71, status: "under_review", date: "31 Aug" },
    { id: "r3", group: "Friday Night",     activity: "Board Games",    score: 0.55, status: "queued",       date: "5 Sep"  },
  ] as const;

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">Request Queue</h1>
          <p className="text-neutral-400 text-sm mt-0.5">Priority-ranked · {requests.length} open</p>
        </div>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-neutral-500 border-b border-neutral-800">
            <th className="pb-2 font-medium">Score</th>
            <th className="pb-2 font-medium">Group</th>
            <th className="pb-2 font-medium">Activity</th>
            <th className="pb-2 font-medium">Window</th>
            <th className="pb-2 font-medium">Status</th>
            <th className="pb-2 font-medium"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800/50">
          {requests.map((r) => (
            <tr key={r.id} className="hover:bg-neutral-900/50">
              <td className="py-3 pr-4">
                <span className="font-mono text-brand-primary">{r.score}</span>
              </td>
              <td className="py-3 pr-4">{r.group}</td>
              <td className="py-3 pr-4">{r.activity}</td>
              <td className="py-3 pr-4 text-neutral-400">{r.date}</td>
              <td className="py-3 pr-4">
                <span className="text-xs bg-neutral-800 text-neutral-300 px-2 py-0.5 rounded">
                  {r.status}
                </span>
              </td>
              <td className="py-3">
                <a href={`/admin/requests/${r.id}`}
                   className="text-brand-primary hover:underline text-xs">
                  Review →
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
