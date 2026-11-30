import { useEffect, useRef, useState } from "react";
import { AppState, Linking, RefreshControl, ScrollView, Text } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as Crypto from "expo-crypto";
import { api, onSessionChange } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money } from "@/lib/format";
import { currentSinglePayment } from "@/lib/paynow";
import { Button, Card, ErrorNotice, Loading, Pill, Screen } from "@/components/ui";
import { CLAIMED_COPY, DEADLINE_PASSED_COPY, LatePaymentClaim, PayNowPanel, deadlineLabel } from "@/components/paynow-panel";
import { makeStyles, space, type } from "@/components/theme";

type Quote = { total_cents: number; expires_at: string; status: string };

/** Merchant purchases stay separate from member-to-member repayments. */
export default function PayScreen() {
  const s = useStyles();
  const { id, payment_id } = useLocalSearchParams<{ id: string; payment_id?: string }>();
  const payments = useApi(() => api.paymentsFor(id!), [id]);
  const plan = useApi(() => api.getRequest(id!), [id]);
  const me = useApi(() => api.me(), []);
  const methods = useApi(() => api.paymentMethods.list(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const key = useRef(Crypto.randomUUID());
  const generation = useRef(0);
  useEffect(() => onSessionChange(() => { generation.current++; key.current = Crypto.randomUUID(); setError(null); setBusy(false); }), []);
  useEffect(() => { generation.current++; key.current = Crypto.randomUUID(); setError(null); }, [id,payment_id]);
  const reloadPayments = payments.reload, reloadPlan = plan.reload;
  useEffect(() => { const sub = AppState.addEventListener("change", state => { if (state === "active") { void reloadPayments(); void reloadPlan(); } }); return () => sub.remove(); }, [reloadPayments,reloadPlan]);
  async function refresh() { setRefreshing(true); try { await Promise.all([payments.reload(),plan.reload(),methods.reload()]); } finally { setRefreshing(false); } }
  async function run(work: () => Promise<void>) { const current = generation.current; setBusy(true); setError(null); try { await work(); } catch (e) { if (current === generation.current) setError(e instanceof Error ? e.message : "Please try again."); } finally { if (current === generation.current) setBusy(false); } }
  if ((payments.loading && !payments.data) || (plan.loading && !plan.data) || (me.loading && !me.data)) return <Screen><Loading /></Screen>;
  if (payments.error || plan.error || me.error) return <Screen><ErrorNotice message={payments.error ?? plan.error ?? me.error!} onRetry={() => void refresh()} /></Screen>;
  const rows = (payments.data ?? []).filter(p => p.kind === "activity" && p.status !== "cancelled");
  const perMember = rows.some(p => p.collection_mode === "per_member");
  const single = !perMember && !payment_id;
  const found = payment_id ? rows.find(p => p.id === payment_id && (p.collection_mode === "single" || p.user_id === me.data?.id)) : perMember ? rows.find(p => p.user_id === me.data?.id && p.collection_mode === "per_member") : currentSinglePayment(rows);
  const quote = plan.data?.quote as Quote | null;
  const planPaid = !!plan.data?.paid;
  // A bank transfer that never arrived, or arrived short, leaves money to pay by PayNow.
  const leftover = single && !planPaid && !!found && ["captured","failed"].includes(found.status);
  const selected = leftover ? undefined : found;
  const received = plan.data?.payment_summary?.captured_cents ?? 0;
  const due = plan.data?.payment_summary?.due_cents ?? quote?.total_cents ?? 0;
  // An extra cost agreed after the quote was paid: one PayNow transfer, with no deadline.
  const extra = !payment_id && !!quote && !planPaid && received >= quote.total_cents && due > received
    && !["cancelled","expired","declined"].includes(plan.data?.status ?? "");
  const openExtra = extra ? currentSinglePayment(rows) : undefined;
  const amount = extra ? (openExtra && ["pending","authorized"].includes(openExtra.status) ? openExtra.amount_cents : due - received)
    : leftover ? due - received : selected?.amount_cents ?? quote?.total_cents;
  // One payer: only captured money covering the quote counts. A share: that share's own row.
  const paid = single ? planPaid : selected?.status === "captured";
  const manual = !!selected && selected.rail === "paynow" && !selected.checkout_status;
  const claimed = selected?.status === "authorized";
  const checkoutActive = selected?.checkout_status === "open" || selected?.checkout_status === "creating";
  const payable = !!quote && quote.status === "accepted" && new Date(quote.expires_at).getTime() > Date.now() && !["cancelled","expired","declined"].includes(plan.data?.status ?? "");
  const missingShare = (perMember || !!payment_id) && !selected;
  const terminal = selected && ["failed","refunded"].includes(selected.status);
  const lateClaim = !!quote && manual && selected?.status === "pending" && new Date(quote.expires_at).getTime() <= Date.now() ? selected.id : null;
  const reloadMoney = () => Promise.all([payments.reload(), plan.reload()]);
  const currentGeneration = generation.current;
  return <Screen><ScrollView contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
    <Text style={s.heading}>{extra ? "Pay the extra cost" : paid ? "Payment received" : perMember ? "Pay your share" : "Pay for this plan"}</Text>
    <Text style={s.body}>{plan.data?.title}</Text>
    {error && <ErrorNotice message={error} />}
    {extra ? <>
      <Text style={s.amount}>{money(amount ?? 0)}</Text>
      {openExtra?.status === "authorized" ? <><Pill label="Waiting for confirmation" tone="warn" /><Text style={s.body}>{CLAIMED_COPY}</Text></> : <>
        <Text style={s.body}>The organiser agreed to this extra cost. Anyone in the group can pay it by PayNow.</Text>
        <Card><PayNowPanel planId={id!} deadline={null} onClaimed={reloadMoney} /></Card>
      </>}
    </> : missingShare ? <Text style={s.body}>There is no payment of yours to make for this plan.</Text> : <>
      {amount != null && <Text style={s.amount}>{money(amount)}</Text>}
      {paid ? <><Pill label="Received" tone="good" /><Text style={s.body}>{plan.data?.status === "booked" ? "The booking is confirmed." : "Your payment is received. The booking will appear once the venue confirms it."}</Text></> : claimed ? <><Pill label="Waiting for confirmation" tone="warn" /><Text style={s.body}>{CLAIMED_COPY}</Text></> : terminal ? <Text style={s.body}>This payment is {selected.status}. Contact the organiser before making another payment.</Text> : !payable ? (lateClaim ? <LatePaymentClaim planId={id!} paymentId={lateClaim} onClaimed={reloadMoney} /> : <Text style={s.body}>{quote?.status === "accepted" && new Date(quote.expires_at).getTime() <= Date.now() ? DEADLINE_PASSED_COPY : "This quote is no longer payable. Return to the plan for its latest status."}</Text>) : <>
        <Text style={s.body}>{perMember ? "This is your individual activity payment to WIBEZ." : "One person pays the full quote to WIBEZ. Any repayments between friends happen separately."}</Text>
        {leftover ? <>
          <Text style={s.body}>{found?.status === "captured" ? `WIBEZ has received ${money(received)} so far. Pay the rest by PayNow.` : "WIBEZ couldn't find the last transfer in the account. If money left your bank, contact WIBEZ before paying again."}</Text>
          <Card><PayNowPanel planId={id!} deadline={quote!.expires_at} onClaimed={reloadMoney} /></Card>
        </> : checkoutActive ? <>
          <Pill label="Checkout awaiting payment" tone="warn" />
          <Text style={s.body}>A returned or closed checkout is not proof of payment. Refresh here after paying. A declined card can be retried in the same checkout.</Text>
          {selected.checkout_id ? <><Button label={busy ? "Opening…" : "Resume secure checkout"} disabled={busy} onPress={() => void run(async () => { const result = await api.merchantCheckout(id!,{ idempotency_key:key.current,payment_id:selected.id }); if(currentGeneration===generation.current) await Linking.openURL(result.url); })} /><Button label="Cancel unpaid checkout" variant="secondary" disabled={busy} onPress={() => void run(async () => { await api.cancelMerchantCheckout(id!,selected.checkout_id!); key.current=Crypto.randomUUID(); await payments.reload(); })} /></> : <Text style={s.body}>Another member has started this payment. Ask them to finish or cancel checkout.</Text>}
        </> : manual ? <>
          <Text style={s.body}>This payment uses the bank instructions already issued. A person confirms receipt.</Text>
          <Card><PayNowPanel planId={id!} paymentId={selected.id} deadline={quote!.expires_at} onClaimed={reloadMoney} /></Card>
        </> : methods.error ? <ErrorNotice message={methods.error} onRetry={methods.reload} /> : methods.data?.available ? <>
          <Text style={s.body}>Continue to secure checkout to choose a card or PayNow and confirm the exact amount. Your saved cards are available there.</Text>
          <Text style={s.label}>Pay by {deadlineLabel(quote!.expires_at)}.</Text>
          {selected?.checkout_status === "expired" && <Text style={s.body}>The previous checkout was cancelled or expired. You can start a new one.</Text>}
          {selected?.checkout_status === "failed" && <Text style={s.body}>The previous payment failed. You can try again.</Text>}
          <Button label={busy ? "Opening checkout…" : `Continue to pay ${money(amount ?? 0)}`} disabled={busy || methods.loading} onPress={() => void run(async () => { const result=await api.merchantCheckout(id!,{idempotency_key:["expired","failed"].includes(selected?.checkout_status ?? "") ? Crypto.randomUUID() : key.current,...(selected?.collection_mode==="per_member" ? {payment_id:selected.id}: {})}); await payments.reload(); if(currentGeneration===generation.current) await Linking.openURL(result.url); })} />
        </> : methods.loading ? <Loading /> : selected ? <Text style={s.body}>Secure payments are not connected yet. Contact the organiser for payment instructions.</Text>
        : <Card><PayNowPanel planId={id!} deadline={quote!.expires_at} onClaimed={reloadMoney} /></Card>}
      </>}
    </>}
    <Button label={refreshing ? "Refreshing…" : "Refresh payment status"} variant="secondary" disabled={refreshing || busy} onPress={() => void refresh()} />
    <Button label="Back to the plan" variant="ghost" onPress={() => router.replace(`/requests/${id}`)} />
  </ScrollView></Screen>;
}
const useStyles = makeStyles(t => ({
  content:{padding:space.lg,gap:space.md,paddingBottom:space.xxl,width:"100%",maxWidth:640,alignSelf:"center"},
  heading:{...type.title,color:t.text},body:{...type.body,color:t.muted,lineHeight:24},label:{...type.bodyMed,color:t.text},
  amount:{fontSize:36,fontWeight:"700",color:t.text,fontVariant:["tabular-nums"],marginVertical:space.sm},
}));
