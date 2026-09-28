import { adminApi, formatCentsSGD, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

/** One group: who is in it, what they have asked for, what they have spent. */
export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let d: Record<string, any> | null = null;
  let error: string | null = null;
  try {
    d = await (await adminApi()).admin.group(id);
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load that group";
  }

  if (error || !d) {
    return <div className="p-8"><p className="text-sm text-red-400">{error}</p></div>;
  }

  const g = d.group;
  const active = d.members.filter((m: any) => !m.left_at);

  return (
    <div className="p-8 max-w-5xl">
      <a href="/admin/groups" className="text-xs text-neutral-500 hover:text-neutral-300">
        ← Groups
      </a>

      <header className="mt-4 mb-8">
        <h1 className="text-2xl font-semibold">{g.name}</h1>
        <p className="text-sm text-neutral-500">
          {active.length} members
          {g.neighbourhood && ` · ${g.neighbourhood}`}
          {g.kind === "matched" && " · matched group"}
          {g.archived_at && " · archived"}
          {g.created_by_name && ` · started by ${g.created_by_name}`}
        </p>
        {g.kind === "matched" && !g.first_meet_done && (
          <p className="text-xs text-amber-300 bg-amber-500/10 rounded px-2 py-1 mt-2 inline-block">
            First meet has not happened — public venue and four people are still required
          </p>
        )}
      </header>

      <Section title={`Members (${d.members.length})`}>
        {d.members.map((m: any) => (
          <Row key={m.id}>
            <span className="flex-1">
              <a href={`/admin/users/${m.id}`} className="hover:underline underline-offset-4">
                {m.display_name}
              </a>
              <span className="block text-xs text-neutral-600">
                {m.role}{m.left_at && " · left"}
              </span>
            </span>
            {m.open_reports > 0 && (
              <span className="bg-red-500/15 text-red-300 rounded px-1.5 py-0.5 text-xs">
                {m.open_reports} open
              </span>
            )}
            <span className="tabular-nums text-neutral-400 w-10 text-right">{m.wibez_score}</span>
          </Row>
        ))}
      </Section>

      <Section title={`Requests (${d.requests.length})`}>
        {d.requests.length === 0 && <p className="text-sm text-neutral-600">Nothing yet.</p>}
        {d.requests.map((r: any) => (
          <Row key={r.id}>
            <span className="flex-1">
              <a href={`/admin/requests/${r.id}`} className="hover:underline underline-offset-4">
                {r.title}
              </a>
              <span className="block text-xs text-neutral-600">
                {r.activity_type} · {r.headcount_confirmed}/{r.headcount_requested} confirmed
              </span>
            </span>
            <span className="text-xs text-neutral-500">{r.status}</span>
            <span className="text-xs text-neutral-600 w-24 text-right">
              {sgTime(r.created_at, { hour: undefined, minute: undefined })}
            </span>
          </Row>
        ))}
      </Section>

      {d.expenses.length > 0 && (
        <Section title="Expenses">
          {d.expenses.map((e: any) => (
            <Row key={e.id}>
              <span className="flex-1">
                {e.description}
                <span className="block text-xs text-neutral-600">
                  {e.collected_by === "wibez"
                    ? "each member paid WIBEZ"
                    : `${e.paid_by_name ?? "someone"} paid`}
                  {e.voided_at && " · removed"}
                </span>
              </span>
              <span className="tabular-nums">{formatCentsSGD(e.total_cents)}</span>
            </Row>
          ))}
        </Section>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-8">
      <h2 className="text-xs font-semibold uppercase tracking-widest text-neutral-500 mb-3">
        {title}
      </h2>
      {children}
    </section>
  );
}

const Row = ({ children }: { children: React.ReactNode }) => (
  <div className="flex items-center gap-3 py-2 border-b border-neutral-900 text-sm">
    {children}
  </div>
);
