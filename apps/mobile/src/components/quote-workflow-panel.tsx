import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import * as Crypto from "expo-crypto";
import { chosenTime, withDefaultEnd, type ActivityRequest } from "@wibez/core";
import { runQuoteDraft } from "@/ai/quote-draft";
import { deviceModelStatus } from "@/ai/device-model";
import { generate, hybridSupported, initHybrid } from "@/ai/firebase-ai";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction } from "@/lib/dialog";
import { sgTime } from "@/lib/format";
import { quoteRequestControls } from "@/lib/quote-workflow";
import { Button, Card, SectionLabel } from "./ui";
import { makeStyles, radius, space, type } from "./theme";

/** Unpublished model prices stay in the admin console. This panel handles requests only. */
export function QuoteWorkflowPanel({ plan, quoteId, onChanged }: { plan: ActivityRequest; quoteId: string | null; onChanged: () => Promise<void> }) {
  const s = useStyles();
  const workflow = useApi(() => api.quoteWorkflow(plan.id), [plan.id]);
  const reloadWorkflow = workflow.reload;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const key = useRef(Crypto.randomUUID());
  const acting = useRef(false);
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const status = workflow.data?.latest?.status;
  useEffect(() => {
    if (!status || !["preparing", "awaiting_model", "awaiting_admin"].includes(status)) return;
    const timer = setInterval(() => void reloadWorkflow(), 4000);
    return () => clearInterval(timer);
  }, [status, reloadWorkflow]);
  useEffect(() => { if (status === "approved" || status === "rejected") void changed.current(); }, [status]);

  const run = useCallback(async (work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true; setBusy(true); setError(null); setNotice(null);
    try { await work(); await reloadWorkflow(); await changed.current(); }
    catch (e) { setError(e instanceof Error ? e.message : "Please try again."); }
    finally { acting.current = false; setBusy(false); }
  }, [reloadWorkflow]);

  if (workflow.error) return <Card><Text accessibilityRole="alert" style={s.error}>{workflow.error}</Text><Button label="Reload quote requests" onPress={() => void reloadWorkflow()} variant="secondary" /></Card>;
  if (!workflow.data) return <Card><Text style={s.body}>Loading quote allowance…</Text></Card>;
  const data = workflow.data;
  const controls = quoteRequestControls(plan, data);
  const snapshot = data.latest?.snapshot;
  const time = chosenTime(plan);
  const confirmed = time ? withDefaultEnd(time) : null;

  async function generateDraft(id: string) {
    if (!hybridSupported) { setNotice("Continue this quote request in WIBEZ on desktop Chrome. This request is saved; continuing it does not use another daily request."); return; }
    const [config, device] = await Promise.all([initHybrid(), deviceModelStatus()]);
    const result = await runQuoteDraft(api, { quoteRequestId: id }, { generate, config, device, online: typeof navigator === "undefined" || navigator.onLine !== false });
    if (result.error) setNotice(result.error);
  }

  function request() {
    void run(async () => {
      const reserved = await api.requestQuote(plan.id, { idempotency_key: key.current });
      // Rotate only after a reservation is acknowledged. Network retries reuse the key.
      key.current = Crypto.randomUUID();
      await reloadWorkflow();
      if (["preparing", "awaiting_model", "failed"].includes(reserved.status)) await generateDraft(reserved.id);
    });
  }

  return <Card style={{ gap: space.md }}>
    <SectionLabel>Quote requests</SectionLabel>
    <Text style={s.count}>{data.usage.remaining} of {data.usage.limit} remaining today</Text>
    <Text style={s.body}>Resets {sgTime(data.usage.reset_at)} Singapore time. A new request uses one allowance, and so does an approved change that needs a new price. Rejecting a quote does not restore it.</Text>
    <Text style={s.body}>{data.revisions.used} of {data.revisions.limit} changes used for this plan. The venue and activity stay the same.</Text>
    {!plan.decided_at ? <Text style={s.body}>Confirm the venue, time and exact number of people first. Older plans need confirmation too.</Text> : <View style={s.summary}>
      <Text style={s.strong}>{snapshot?.venue_name ?? plan.venue_preference}</Text>
      <Text style={s.body}>{snapshot?.activity_type ?? plan.activity_type} · {snapshot?.headcount ?? plan.headcount_requested} people</Text>
      {confirmed && <Text style={s.body}>{sgTime(new Date(confirmed.start))} – {sgTime(new Date(confirmed.end))}{time?.end === null ? " · 2-hour default" : ""}</Text>}
    </View>}
    {data.latest && <Text accessibilityLiveRegion="polite" style={s.strong}>{status === "preparing" ? "Retrieving venue evidence…"
      : status === "awaiting_model" ? "Ready for cloud AI to prepare the draft"
      : status === "awaiting_admin" ? "Sent to the admin for checking. No quote has been issued yet."
      : status === "approved" ? "Admin-approved quote issued"
      : status === "rejected" ? "Quote rejected. To ask again, suggest a change or send a note to the admin below."
      : "Draft could not be prepared. Resume the saved request to try again."}</Text>}
    {!hybridSupported && <Text style={s.body}>Cloud quote drafting currently runs in WIBEZ on desktop Chrome.</Text>}
    {error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
    {notice && <Text accessibilityLiveRegion="polite" style={s.body}>{notice}</Text>}
    {data.latest?.error && !notice && <Text style={s.body}>{data.latest.error}</Text>}
    {controls.initial && <Button label={busy ? "Preparing quote…" : "Request quote"} disabled={busy} onPress={request} />}
    {controls.resume && <Button label={busy ? "Continuing…" : "Continue saved quote request"} disabled={busy} onPress={() => void run(() => generateDraft(data.latest!.id))} />}
    {data.usage.remaining === 0 && <Text style={s.body}>Your daily allowance is used. Existing requests can continue; new requests reopen at the reset above.</Text>}
    {data.revisions.remaining === 0 && <Text style={s.body}>This plan has used its three changes. No more revised quotes can be issued for this plan.</Text>}
    {plan.status === "quoted" && quoteId && <Button label="Reject quote" variant="secondary" disabled={busy} onPress={() => confirmAction("Reject this quote?", "This quote will no longer be payable. Its request still counts toward your daily allowance. You can then suggest a change or send a note to the admin.", () => void run(async () => { await api.rejectQuote(plan.id, quoteId); }), "Reject quote", { destructive: false })} />}
  </Card>;
}

const useStyles = makeStyles(t => ({
  body: { ...type.small, color: t.muted, lineHeight: 21 }, strong: { ...type.bodyMed, color: t.text },
  count: { ...type.heading, color: t.text }, error: { ...type.small, color: t.red },
  summary: { gap: space.xs, padding: space.md, borderRadius: radius.md, backgroundColor: t.surfaceAlt },
}));
