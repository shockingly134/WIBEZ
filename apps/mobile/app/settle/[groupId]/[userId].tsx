import { useRef, useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as Crypto from "expo-crypto";
import QRCode from "react-native-qrcode-svg";
import { convertToSgd, decimalMinor, foreignForSgd, formatForeignMinor, settlementRateLabel, MAX_EXPENSE_CENTS, type SettlementCreateInput, type SettlementForeignPayment, type WalletRate } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money } from "@/lib/format";
import { Button, Card, ErrorNotice, Screen, Touchable } from "@/components/ui";
import { SettlementConversion } from "@/components/settlement-conversion";
import { makeStyles, type, useTheme } from "@/components/theme";

const currencies = ["SGD", "USD", "MYR", "AUD", "EUR", "GBP", "JPY", "THB", "IDR", "INR", "HKD", "CNY", "KRW", "VND", "PHP", "KWD", "BHD"];
type Method = "paynow" | "cash" | "other";

/** Money moves outside WIBEZ. Only recipient confirmation changes balances. */
export default function SettleScreen() {
  const { t } = useTheme(), s = useStyles();
  const { groupId, userId, amount } = useLocalSearchParams<{ groupId: string; userId: string; amount?: string }>();
  const amountCents = Number(amount ?? 0);
  const valid = Number.isSafeInteger(amountCents) && amountCents > 0 && amountCents <= MAX_EXPENSE_CENTS;
  const [currency, setCurrency] = useState("SGD");
  const [paymentDate, setPaymentDate] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" }));
  const [rate, setRate] = useState<WalletRate | null>(null), [original, setOriginal] = useState("");
  const [rateLoading, setRateLoading] = useState(false), [busy, setBusy] = useState(false), [sent, setSent] = useState(false);
  const [locked, setLocked] = useState(false), [error, setError] = useState("");
  const [savedFx, setSavedFx] = useState<SettlementForeignPayment | null>(null);
  const rateGeneration = useRef(0), sending = useRef(false), intent = useRef<SettlementCreateInput | null>(null);
  const payee = useApi(() => api.publicProfile(userId!), [userId]);
  const qr = useApi(() => valid && currency === "SGD" ? api.money.peerPaynow(groupId!, userId!, amountCents) : Promise.resolve(null), [groupId, userId, amountCents, currency, valid]);
  function invalidateRate() { rateGeneration.current++; setRate(null); setOriginal(""); setRateLoading(false); setError(""); }
  async function getRate() {
    const generation = ++rateGeneration.current;
    setRateLoading(true); setError("");
    try {
      const result = await api.walletPlus.rate(currency, paymentDate);
      if (generation !== rateGeneration.current) return;
      const suggested = foreignForSgd(amountCents, result);
      setRate(result);
      if (!original.trim()) setOriginal(formatForeignMinor(suggested, currency, result.minor_digits).slice(currency.length + 1));
    } catch (e) { if (generation === rateGeneration.current) setError(e instanceof Error ? e.message : "Could not get a published rate. Try again."); }
    finally { if (generation === rateGeneration.current) setRateLoading(false); }
  }
  let converted = currency === "SGD" ? amountCents : 0;
  let originalMinor = 0, inputError = "";
  if (currency !== "SGD" && rate && original) {
    try { originalMinor = decimalMinor(original, rate.minor_digits); converted = convertToSgd(originalMinor, rate); }
    catch (e) { inputError = e instanceof Error ? e.message : "Check the amount"; }
  }
  async function markSent(method: Method) {
    if (sending.current || sent || !valid || !converted || inputError || rateLoading) return;
    sending.current = true; setBusy(true); setError("");
    if (!intent.current) {
      rateGeneration.current++;
      intent.current = {
        to_user_id: userId!, amount_cents: converted, method, idempotency_key: Crypto.randomUUID(),
        foreign: currency !== "SGD" && rate ? { currency, amount_minor: originalMinor, rate_id: rate.id, payment_date: paymentDate } : null,
      };
      setLocked(true);
    }
    try {
      const result = await api.money.settle(groupId!, intent.current);
      setSavedFx(result.foreign_payment); setSent(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not record the payment. Retry the same payment below."); }
    finally { sending.current = false; setBusy(false); }
  }
  if (!valid) return <Screen><ErrorNotice message="Choose a valid SGD balance from your group before recording a payment." /></Screen>;
  if (sent) return <Screen><View style={s.content}>
    <Text style={s.title}>Payment recorded</Text>
    <Text style={s.body}>Pending recipient confirmation. Your balance changes only after they confirm receipt.</Text>
    {savedFx && <Card><SettlementConversion payment={savedFx} sgdCents={intent.current!.amount_cents} /></Card>}
    <Button label="Back to the money" onPress={() => router.replace(`/groups/${groupId}/money`)} />
  </View></Screen>;
  return <Screen><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
    <View style={{ gap: 8 }}><Text style={s.title}>Pay someone back</Text><Text style={s.body}>To {payee.data?.display_name ?? "your group member"}</Text><Text style={s.body}>Selected balance: <Text style={{ color: t.text, fontWeight: "700" }}>{money(amountCents)}</Text></Text></View>
    <View style={{ gap: 12 }}>
      <Text style={s.label}>Payment currency</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, padding: 6 }}>
        {currencies.map(c => <Touchable key={c} accessibilityRole="tab" selected={currency === c} disabled={locked} onPress={() => { invalidateRate(); setCurrency(c); }} style={[s.chip, currency === c && { backgroundColor: t.violetSoft }]}><Text style={{ color: currency === c ? t.violet : t.muted, fontWeight: "600" }}>{c}</Text></Touchable>)}
      </ScrollView>
    </View>
    {currency !== "SGD" ? <Card style={{ gap: 16 }}>
      <Text style={s.label}>Payment date · Singapore</Text>
      <TextInput accessibilityLabel="Payment date YYYY-MM-DD" editable={!locked} style={s.input} value={paymentDate} onChangeText={v => { invalidateRate(); setPaymentDate(v); }} placeholder="YYYY-MM-DD" placeholderTextColor={t.muted} />
      <Button variant="secondary" label={rateLoading ? "Getting rate…" : rate ? "Refresh published rate" : "Get published rate"} disabled={locked || rateLoading} onPress={() => void getRate()} />
      {rate && <>
        <Text style={s.label}>Amount paid in {currency}</Text>
        <TextInput accessibilityLabel={`Amount paid in ${currency}`} editable={!locked} keyboardType="decimal-pad" style={s.input} value={original} onChangeText={setOriginal} />
        {!!inputError && <Text accessibilityRole="alert" style={{ color: t.red }}>{inputError}</Text>}
        {!!converted && !inputError && <View style={{ gap: 8 }}>
          <Text style={s.conversion}>{money(converted)} toward the SGD balance</Text>
          <Text style={s.body}>{settlementRateLabel(rate)}</Text>
          <Text style={s.small}>{rate.source} · Published {rate.rate_date}. Rate display rounded to 6 decimals; calculation uses full precision.</Text>
          {converted !== amountCents && <Text style={{ ...s.body, color: t.amber }}>{money(Math.abs(converted - amountCents))} {converted < amountCents ? "less" : "more"} than the selected balance. Review the rounded amount before recording.</Text>}
        </View>}
      </>}
      <Text style={s.small}>Send money outside WIBEZ, using a method you both agree on. This reference rate may differ from your bank’s rate and fees. The recipient reviews the currency and amount before confirming.</Text>
    </Card> : <View style={{ gap: 16 }}>
      {qr.data ? <>
        <Text style={s.body}>PayNow to {qr.data.payee_display_name} · SGD only</Text>
        <View style={{ alignSelf: "center", backgroundColor: "#FFFFFF", padding: 24, borderRadius: 24 }}><QRCode value={qr.data.qr_payload} size={216} /></View>
        <Text style={s.small}>{qr.data.reference} · Check the recipient’s name in your banking app.</Text>
      </> : <Text style={s.body}>{qr.loading ? "Loading PayNow details…" : "PayNow unavailable. You can still record a cash payment or an external transfer."}</Text>}
    </View>}
    {!!error && <ErrorNotice message={error} />}
    <Text style={s.label}>{locked ? "Retry this same payment" : "After you have paid"}</Text>
    {locked ? <Button label={busy ? "Recording…" : "Retry recording payment"} disabled={busy} onPress={() => void markSent(intent.current!.method ?? "other")} /> : <>
      {currency === "SGD" && <Button label="I sent it with PayNow" disabled={busy || !qr.data} onPress={() => void markSent("paynow")} />}
      <Button label="Record external transfer" disabled={busy || rateLoading || !converted || !!inputError} onPress={() => void markSent("other")} />
      <Button label={`Record cash payment${currency !== "SGD" ? ` · ${currency}` : ""}`} variant="secondary" disabled={busy || rateLoading || !converted || !!inputError} onPress={() => void markSent("cash")} />
    </>}
    <Text style={s.small}>WIBEZ records the payment and holds no funds. Claims remain pending until the recipient confirms. The recorded rate stays fixed.</Text>
  </ScrollView></Screen>;
}

const useStyles = makeStyles(t => ({
  content: { width: "100%", maxWidth: 680, alignSelf: "center", padding: 20, paddingBottom: 40, gap: 24 },
  title: { ...type.title, color: t.text },
  label: { ...type.bodyMed, color: t.text },
  body: { ...type.body, color: t.muted, lineHeight: 24 },
  small: { color: t.muted, fontSize: 13, lineHeight: 20 },
  conversion: { color: t.text, fontSize: 20, lineHeight: 28, fontWeight: "700", fontVariant: ["tabular-nums"] },
  input: { minHeight: 52, padding: 14, color: t.text, backgroundColor: t.surfaceAlt, borderRadius: 16, fontSize: 16 },
  chip: { minHeight: 48, paddingHorizontal: 16, alignItems: "center", justifyContent: "center", borderRadius: 24, backgroundColor: t.surface },
}));
