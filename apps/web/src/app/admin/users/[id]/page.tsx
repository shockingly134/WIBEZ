import { adminApi, formatCentsSGD, sgTime } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * One person, whole.
 *
 * The screen you open when a name comes up in a report or a queue item: who
 * they are, what they have asked for, whether they turn up, what they owe, and
 * every report in either direction.
 */
export default async function PersonPage({
  params,
}: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let d: Record<string, any> | null = null;
  let error: string | null = null;
  try {
    d = await (await adminApi()).admin.user(id);
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not load that person";
  }

  if (error || !d) {
    return <div className="p-8"><p className="text-sm text-red-400">{error}</p></div>;
  }

  const u = d.user;
  const openReports = d.reports_against.filter((r: any) =>
    r.status === "open" || r.status === "investigating");

  return (
    <div className="p-8 max-w-5xl">
      <a href="/admin/users" className="text-xs text-neutral-500 hover:text-neutral-300">
        ← People
      </a>

      <header className="mt-4 mb-8 flex items-start justify-between gap-6">
        <div>
          <h1 className="text-2xl font-semibold">{u.display_name}</h1>
          <p className="text-sm text-neutral-500">
            {u.email ?? "no email"}
            {u.neighbourhood && ` · ${u.neighbourhood}`}
            {u.role === "admin" && " · admin"}
            {u.deleted_at && " · deleted account"}
          </p>
          {u.bio && <p className="text-sm text-neutral-400 mt-2 max-w-prose">{u.bio}</p>}
        </div>
        <div className="text-right shrink-0">
          <p className="text-3xl font-semibold tabular-nums">{u.wibez_score}</p>
          <p className="text-xs text-neutral-500">
            {u.attended_count} attended · {u.no_show_count} missed
          </p>
        </div>
      </header>

      {/* The thing you came for, if there is one. */}
      {openReports.length > 0 && (
        <Section title={`${openReports.length} open report${openReports.length > 1 ? "s" : ""}`}>
          {openReports.map((r: any) => (
            <div key={r.id} className="bg-red-500/10 border border-red-500/20 rounded p-3 mb-2">
              <p className="text-sm">
                <span className="font-medium">{r.reason}</span>
                <span className="text-neutral-500"> · reported by {r.reporter_name ?? "someone"}</span>
                {r.group_name && <span className="text-neutral-500"> in {r.group_name}</span>}
              </p>
              {r.detail && <p className="text-sm text-neutral-400 mt-1">{r.detail}</p>}
              <p className="text-xs text-neutral-600 mt-1">{sgTime(r.created_at)}</p>
            </div>
          ))}
          <a href="/admin/reports" className="text-xs text-neutral-400 hover:text-neutral-200">
            Resolve in Reports →
          </a>
        </Section>
      )}

      {d.balances.length > 0 && (
        <Section title="Money outstanding">
          {d.balances.map((b: any) => (
            <Row key={b.group_id}>
              <span>{b.group_name}</span>
              <span className={b.net_cents > 0 ? "text-emerald-400" : "text-red-400"}>
                {b.net_cents > 0 ? "owed " : "owes "}
                {formatCentsSGD(Math.abs(b.net_cents))}
              </span>
            </Row>
          ))}
        </Section>
      )}

      <Section title={`What they've asked for (${d.requests.length})`}>
        {d.requests.length === 0 && <Empty>Nothing yet.</Empty>}
        {d.requests.map((r: any) => (
          <Row key={`${r.id}-${r.they_created_it}`}>
            <span className="flex-1">
              <a href={`/admin/requests/${r.id}`} className="hover:underline underline-offset-4">
                {r.title}
              </a>
              <span className="block text-xs text-neutral-600">
                {r.group_name} · {r.activity_type}
                {r.they_created_it ? " · they asked for it" : ` · they said ${r.vote}`}
              </span>
            </span>
            <span className="text-xs text-neutral-500">{r.status}</span>
            <span className="text-xs text-neutral-600 w-24 text-right">
              {sgTime(r.created_at, { hour: undefined, minute: undefined })}
            </span>
          </Row>
        ))}
      </Section>

      <Section title={`Groups (${d.groups.length})`}>
        {d.groups.map((g: any) => (
          <Row key={g.id}>
            <span className="flex-1">
              <a href={`/admin/groups/${g.id}`} className="hover:underline underline-offset-4">
                {g.name}
              </a>
              <span className="block text-xs text-neutral-600">
                {g.role}{g.neighbourhood && ` · ${g.neighbourhood}`}
                {g.kind === "matched" && " · matched"}
              </span>
            </span>
            {g.left_at && <span className="text-xs text-neutral-600">left</span>}
          </Row>
        ))}
      </Section>

      <Section title="Turning up">
        {d.attendance.length === 0 && <Empty>No activities recorded yet.</Empty>}
        {d.attendance.map((a: any, i: number) => (
          <Row key={i}>
            <span className="flex-1">{a.title}</span>
            <span className={
              a.outcome === "attended" ? "text-emerald-400 text-xs"
              : a.outcome === "no_show" ? "text-red-400 text-xs"
              : "text-neutral-500 text-xs"
            }>
              {a.outcome.replace("_", " ")}
            </span>
            <span className="text-xs text-neutral-600 w-24 text-right">
              {sgTime(a.recorded_at, { hour: undefined, minute: undefined })}
            </span>
          </Row>
        ))}
      </Section>

      {d.payments.length > 0 && (
        <Section title="Payments">
          {d.payments.map((p: any) => (
            <Row key={p.id}>
              <span className="flex-1">
                {p.title}
                <span className="block text-xs text-neutral-600 font-mono">{p.reference}</span>
              </span>
              <span className="tabular-nums">{formatCentsSGD(p.amount_cents)}</span>
              <span className="text-xs text-neutral-500 w-20 text-right">{p.status}</span>
            </Row>
          ))}
        </Section>
      )}

      {d.reports_by.length > 0 && (
        <Section title={`Reports they made (${d.reports_by.length})`}>
          {d.reports_by.map((r: any) => (
            <Row key={r.id}>
              <span className="flex-1">
                {r.reason} — {r.reported_name ?? "someone"}
              </span>
              <span className="text-xs text-neutral-500">{r.status}</span>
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

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="text-sm text-neutral-600">{children}</p>
);
