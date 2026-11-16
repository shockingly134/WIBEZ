import { useEffect, useRef, useState } from "react";
import { AppState, Linking, ScrollView, Share, Switch, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import QRCode from "react-native-qrcode-svg";
import { buildPayNowPayload } from "@wibez/core";
import { api, onSessionChange } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { walletAmountCents } from "@/lib/wallet";
import { saveQr } from "@/lib/wallet-files";
import { confirmAction } from "@/lib/dialog";
import { Button, Card, ErrorNotice, Screen, Touchable } from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";

const cardsApi = api.paymentMethods;

export default function PaymentMethodsScreen() {
  const s = useStyles(); const { t } = useTheme();
  const qrRef = useRef<{ toDataURL: (callback: (data: string) => void) => void } | null>(null);
  const cards = useApi(() => cardsApi.list(), []);
  const proxy = useApi(() => api.payoutProxy.get(), []);
  const me = useApi(() => api.me(), []);
  const [value, setValue] = useState(""); const [name, setName] = useState(""); const [shared, setShared] = useState(false);
  const [amount, setAmount] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  useEffect(() => onSessionChange(() => { setValue(""); setName(""); setShared(false); setAmount(""); setError(""); setMessage(""); }), []);
  useEffect(() => { if (proxy.data) { setValue(proxy.data.value); setName(proxy.data.display_name ?? ""); setShared(proxy.data.shared_at !== null); } }, [proxy.data]);
  const reloadCards = cards.reload, reloadProxy = proxy.reload;
  useEffect(() => { const sub = AppState.addEventListener("change", state => { if (state === "active") { void reloadProxy(); void reloadCards(); } }); return () => sub.remove(); }, [reloadProxy, reloadCards]);
  async function run(work: () => Promise<unknown>, success?: string) { setBusy(true); setError(""); setMessage(""); try { await work(); if (success) setMessage(success); } catch (e) { setError(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } }
  const cents = amount.trim() ? walletAmountCents(amount) : 0;
  let qr: string | null = null;
  if (proxy.data && cents !== null && me.data) { try { qr = buildPayNowPayload({ proxy: proxy.data, amount_cents: cents, editable_amount: !amount.trim(), reference: "WIBEZ", merchant_name: proxy.data.display_name ?? me.data.display_name }); } catch { /* Show a recovery message below. */ } }
  return <Screen><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
    <View style={s.header}><Touchable accessibilityLabel="Back to wallet" onPress={() => router.back()} style={s.icon}><Ionicons name="arrow-back" size={24} color={t.text} /></Touchable><Text style={s.title}>Payment methods</Text></View>
    {error ? <ErrorNotice message={error} /> : null}{message ? <Text accessibilityRole="alert" style={s.body}>{message}</Text> : null}
    <Text style={s.heading}>Cards</Text><Text style={s.body}>Saved cards are for WIBEZ purchases. Group repayments are made directly between members.</Text>
    {cards.error ? <ErrorNotice message={cards.error} onRetry={cards.reload} /> : cards.loading && !cards.data ? <Text style={s.muted}>Loading saved cards…</Text> : !cards.data?.available ? <Text style={s.body}>Card setup is not available right now.</Text> : <>
      {cards.data.cards.length === 0 && <Text style={s.muted}>No saved cards yet.</Text>}
      {cards.data.cards.map(card => <Card key={card.id} style={s.gap}><Text style={s.label}>{card.brand.toUpperCase()} ···· {card.last4}{card.is_default ? " · Default" : ""}</Text><Text style={s.muted}>Expires {String(card.exp_month).padStart(2, "0")}/{card.exp_year}</Text>{!card.is_default && <Button label="Make default" variant="secondary" disabled={busy} onPress={() => void run(async () => { await cardsApi.setDefault(card.id); await cards.reload(); }, "Default card updated.")} />}<Button label="Remove card" variant="ghost" disabled={busy} onPress={() => confirmAction("Remove card?", `Remove the card ending ${card.last4}?`, () => run(async () => { await cardsApi.remove(card.id); await cards.reload(); }, "Card removed."))} /></Card>)}
      <Button label="Add card" variant="secondary" disabled={busy} onPress={() => void run(async () => { const result = await cardsApi.setup(); await Linking.openURL(result.url); })} />
    </>}
    <Text style={s.heading}>PayNow receiving details</Text>
    <Text style={s.body}>Add the number linked to your bank. Payments go directly between banks; WIBEZ does not hold your money.</Text>
    {proxy.error ? <ErrorNotice message={proxy.error} onRetry={proxy.reload} /> : proxy.loading && !proxy.data ? <Text style={s.muted}>Loading receiving details…</Text> : null}
    <Card style={s.gap}><Text style={s.label}>PayNow mobile number</Text><TextInput accessibilityLabel="PayNow mobile number" style={s.input} value={value} onChangeText={setValue} keyboardType="phone-pad" placeholder="+65 8123 4567" placeholderTextColor={t.muted} /><Text style={s.label}>Bank display name</Text><TextInput accessibilityLabel="PayNow bank display name" style={s.input} value={name} onChangeText={setName} placeholder="Name shown by your bank" placeholderTextColor={t.muted} /><View style={s.row}><View style={{ flex: 1 }}><Text style={s.label}>Share with people you split with</Text><Text style={s.muted}>They can see your PayNow details when settling up.</Text></View><Switch accessibilityLabel="Share PayNow details with people you split with" value={shared} onValueChange={setShared} /></View><Button label="Save PayNow details" disabled={busy || proxy.loading || Boolean(proxy.error) || !value.trim()} onPress={() => void run(async () => { await api.payoutProxy.set({ kind: "mobile", value: value.trim(), display_name: name.trim() || undefined, shared }); await proxy.reload(); }, "PayNow details saved.")} />{proxy.data && <Button label="Remove PayNow details" variant="ghost" disabled={busy} onPress={() => confirmAction("Remove PayNow details?", "People you split with will no longer see these details.", () => run(async () => { await api.payoutProxy.remove(); setValue(""); setName(""); setShared(false); await proxy.reload(); }, "PayNow details removed."))} />}</Card>
    {proxy.data && <><Text style={s.heading}>Your PayNow QR</Text><Text style={s.body}>Choose an amount or leave it blank for the payer to enter one. Sharing your QR reveals your PayNow number.</Text><TextInput accessibilityLabel="Optional PayNow request amount in Singapore dollars" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="Optional amount (SGD)" placeholderTextColor={t.muted} style={s.input} />{amount.trim() && cents === null ? <Text accessibilityRole="alert" style={{ color: t.red }}>Enter a positive amount with up to two decimal places.</Text> : null}{qr ? <View style={s.qr}><QRCode getRef={ref => { qrRef.current = ref; }} value={qr} size={210} backgroundColor="#FFFFFF" color="#111111" /></View> : <Text style={s.muted}>Check your saved details and amount to generate a QR.</Text>}<Text style={s.muted}>Creating a QR does not record or confirm a payment.</Text>{qr && <Button label="Save QR" variant="secondary" disabled={busy} onPress={() => void run(async () => { if (!qrRef.current) throw new Error("QR is not ready yet."); await saveQr(qrRef.current); })} />}<Button label="Copy PayNow number" variant="secondary" onPress={() => void run(() => Clipboard.setStringAsync(proxy.data!.value), "PayNow number copied.")} /><Button label="Share PayNow details" variant="secondary" onPress={() => void Share.share({ message: `PayNow ${proxy.data!.value}${proxy.data!.display_name ? ` · ${proxy.data!.display_name}` : ""}` })} /></>}
  </ScrollView></Screen>;
}
const useStyles = makeStyles(t => ({ content: { padding: 20, gap: 16, width: "100%", maxWidth: 720, alignSelf: "center", paddingBottom: 40 }, header: { flexDirection: "row", alignItems: "center", gap: 12 }, icon: { width: 48, height: 48, justifyContent: "center" }, title: { ...type.title, color: t.text }, heading: { ...type.heading, color: t.text, marginTop: 10 }, label: { ...type.bodyMed, color: t.text }, body: { ...type.body, color: t.text }, muted: { ...type.small, color: t.muted }, gap: { gap: 12 }, row: { flexDirection: "row", alignItems: "center", gap: 12 }, input: { color: t.text, backgroundColor: t.surface, borderColor: t.border, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 48, ...type.body }, qr: { padding: 16, backgroundColor: "#FFFFFF", alignSelf: "center", borderRadius: 12 } }));
