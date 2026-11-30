import { adminApi, formatCentsSGD, sgTime } from "@/lib/api";
import { PAYMENT_NOTICE, PaymentClaim } from "@/components/payment-claim";
import { PlanMoneySections, type MoneyDetail } from "@/components/plan-money-sections";
import { ContactSection } from "@/components/contact-section";
import { changeAdviceHeadline, type AdminPayment, type ChangeAdvice, type ChangeSuggestion, type PaymentSummary, type PlanConversationState, type PlanMessage, type BookingContact } from "@wibez/core";

export const dynamic = "force-dynamic";

type Member = {
  id: string; display_name: string; role: string; wibez_score: number;
  attended_count: number; no_show_count: number; vote: string | null;
};
type Detail = {
  request: Record<string, any>;
  quote_draft?: { id: string; status: string; snapshot: { venue_name: string; activity_type: string; headcount: number; chosen_window: { start: string; end: string } }; model_output?: { warnings?: string[] }; admin_note?: string | null } | null;
  members: Member[];
  quotes: Record<string, any>[];
  open_reports: Record<string, any>[];
  venues: { id: string; name: string; address: string; bookable: boolean }[];
  actions: { to_status: string; actor_scope: string; note: string | null }[];
  conversation: PlanConversationState | null;
  messages: PlanMessage[];
  change_suggestions: ChangeSuggestion[];
  change_advice: ChangeAdvice[];
  requotes: { used: number; limit: number; remaining: number };
  paid: boolean;
  payment_summary: PaymentSummary;
  payments: (AdminPayment & { confirmed_by_name: string | null })[];
  contact: BookingContact | null;
} & Pick<MoneyDetail, "refunds" | "cancellation" | "proposals" | "attendance" | "deposit_settlement">;

const SUGGESTION_LABEL: Record<ChangeSuggestion["status"], string> = {
  awaiting_admin: "Waiting for you", approved: "Approved", refused: "Not approved", withdrawn: "Withdrawn",
};
const BUTTON = "bg-neutral-800 hover:bg-neutral-700 transition text-white px-3 py-2 rounded-lg text-sm";
const FIELD = "w-full rounded-lg border border-neutral-800 bg-transparent p-2 text-sm";

const VOTE_STYLE: Record<string, string> = {
  in: "text-emerald-400", out: "text-neutral-600", maybe: "text-amber-400",
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between py-2 border-b border-neutral-800/60 text-sm">
      <span className="text-neutral-500">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

const PLAN_FIELD_LABEL: Record<string, string> = {
  venue_name: "Venue", activity_type: "Activity", chosen_window: "Time", headcount: "Number of people",
};

/** Advice only: the approve and refuse buttons never depend on it. */
function Advice({ advice }: { advice: ChangeAdvice }) {
  const concern = advice.state === "concern_verified" || advice.state === "concern_unverified";
  return (
    <div className="rounded-lg bg-neutral-900 p-3 space-y-1">
      <p className={concern ? "text-amber-300" : "text-neutral-300"}>{changeAdviceHeadline(advice, Date.now())}</p>
      {advice.reason && <p className="text-neutral-400">W’s reading (not checked): {advice.reason}</p>}
      {advice.citations.map((c, i) => (
        <p key={i} className="text-neutral-400">
          “{c.quote}”{" "}
          {c.kind === "source"
            ? <a href={c.url} target="_blank" rel="noreferrer noopener" className="underline break-all">{c.url}</a>
            : <span>From the plan: {PLAN_FIELD_LABEL[c.field] ?? c.field}</span>}
          <span className="block text-xs text-neutral-500">Checked {sgTime(c.checked_at)}</span>
        </p>
      ))}
      {advice.state === "concern_verified" && (
        <p className="text-xs text-neutral-500">The quote was matched word for word. Whether it applies is your call.</p>
      )}
      {advice.sources.length > 0 && (
        <p className="text-xs text-neutral-500">
          Pages fetched:{" "}
          {advice.sources.map((s, i) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener" className="underline mr-2">{s.title || `Page ${i + 1}`}</a>
          ))}
        </p>
      )}
      {advice.device_verdict && (
        <p className="text-xs text-neutral-500">
          Organiser’s device (unverified): {advice.device_verdict === "concern" ? "concern" : "looks possible"}
          {advice.device_reason && `. ${advice.device_reason}`}
        </p>
      )}
    </div>
  );
}

