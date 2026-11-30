import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { router } from "expo-router";
import QRCode from "react-native-qrcode-svg";
import { api, onSessionChange } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money, sgTime } from "@/lib/format";
import { paynowState } from "@/lib/paynow";
import { Button, ErrorNotice, Loading, Pill } from "./ui";
import { makeStyles, space, type } from "./theme";

type ManualQr = Awaited<ReturnType<typeof api.paynow>>;

export const CLAIMED_COPY = "Thanks. WIBEZ will check the account and confirm.";
export const DEADLINE_PASSED_COPY = "The payment deadline has passed. Don't send money for this quote now.";

/** "Fri, 4 Dec, 3:00 pm (Singapore time)" */
export const deadlineLabel = (iso: string) => `${sgTime(iso, { weekday: "short" })} (Singapore time)`;

/** Runs one payment call at a time and drops its result if the account changed. */
function usePaymentCall(resetKey: string, reset: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const clear = () => { generation.current++; setBusy(false); setError(null); reset(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onSessionChange(clear), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(clear, [resetKey]);
  async function run(work: (isCurrent: () => boolean) => Promise<void>) {
    const current = generation.current;
    const isCurrent = () => current === generation.current;
    setBusy(true); setError(null);
    try { await work(isCurrent); }
    catch (e) { if (isCurrent()) setError(e instanceof Error ? e.message : "Please try again."); }
    finally { if (isCurrent()) setBusy(false); }
  }
  return { busy, error, run };
}

/**
 * The manual PayNow QR and the "I've paid" claim. The claim records that
 * someone says money was sent; only a WIBEZ admin can mark it received.
 */
export function PayNowPanel({ planId, paymentId, deadline, onClaimed }: {
  planId: string; paymentId?: string;
  /** null for an extra cost agreed after the quote, which has no deadline. */
  deadline: string | null; onClaimed: () => void | Promise<unknown>;
}) {
  const s = useStyles();
  const [qr, setQr] = useState<ManualQr | null>(null);
  const [claimed, setClaimed] = useState(false);
  const { busy, error, run } = usePaymentCall(`${planId}:${paymentId ?? ""}`, () => { setQr(null); setClaimed(false); });
  const payBy = qr ? qr.expires_at : deadline;
  const late = !!payBy && new Date(payBy).getTime() <= Date.now();

  return <View style={s.stack}>
    {error && <ErrorNotice message={error} />}
    {claimed ? <Text style={s.body} accessibilityLiveRegion="polite">{CLAIMED_COPY}</Text>
    : !qr ? <>
      {!!deadline && <Text style={s.body}>Pay by {deadlineLabel(deadline)}.</Text>}
      <Button label={busy ? "Loading…" : "Show PayNow QR"} disabled={busy} onPress={() => void run(async (isCurrent) => {
        const result = await api.paynow(planId, paymentId);
        if (isCurrent()) setQr(result);
      })} />
    </> : <>
      {late ? <Text style={s.body}>{DEADLINE_PASSED_COPY} If you already sent it, tap I&apos;ve paid so WIBEZ can check.</Text> : <>
        <View style={s.qrFrame}><QRCode value={qr.qr_payload} size={216} backgroundColor="#FFFFFF" color="#000000" /></View>
        <Text style={s.label}>{qr.payee}</Text>
        <Text selectable style={s.body}>Reference: {qr.reference}</Text>
        <Text style={s.body}>Send exactly {money(qr.amount_cents)} with this reference in your bank app.</Text>
        {!!qr.expires_at && <Text style={s.label}>Pay by {deadlineLabel(qr.expires_at)}. After that this quote can&apos;t be paid.</Text>}
      </>}
      <Button label={busy ? "Recording…" : "I've paid"} disabled={busy} onPress={() => void run(async (isCurrent) => {
        await api.markPaid(planId, undefined, qr.payment_id);
        if (isCurrent()) setClaimed(true);
        await onClaimed();
      })} />
    </>}
  </View>;
}

/** Report money already sent, when the deadline has passed and no QR may be shown. */
export function LatePaymentClaim({ planId, paymentId, onClaimed }: {
  planId: string; paymentId: string; onClaimed: () => void | Promise<unknown>;
}) {
  const s = useStyles();
  const { busy, error, run } = usePaymentCall(`${planId}:${paymentId}`, () => {});
  return <View style={s.stack}>
    {error && <ErrorNotice message={error} />}
    <Text style={s.body}>{DEADLINE_PASSED_COPY} If you already sent it, tap I&apos;ve paid so WIBEZ can check.</Text>
    <Button label={busy ? "Recording…" : "I've paid"} variant="secondary" disabled={busy} onPress={() => void run(async () => {
      await api.markPaid(planId, undefined, paymentId);
      await onClaimed();
    })} />
  </View>;
}

/** Payment on the plan card, for every member of the group, once the quote is accepted. */
export function PlanPayment({ planId, planStatus, quote, paid, dueCents, refreshKey, onChanged }: {
  planId: string; planStatus: string; paid: boolean; dueCents?: number; refreshKey: string;
  quote: { status: string; total_cents: number; expires_at: string };
  onChanged: () => void | Promise<unknown>;
}) {
  const s = useStyles();
  const payments = useApi(() => api.paymentsFor(planId), [planId, refreshKey]);
  const methods = useApi(() => api.paymentMethods.list(), []);
  // Without both answers a QR could be offered on top of a payment already under way.
  if (payments.error || methods.error) {
    return <ErrorNotice message={payments.error ?? methods.error!} onRetry={() => { void payments.reload(); void methods.reload(); }} />;
  }
  if (!payments.data || !methods.data) return <Loading />;

  const state = paynowState({
    rows: payments.data, quote, planStatus, paid, due_cents: dueCents, cardsAvailable: methods.data.available, now: Date.now(),
  });
  const changed = async () => { await Promise.all([payments.reload(), onChanged()]); };
  const openPayScreen = () => router.push({ pathname: "/requests/pay", params: { id: planId } });

  switch (state.kind) {
    case "paid":
      return <View style={s.stack}><Pill label="Payment received" tone="good" /><Text style={s.body}>{planStatus === "booked" ? "Everything owed has been received." : "Not booked yet. WIBEZ books next."}</Text></View>;
    case "closed":
      return null;
    case "claimed":
      return <View style={s.stack}>
        <Pill label="Waiting for confirmation" tone="warn" />
        <Text style={s.body}>A transfer of {money(state.amount_cents)} is recorded as sent. {CLAIMED_COPY}</Text>
      </View>;
    case "expired":
      return state.claim_payment_id
        ? <LatePaymentClaim planId={planId} paymentId={state.claim_payment_id} onClaimed={changed} />
        : <Text style={s.body}>{DEADLINE_PASSED_COPY}</Text>;
    case "pay_screen":
      return <View style={s.stack}>
        <Text style={s.body}>Pay by {deadlineLabel(quote.expires_at)}.</Text>
        <Button label={state.reason === "per_member" ? "Pay your share" : "Continue to payment"} onPress={openPayScreen} />
      </View>;
    case "show_qr":
      return <View style={s.stack}>
        <Text style={s.body}>Anyone in the group can pay. {money(state.amount_cents)} to pay; {state.extra ? "this is the extra cost the organiser agreed to." : "WIBEZ confirms it before booking."}</Text>
        {state.received_cents > 0 && <Text style={s.body}>WIBEZ has received {money(state.received_cents)} so far.</Text>}
        {state.not_received && <Text style={s.body}>WIBEZ couldn&apos;t find the last transfer in the account. If money left your bank, contact WIBEZ before paying again.</Text>}
        <PayNowPanel planId={planId} deadline={state.extra ? null : quote.expires_at} onClaimed={changed} />
      </View>;
  }
}

const useStyles = makeStyles((t) => ({
  stack: { gap: space.md },
  body: { ...type.small, color: t.muted, lineHeight: 20 },
  label: { ...type.bodyMed, color: t.text },
  qrFrame: { padding: space.md, backgroundColor: "#FFFFFF", alignSelf: "center" },
}));