export default async function RequestDetailPage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; notice?: string }> }) {
  const { id } = await params;
  const { error, notice } = await searchParams;

  let d: Detail;
  try {
    d = (await (await adminApi()).admin.requestDetail(id)) as unknown as Detail;
  } catch (e) {
    return (
      <div className="p-8">
        <a href="/admin" className="text-neutral-400 text-sm mb-6 block">← Queue</a>
        <p className="text-red-300">{e instanceof Error ? e.message : "Could not load request"}</p>
      </div>
    );
  }

  const r = d.request;
  const windows = (r.preferred_windows ?? []) as { start: string; end: string }[];
  const confirmed = d.members.filter((m) => m.vote === "in").length;
  const commitment = r.headcount_requested > 0 ? confirmed / r.headcount_requested : 0;
  const bookableVenues = d.venues.filter((v) => v.bookable);
  const latest = d.quotes[0];
  const closed = ["cancelled", "declined", "expired"].includes(r.status);
  const money = d.payment_summary;

  /* The viability checklist — the same facts priority.ts scores, spelled out so
     a decision takes seconds rather than a re-read of the whole page. */
  const checklist = [
    { ok: bookableVenues.length > 0,
      label: `${bookableVenues.length} bookable venue${bookableVenues.length === 1 ? "" : "s"} for ${r.activity_type}` },
    { ok: commitment >= 0.5,
      label: `${confirmed}/${r.headcount_requested} confirmed (${Math.round(commitment * 100)}%)` },
    { ok: windows.length > 0 && Date.parse(windows[0]!.start) - Date.now() > 24 * 3_600_000,
      label: "Earliest window more than 24h away" },
    { ok: d.open_reports.length === 0,
      label: d.open_reports.length === 0 ? "No open reports" : `${d.open_reports.length} open report(s)` },
    { ok: r.budget_per_head_cents !== null,
      label: r.budget_per_head_cents === null
        ? "No budget ceiling given" : `Budget ${formatCentsSGD(r.budget_per_head_cents)}/head` },
  ];

  return (
    <div className="p-8 max-w-5xl">
      <a href="/admin" className="text-neutral-400 text-sm mb-5 block hover:text-neutral-200">← Queue</a>

      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold">{r.title}</h1>
          <p className="text-neutral-400 text-sm mt-1">
            {r.group_name}{r.neighbourhood && ` · ${r.neighbourhood}`} · {r.activity_type}
            {r.source === "host" && (
              <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300">
                submitted by the host
              </span>
            )}
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs text-neutral-500 uppercase tracking-wide">Priority</p>
          <p className="text-2xl font-mono text-brand-primary">
            {Number(r.priority_score).toFixed(3)}
          </p>
        </div>
      </div>

      {d.open_reports.length > 0 && (
        <div className="mb-6 rounded-lg border border-red-900/50 bg-red-950/30 p-4">
          <p className="text-red-300 text-sm font-medium">
            {d.open_reports.length} unresolved report involving this group.
          </p>
          <p className="text-neutral-400 text-sm mt-1">
            Hold this request until triage is done. Safety before throughput.
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="mb-6 rounded-lg border border-red-900/50 bg-red-950/30 p-4 text-sm text-red-300">{error}</p>
      )}

      {notice && PAYMENT_NOTICE[notice] && (
        <p role="status" className="mb-6 rounded-lg border border-neutral-800 p-4 text-sm">{PAYMENT_NOTICE[notice]}</p>
      )}

      <div className="grid grid-cols-3 gap-6">
        <div className="col-span-2 space-y-6">
          <section>
            <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
              What they asked for
            </h2>
            {r.description && <p className="text-sm text-neutral-300 mb-3">{r.description}</p>}
            <Row label="Booking number">{r.headcount_requested} people · {r.headcount_confirmed} current “in” votes</Row>
            <Row label="Budget ceiling">
              {r.budget_per_head_cents === null ? "—" : `${formatCentsSGD(r.budget_per_head_cents)}/head`}
            </Row>
            <Row label="Venue preference">{r.venue_preference ?? "—"}</Row>
            <Row label="Needs booking">{r.needs_booking ? "Yes" : "No — self-serve"}</Row>
            <Row label="Queued">{r.queued_at ? sgTime(r.queued_at) : "not yet"}</Row>
            {r.notes && <Row label="Booking note">{r.notes}</Row>}
          </section>

          <section>
            <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
              Requested windows
            </h2>
            <div className="space-y-1.5">
              {windows.length === 0
                ? <p className="text-sm text-neutral-500">None proposed yet.</p>
                : windows.map((w, i) => (
                  <div key={i} className="flex items-center gap-3 text-sm">
                    <span className="text-xs text-neutral-600 font-mono w-6">{i + 1}</span>
                    <span>{sgTime(w.start, { weekday: "short" })}</span>
                    <span className="text-neutral-600">to</span>
                    <span className="text-neutral-400">
                      {sgTime(w.end, { day: undefined, month: undefined, weekday: undefined })}
                    </span>
                  </div>
                ))}
            </div>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
              Members and how they voted
            </h2>
            <table className="w-full text-sm">
              <tbody className="divide-y divide-neutral-800/60">
                {d.members.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2">{m.display_name}
                      {m.role !== "member" && (
                        <span className="ml-2 text-xs text-neutral-500">{m.role}</span>
                      )}
                    </td>
                    <td className="py-2 text-neutral-400 tabular-nums">
                      meter {m.wibez_score}
                      <span className="text-neutral-600 text-xs ml-2">
                        {m.attended_count} shown · {m.no_show_count} missed
                      </span>
                    </td>
                    <td className={`py-2 text-right ${VOTE_STYLE[m.vote ?? ""] ?? "text-neutral-600"}`}>
                      {m.vote ?? "no vote"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="rounded-lg border border-neutral-800 p-4 space-y-2">
            <h2 className="font-semibold">Quote preparation</h2>
            <p className="text-sm text-neutral-400">{!r.decided_at ? "Blocked: organiser must confirm all booking details first." : d.quote_draft ? `Draft ${d.quote_draft.status.replace(/_/g, " ")}` : "Details confirmed. Waiting for the organiser’s quote request."}</p>
            {d.quote_draft && <><p className="text-sm">{d.quote_draft.snapshot.venue_name} · {d.quote_draft.snapshot.activity_type} · {d.quote_draft.snapshot.headcount} people</p><p className="text-sm text-neutral-400">{sgTime(d.quote_draft.snapshot.chosen_window.start)} – {sgTime(d.quote_draft.snapshot.chosen_window.end)}</p></>}
          </section>

          {d.change_suggestions.length > 0 && (
            <section className="rounded-lg border border-neutral-800 p-4 space-y-4">
              <h2 className="font-semibold">Change requests</h2>
              <p className="text-sm text-neutral-400">
                {d.requotes.used} of {d.requotes.limit} changes used. The quote stays live until you approve one that needs a new price.
              </p>
              {d.change_suggestions.map((s) => {
                const noteOnly = !s.proposed_window && s.proposed_headcount === null;
                const advice = d.change_advice.find((a) => a.suggestion_id === s.id);
                return (
                  <div key={s.id} className="space-y-2 border-t border-neutral-800/60 pt-3 text-sm">
                    <p className="text-neutral-400">{SUGGESTION_LABEL[s.status]} · sent {sgTime(s.created_at)}</p>
                    {s.proposed_window && (
                      <p>Time: {sgTime(s.proposed_window.start)} – {sgTime(s.proposed_window.end)}
                        {s.base.chosen_window && <span className="text-neutral-500"> (was {sgTime(s.base.chosen_window.start)})</span>}</p>
                    )}
                    {s.proposed_headcount !== null && (
                      <p>Number: {s.proposed_headcount} people <span className="text-neutral-500">(was {s.base.headcount})</span></p>
                    )}
                    {s.note && <p>Note: {s.note}</p>}
                    {s.admin_reason && <p className="text-neutral-500">Your reason: {s.admin_reason}</p>}
                    {advice && s.status === "awaiting_admin" && <Advice advice={advice} />}
                    {s.status === "awaiting_admin" && (
                      <form action={`/admin/requests/${id}/suggestions/${s.id}`} method="post" className="space-y-2">
                        <div className="flex flex-wrap gap-2">
                          {noteOnly ? (
                            <>
                              <button type="submit" name="action" value="approve_keep_quote" className={BUTTON}>Approve, keep the quote</button>
                              <button type="submit" name="action" value="approve_new_price" className={BUTTON}>Approve, needs a new price</button>
                            </>
                          ) : (
                            <button type="submit" name="action" value="approve" className={BUTTON}>Approve and withdraw the quote</button>
                          )}
                        </div>
                        <textarea name="reason" maxLength={500} rows={2} aria-label="Reason for not approving"
                          placeholder="Reason for not approving (the organiser sees it)" className={FIELD} />
                        <button type="submit" name="action" value="refuse" className={BUTTON}>Do not approve</button>
                      </form>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {latest && (
            <section>
              <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wide mb-2">
                Latest quote
              </h2>
              <Row label="Venue total">{formatCentsSGD(latest.venue_total_cents)}</Row>
              <Row label="WIBEZ fee">{formatCentsSGD(latest.platform_fee_cents)}</Row>
              {latest.deposit_cents > 0 && <Row label="No-show deposit (refundable)">{formatCentsSGD(latest.deposit_cents)}</Row>}
              <Row label="Total">{formatCentsSGD(latest.total_cents)}</Row>
              <Row label="Per head">{formatCentsSGD(latest.per_head_cents)}</Row>
              <Row label="Expires">{sgTime(latest.expires_at)}</Row>
              <Row label="Status">{latest.status}</Row>
            </section>
          )}

          {(money.due_cents > 0 || d.payments.length > 0) && (
            <section className="rounded-lg border border-neutral-800 p-4 space-y-3">
              <h2 className="font-semibold">Payments</h2>
              <div>
                <Row label="Due">{formatCentsSGD(money.due_cents)}</Row>
                <Row label="Received">{formatCentsSGD(money.captured_cents)}</Row>
                <Row label="Claimed, not confirmed">{formatCentsSGD(money.claimed_cents)}</Row>
              </div>
              {closed && money.captured_cents > 0 && (
                <p className="text-sm text-amber-300">
                  This plan is closed and {formatCentsSGD(money.captured_cents)} was received. Check the refunds below and send them by hand.
                </p>
              )}
              {d.payments.map((p) => ["pending", "authorized"].includes(p.status) ? (
                <PaymentClaim key={p.id} payment={p} requestId={id} from="request" />
              ) : (
                <p key={p.id} className="border-t border-neutral-800/60 pt-3 text-sm text-neutral-400">
                  <span className="font-mono">{p.reference ?? p.rail}</span> · {p.payer_name} · {formatCentsSGD(p.amount_cents)} · {p.status === "captured" ? "received" : p.status === "failed" ? "not received" : p.status}
                  {p.confirmed_by_name && ` · checked by ${p.confirmed_by_name}`}
                </p>
              ))}
            </section>
          )}

          <ContactSection id={id} status={r.status} needsBooking={!!r.needs_booking} contact={d.contact} />

          <PlanMoneySections id={id} plan={r as Parameters<typeof PlanMoneySections>[0]["plan"]} detail={d} />

          {r.status === "accepted" && (
            <section className="rounded-lg border border-neutral-800 p-4 space-y-3">
              <h2 className="font-semibold">Book</h2>
              {!d.paid ? (
                <p className="text-sm text-neutral-400">Booking opens once the full amount is marked received.</p>
              ) : (
                <form action={`/admin/requests/${id}/book`} method="post" className="space-y-2">
                  <p className="text-sm text-neutral-400">Book with the venue first, then record it here. The group sees the plan as booked.</p>
                  <input name="vendor" required maxLength={200} aria-label="Vendor" placeholder="Vendor" className={FIELD} />
                  <input name="external_ref" maxLength={200} aria-label="Booking reference" placeholder="Booking reference (optional)" className={FIELD} />
                  <input name="confirmation_url" type="url" aria-label="Confirmation link" placeholder="Confirmation link (optional)" className={FIELD} />
                  <button type="submit" className={BUTTON}>Record booking</button>
                </form>
              )}
            </section>
          )}
        </div>

        <div className="space-y-6">
          <section className="rounded-lg border border-neutral-800 p-4">
            <h2 className="text-sm font-semibold mb-3">Viability</h2>
            <ul className="space-y-2 text-sm">
              {checklist.map((c, i) => (
                <li key={i} className="flex gap-2">
                  <span className={c.ok ? "text-emerald-400" : "text-amber-400"}>
                    {c.ok ? "✓" : "!"}
                  </span>
                  <span className={c.ok ? "text-neutral-300" : "text-amber-200/90"}>{c.label}</span>
                </li>
              ))}
            </ul>
          </section>

          {!["draft", "voting"].includes(r.status) && (
            <section className="rounded-lg border border-neutral-800 p-4 space-y-3">
              <h2 className="text-sm font-semibold">Organiser conversation</h2>
              <p className="text-xs text-neutral-500">
                Private to the organiser and admins. {d.conversation?.status === "open"
                  ? "Open: the organiser can reply." : "Closed: sending a message opens it."}
              </p>
              <ul className="space-y-2 text-sm">
                {d.messages.map((m) => (
                  <li key={m.id}>
                    <span className="block text-xs text-neutral-500">
                      {m.author_name ?? "WIBEZ"} · {m.author_role} · {sgTime(m.created_at)}
                    </span>
                    <span className="whitespace-pre-wrap">{m.redacted ? "Message removed" : m.body}</span>
                  </li>
                ))}
                {d.messages.length === 0 && <li className="text-neutral-500">No messages yet.</li>}
              </ul>
              <form action={`/admin/requests/${id}/conversation`} method="post" className="space-y-2">
                <input type="hidden" name="action" value="message" />
                <textarea name="body" required maxLength={2000} rows={3} aria-label="Message to the organiser" className={FIELD} />
                <button type="submit" className={BUTTON}>Send to organiser</button>
              </form>
              <form action={`/admin/requests/${id}/conversation`} method="post">
                <input type="hidden" name="action" value={d.conversation?.status === "open" ? "close" : "open"} />
                <button type="submit" className={BUTTON}>
                  {d.conversation?.status === "open" ? "Close the case" : "Open without a message"}
                </button>
              </form>
            </section>
          )}

          <section className="rounded-lg border border-neutral-800 p-4">
            <h2 className="text-sm font-semibold mb-1">Actions</h2>
            <p className="text-xs text-neutral-500 mb-3">
              From <span className="font-mono">{r.status}</span>. Postgres decides what is legal.
            </p>
            <div className="flex flex-col gap-2">
              {r.decided_at && d.quote_draft?.status === "awaiting_admin" && (
                <a href={`/admin/requests/${id}/quote`}
                   className="bg-brand-primary text-white font-semibold px-4 py-2 rounded-lg text-sm text-center">
                  Review AI draft and approve quote
                </a>
              )}
              {d.actions.filter((a) => !["quoted", "accepted", "booked"].includes(a.to_status) && !(r.status === "booked" && a.to_status === "cancelled")).map((a) => (
                <form key={a.to_status} action={`/admin/requests/${id}/transition`} method="post">
                  <input type="hidden" name="to" value={a.to_status} />
                  <button type="submit"
                          className="w-full bg-neutral-800 hover:bg-neutral-700 transition
                                     text-white px-4 py-2 rounded-lg text-sm text-left">
                    {a.to_status.replace(/_/g, " ")}
                    {a.note && <span className="block text-xs text-neutral-500">{a.note}</span>}
                  </button>
                </form>
              ))}
              {d.actions.length === 0 && (
                <p className="text-sm text-neutral-500">Terminal — nothing left to do here.</p>
              )}
            </div>
          </section>

          <section className="rounded-lg border border-neutral-800 p-4">
            <h2 className="text-sm font-semibold mb-3">Venues</h2>
            {d.venues.length === 0 ? (
              <p className="text-sm text-neutral-500">
                None on file for {r.activity_type}. This is one you have not booked before.
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {d.venues.map((v) => (
                  <li key={v.id}>
                    <span className={v.bookable ? "" : "text-neutral-500"}>{v.name}</span>
                    {v.bookable && <span className="ml-2 text-xs text-emerald-400">bookable</span>}
                    <span className="block text-xs text-neutral-600">{v.address}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
