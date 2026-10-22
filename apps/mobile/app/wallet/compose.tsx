import { useEffect, useRef, useState } from "react";
import { Image, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
import { Ionicons } from "@expo/vector-icons";
import { WALLET_CATEGORIES, convertToSgd, decimalMinor, parseDecimalCents, receiptSplit, splitExpense, WalletExpenseSchema, type ReceiptResult, type SplitInput, type WalletExpenseInput, type WalletRate } from "@wibez/core";
import { api, onSessionChange } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction, notify } from "@/lib/dialog";
import { money } from "@/lib/format";
import { readWalletDrafts, removeWalletDraft, saveWalletDraft } from "@/lib/wallet-drafts";
import { walletCached } from "@/lib/wallet-cache";
import { Avatar, Button, Card, ErrorNotice, Pill, Screen, SectionLabel, Touchable } from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

type Mode = SplitInput["mode"];
type Item = { id: string; label: string; amount: string; participants: string[] };
const modes: { value: Mode; label: string }[] = [{ value: "equal", label: "Equal" }, { value: "exact", label: "Exact" }, { value: "percent", label: "Percent" }, { value: "shares", label: "Shares" }, { value: "adjustment", label: "Adjust" }, { value: "itemised", label: "Items" }];
const decimal = (minor: number) => `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;

export default function WalletComposeScreen() {
  const styles = useStyles(); const { t } = useTheme();
  const params = useLocalSearchParams<{ group_id?: string; description?: string; amount?: string; paid_by?: string; template?: string; draft?: string; offline?: string; revise?: string; receipt?: string }>();
  const [group, setGroup] = useState(params.group_id ?? ""); const [description, setDescription] = useState(params.description ?? ""); const [amount, setAmount] = useState(params.amount ?? "");
  const [paidBy, setPaidBy] = useState(params.paid_by ?? ""); const [plan, setPlan] = useState("");
  const [category, setCategory] = useState<(typeof WALLET_CATEGORIES)[number]>("Other");
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" }));
  const [currency, setCurrency] = useState("SGD"); const [rate, setRate] = useState<WalletRate | null>(null);
  const [mode, setMode] = useState<Mode>("equal"); const [selection, setSelection] = useState<Record<string, boolean>>({}); const [values, setValues] = useState<Record<string, string>>({});
  const [items, setItems] = useState<Item[]>([]); const [service, setService] = useState("10"); const [gst, setGst] = useState("9");
  const [receipt, setReceipt] = useState<ReceiptResult | null>(null); const [receiptId, setReceiptId] = useState(params.receipt ?? ""); const [raw, setRaw] = useState(false);
  const [receiptImage, setReceiptImage] = useState<string | null>(null);
  const [reason, setReason] = useState(""); const [supersedes, setSupersedes] = useState(params.revise ?? "");
  const [recurring, setRecurring] = useState(false); const [cadence, setCadence] = useState<"weekly" | "monthly">("monthly"); const [nextDate, setNextDate] = useState("");
  const [templateName, setTemplateName] = useState(""); const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [key, setKey] = useState(() => Crypto.randomUUID());
  const hydrated = useRef(false); const scanned = useRef(false);
  const accountGeneration = useRef(0);
  useEffect(() => onSessionChange(() => {
    accountGeneration.current++; hydrated.current = false; scanned.current = false; setGroup(""); setDescription(""); setAmount(""); setPaidBy(""); setPlan(""); setSelection({}); setValues({}); setItems([]); setReceiptId(""); setReceipt(null); setReceiptImage(null); setReason(""); setSupersedes(""); setRate(null); setKey(Crypto.randomUUID());
  }), []);
  const me = useApi(() => walletCached("me", () => api.me()), []); const groups = useApi(() => walletCached("groups", () => api.listGroups()), []);
  const members = useApi(() => group ? walletCached(`members.${group}`, () => api.listMembers(group)).then((people) => ({ group_id: group, people })) : Promise.resolve({ group_id: "", people: [] }), [group]);
  const plans = useApi(() => group ? walletCached(`plans.${group}`, () => api.listRequests(group)) : Promise.resolve([]), [group]);
  useEffect(() => { setRate(null); }, [currency, date]);
  useEffect(() => { setReceiptImage(null); }, [receiptId]);
  useEffect(() => {
    if (hydrated.current || !me.data || !(params.template || params.draft || params.offline || params.revise)) return;
    let alive = true;
    void (async () => {
      let body: WalletExpenseInput | undefined;
      if (params.offline) body = (await readWalletDrafts(me.data!.id)).find((draft) => draft.id === params.offline)?.expense;
      else if (params.revise) body = await api.walletPlus.expenseDraft(params.revise);
      else {
        const overview = await api.walletPlus.overview();
        if (params.draft) body = overview.drafts.find((draft) => draft.id === params.draft)?.expense;
        else { const template = overview.templates.find((entry) => entry.id === params.template); if (template) body = { group_id: template.group_id, split: template.split, category: template.category as typeof category, description: "", total_cents: 0, spent_at: new Date().toISOString(), idempotency_key: Crypto.randomUUID() }; }
      }
      if (!body) throw new Error("This draft or template is no longer available");
      if (!alive) return; hydrated.current = true;
      setGroup(body.group_id); setDescription(body.description); setAmount(body.total_cents ? decimal(body.total_cents) : ""); setPaidBy(body.paid_by ?? me.data!.id); setPlan(body.request_id ?? ""); setCategory(body.category ?? "Other");
      setDate(new Date(body.spent_at).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })); setMode(body.split.mode); setSupersedes(body.supersedes ?? ""); setReason(body.correction_reason ?? ""); setKey(body.idempotency_key); setReceiptId(body.receipt_id ?? "");
      const selected: Record<string, boolean> = {}; const nextValues: Record<string, string> = {};
      if (body.split.mode === "equal" || body.split.mode === "adjustment") { body.split.participants.forEach((id) => { selected[id] = true; }); if (body.split.mode === "adjustment") body.split.adjustments.forEach((part) => { nextValues[part.user_id] = part.delta_cents < 0 ? `-${decimal(-part.delta_cents)}` : decimal(part.delta_cents); }); }
      else if (body.split.mode === "exact") body.split.amounts.forEach((part) => { selected[part.user_id] = true; nextValues[part.user_id] = decimal(part.amount_cents); });
      else if (body.split.mode === "percent") body.split.parts.forEach((part) => { selected[part.user_id] = true; nextValues[part.user_id] = decimal(part.basis_points); });
      else if (body.split.mode === "shares") body.split.weights.forEach((part) => { selected[part.user_id] = true; nextValues[part.user_id] = String(part.weight); });
      else { body.split.items.forEach((item) => item.participants.forEach((id) => { selected[id] = true; })); setItems(body.split.items.map((item) => ({ id: Crypto.randomUUID(), label: item.label, amount: decimal(item.amount_cents), participants: [...item.participants] }))); setService("0"); setGst("0"); }
      setSelection(selected); setValues(nextValues);
      if (body.itemisation) { setMode("itemised"); setItems(body.itemisation.items.map((item) => ({ id: Crypto.randomUUID(), label: item.label, amount: decimal(item.amount_cents), participants: [...item.participants] }))); setService(decimal(body.itemisation.service_basis_points)); setGst(decimal(body.itemisation.gst_basis_points)); }
      if (body.foreign) {
        const digits = ["JPY", "KRW", "VND"].includes(body.foreign.currency) ? 0 : ["KWD", "BHD"].includes(body.foreign.currency) ? 3 : 2;
        const scale = 10 ** digits; setCurrency(body.foreign.currency);
        setAmount(`${Math.floor(body.foreign.amount_minor / scale)}${digits ? `.${String(body.foreign.amount_minor % scale).padStart(digits, "0")}` : ""}`);
      }
    })().catch((e) => { if (alive) setError(e instanceof Error ? e.message : "Could not open draft"); });
    return () => { alive = false; };
  }, [me.data, params.template, params.draft, params.offline, params.revise]);
  const people = members.data?.group_id === group ? members.data.people : [];
  // An untouched split defaults to current members; opening a draft preserves its explicit selection.
  const selected = people.filter((person) => Object.keys(selection).length ? selection[person.user_id] : true).map((person) => person.user_id);
  const selectedForReceipt = useRef<string[]>([]); selectedForReceipt.current = selected;
  useEffect(() => {
    if (!receiptId) return; let alive = true; let timer: ReturnType<typeof setInterval> | undefined;
    async function load() {
      const generation = accountGeneration.current;
      try {
        const value = await api.walletPlus.receipt(receiptId); if (!alive || generation !== accountGeneration.current) return; setReceipt(value);
        if ((value.status === "ready" || value.status === "failed") && timer) clearInterval(timer);
        if (value.status === "ready" && !scanned.current && value.lines.length) {
          scanned.current = true; setMode("itemised"); setItems(value.lines.map((line) => ({ id: Crypto.randomUUID(), label: line.label, amount: decimal(line.amount_cents), participants: [...selectedForReceipt.current] })));
          // The receipt may already include charges. User explicitly chooses taxes.
          setService("0"); setGst("0");
        }
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : "Receipt unavailable"); }
    }
    void load(); timer = setInterval(() => { void load(); }, 3500);
    return () => { alive = false; clearInterval(timer); };
  }, [receiptId, group]);
  function build(): WalletExpenseInput {
    let total = mode === "itemised" ? 0 : decimalMinor(amount, currency === "JPY" || currency === "KRW" || currency === "VND" ? 0 : currency === "KWD" || currency === "BHD" ? 3 : 2);
    let split: SplitInput;
    const value = (id: string) => mode === "shares" ? (/^\d+$/.test(values[id] || "1") ? Number(values[id] || "1") : NaN) : parseDecimalCents(values[id] || "0", mode === "adjustment") ?? NaN;
    if (mode === "itemised") {
      if (currency !== "SGD") throw new Error("Itemised receipts use SGD. Convert foreign bills with an equal, exact or proportional split.");
      const result = receiptSplit(items.map((item) => ({ label: item.label, amount_cents: decimalMinor(item.amount), participants: item.participants })), parseDecimalCents(service) ?? NaN, parseDecimalCents(gst) ?? NaN);
      total = result.total_cents; split = result.split;
    } else {
      if (currency !== "SGD") { if (!rate) throw new Error("Fetch the published dated rate first"); total = convertToSgd(total, rate); }
      if (mode === "exact") split = { mode, amounts: selected.map((id) => ({ user_id: id, amount_cents: value(id) })) };
      else if (mode === "percent") split = { mode, parts: selected.map((id) => ({ user_id: id, basis_points: value(id) })) };
      else if (mode === "shares") split = { mode, weights: selected.map((id) => ({ user_id: id, weight: value(id) })) };
      else if (mode === "adjustment") split = { mode, participants: selected, adjustments: selected.map((id) => ({ user_id: id, delta_cents: value(id) })) };
      else split = { mode: "equal", participants: selected };
    }
    const allocation = splitExpense({ total_cents: total, input: split }); if (!allocation.ok) throw new Error(allocation.detail);
    return { group_id: group, description, total_cents: total, spent_at: `${date}T12:00:00+08:00`, split, category, request_id: plan || null, paid_by: paidBy || me.data?.id,
      receipt_id: receiptId || null, supersedes: supersedes || null, correction_reason: reason || null, idempotency_key: key,
      foreign: currency !== "SGD" && rate ? { currency, amount_minor: decimalMinor(amount, rate.minor_digits), rate_id: rate.id } : null,
      itemisation: mode === "itemised" ? { items: items.map((item) => ({ label: item.label, amount_cents: decimalMinor(item.amount), participants: item.participants })), service_basis_points: parseDecimalCents(service) ?? NaN, gst_basis_points: parseDecimalCents(gst) ?? NaN } : null };
  }
  let preview: ReturnType<typeof splitExpense> | null = null; let totalPreview = 0; let previewError = "";
  try { const body = build(); totalPreview = body.total_cents; preview = splitExpense({ total_cents: body.total_cents, input: body.split }); } catch (e) { previewError = e instanceof Error ? e.message : "Check expense details"; }
  async function run(work: () => Promise<unknown>) { setBusy(true); setError(null); try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Try again"); } finally { setBusy(false); } }
  async function save() {
    const body = WalletExpenseSchema.parse(build());
    const result = await api.walletPlus.saveExpense(body);
    // The ledger commit is the outcome. Optional conveniences cannot undo it.
    let note = "";
    try {
      if (saveAsTemplate) await api.walletPlus.saveTemplate({ group_id: group, label: templateName || description, split: body.split, category });
      if (recurring) await api.walletPlus.saveRecurring({ label: description, cadence, next_at: `${nextDate}T12:00:00+08:00`, expense: { ...body, supersedes: null, correction_reason: null, receipt_id: null, foreign: null, idempotency_key: Crypto.randomUUID() } });
    } catch (e) { note = e instanceof Error ? e.message : "Optional reminder or template could not be saved"; }
    if (params.offline && me.data) await removeWalletDraft(me.data.id, params.offline);
    if (params.draft) await api.walletPlus.deleteDraft(params.draft).catch(() => undefined);
    if (note) notify("Expense saved", `The expense is in your ledger. ${note}`);
    router.replace(`/wallet/history?id=${result.id}` as never);
  }
  async function pickReceipt() {
    const generation = accountGeneration.current;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) throw new Error("Allow photo access to choose a receipt");
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], base64: true, quality: 0.7 });
    const image = picked.assets?.[0]; if (picked.canceled || !image) return;
    if (!image.base64) throw new Error("This photo could not be read; choose another image");
    const mime = image.mimeType === "image/png" ? "image/png" : "image/jpeg";
    const result = await api.walletPlus.uploadReceipt({ base64: image.base64, mime_type: mime, group_id: group || undefined });
    if (generation !== accountGeneration.current) return;
    scanned.current = false; setReceiptId(result.id); setReceipt(result);
  }
  const changeGroup = (id: string) => { setGroup(id); setPlan(""); setSelection({}); setValues({}); setPaidBy(""); setItems([]); scanned.current = false; if (receipt?.group_id && receipt.group_id !== id) { setReceiptId(""); setReceipt(null); setReceiptImage(null); } };
  const updateItem = (id: string, patch: Partial<Item>) => setItems(items.map((item) => item.id === id ? { ...item, ...patch } : item));
  return <Screen><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    <View style={styles.header}><Touchable accessibilityLabel="Back" style={styles.icon} onPress={() => router.back()}><Ionicons name="arrow-back" size={24} color={t.text} /></Touchable><Text style={styles.title}>{supersedes ? "Correct expense" : "Add an expense"}</Text><Pill label="Review first" tone="info" /></View>
    {error && <ErrorNotice message={error} />}
    <Text style={styles.muted}>The preview shows the exact SGD shares that will be saved. No payment is sent.</Text>
    <SectionLabel>Group</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{groups.data?.map((entry) => <Touchable key={entry.id} selected={group === entry.id} style={[styles.chip, group === entry.id && styles.active]} onPress={() => changeGroup(entry.id)} disabled={!!supersedes}><Text style={styles.body}>{entry.name}</Text></Touchable>)}</ScrollView>
    {groups.error ? <ErrorNotice message={groups.error} onRetry={groups.reload} /> : null}
    <TextInput value={description} onChangeText={setDescription} style={styles.input} placeholder="What was it for?" placeholderTextColor={t.muted} accessibilityLabel="Expense description" maxLength={140} />
    <Card style={styles.gap}><Text style={styles.label}>AMOUNT · {currency}</Text><TextInput value={amount} onChangeText={setAmount} style={styles.amount} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={t.dim} accessibilityLabel={`Total amount in ${currency}`} /><TextInput value={date} onChangeText={setDate} style={styles.input} placeholder="YYYY-MM-DD" placeholderTextColor={t.muted} accessibilityLabel="Expense date in Singapore YYYY-MM-DD" /><ScrollView horizontal contentContainerStyle={styles.chips}>{["SGD", "USD", "MYR", "AUD", "EUR", "GBP", "JPY", "THB", "IDR", "INR", "HKD", "CNY", "KRW", "VND", "PHP", "KWD", "BHD"].map((unit) => <Touchable key={unit} style={[styles.chip, currency === unit && styles.active]} onPress={() => setCurrency(unit)}><Text style={styles.body}>{unit}</Text></Touchable>)}</ScrollView>{currency !== "SGD" ? <><Button label="Get dated published rate" variant="secondary" disabled={busy} onPress={() => { void run(async () => setRate(await walletCached(`rate.${currency}.${date}`, () => api.walletPlus.rate(currency, date)))); }} />{rate ? <Text style={styles.muted}>{rate.source} · Published {rate.rate_date}. The SGD amount is locked when saved. Your bank may use a different rate.</Text> : null}</> : null}</Card>
    <SectionLabel>Category</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{WALLET_CATEGORIES.map((value) => <Touchable key={value} onPress={() => setCategory(value)} style={[styles.chip, category === value && styles.active]}><Text style={styles.body}>{value}</Text></Touchable>)}</ScrollView>
    {group ? <><SectionLabel>Plan (optional)</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{[{ id: "", title: "No specific plan" }, ...(plans.data ?? [])].map((entry) => <Touchable key={entry.id} onPress={() => setPlan(entry.id)} style={[styles.chip, plan === entry.id && styles.active]}><Text style={styles.body}>{entry.title}</Text></Touchable>)}</ScrollView></> : null}
    <SectionLabel>Who paid?</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{people.map((person) => <Touchable key={person.user_id} onPress={() => setPaidBy(person.user_id)} style={[styles.personChip, (paidBy || me.data?.id) === person.user_id && styles.active]}><Avatar name={person.display_name} url={person.avatar_url} size={28} /><Text style={styles.body}>{person.display_name}</Text></Touchable>)}</ScrollView>
    <SectionLabel>Split the bill</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{modes.map((entry) => <Touchable key={entry.value} onPress={() => setMode(entry.value)} style={[styles.chip, mode === entry.value && styles.active]}><Text style={styles.body}>{entry.label}</Text></Touchable>)}</ScrollView>
    {mode === "itemised" ? <Card style={styles.gap}><Text style={styles.heading}>Receipt & shared items</Text><Text style={styles.muted}>Choose who shared each item. OCR prices are suggestions; check the receipt total.</Text><Button label={receiptId ? "Replace private receipt" : "Scan a private receipt"} variant="secondary" disabled={busy} onPress={() => { void run(pickReceipt); }} />{receipt && <><Pill label={receipt.status === "ready" ? "Scan ready · review every item" : receipt.status === "failed" ? "Scan failed · enter manually" : "Receipt scan in progress"} tone={receipt.status === "failed" ? "warn" : "info"} /><Button label={receiptImage ? "Hide private receipt photo" : "View private receipt photo"} variant="secondary" onPress={() => { if (receiptImage) setReceiptImage(null); else void run(async () => { const generation = accountGeneration.current; const image = await api.walletPlus.receiptImage(receiptId); if (generation === accountGeneration.current) setReceiptImage(`data:${image.mime_type};base64,${image.base64}`); }); }} />{receiptImage ? <Image source={{ uri: receiptImage }} style={{ width: "100%", height: 260, borderRadius: 16 }} resizeMode="contain" accessibilityLabel="Your private receipt image; verify each item and total" /> : null}<Button label={raw ? "Hide receipt text" : "Show extracted receipt text"} variant="ghost" onPress={() => setRaw(!raw)} />{raw && <Text style={styles.muted}>{receipt.text || receipt.error || "Waiting for the background scanner…"}</Text>}<Button label="Delete private receipt image" variant="ghost" onPress={() => confirmAction("Delete receipt?", "The expense will keep its amounts and history.", () => run(async () => { await api.walletPlus.deleteReceipt(receiptId); setReceiptId(""); setReceipt(null); }))} /></>}
      {items.map((item, index) => <View key={item.id} style={styles.item}><View style={styles.header}><Text style={styles.label}>ITEM {index + 1}</Text><Touchable style={styles.icon} accessibilityLabel={`Remove item ${index + 1}`} onPress={() => setItems(items.filter((row) => row.id !== item.id))}><Ionicons name="close" size={20} color={t.muted} /></Touchable></View><TextInput value={item.label} onChangeText={(label) => updateItem(item.id, { label })} style={styles.input} placeholder="Item name" placeholderTextColor={t.muted} accessibilityLabel={`Item ${index + 1} description`} /><TextInput value={item.amount} onChangeText={(value) => updateItem(item.id, { amount: value })} style={styles.input} placeholder="Item amount S$" placeholderTextColor={t.muted} keyboardType="decimal-pad" accessibilityLabel={`Item ${index + 1} amount`} /><ScrollView horizontal contentContainerStyle={styles.chips}>{people.map((person) => <Touchable key={person.user_id} style={[styles.chip, item.participants.includes(person.user_id) && styles.active]} selected={item.participants.includes(person.user_id)} accessibilityLabel={`${person.display_name} shared item ${index + 1}`} onPress={() => updateItem(item.id, { participants: item.participants.includes(person.user_id) ? item.participants.filter((id) => id !== person.user_id) : [...item.participants, person.user_id] })}><Text style={styles.body}>{person.display_name}</Text></Touchable>)}</ScrollView></View>)}
      <Button label="+ Add item" variant="secondary" onPress={() => setItems([...items, { id: Crypto.randomUUID(), label: "", amount: "", participants: [...selected] }])} /><View style={styles.row}><View style={{ flex: 1, gap: 6 }}><Text style={styles.muted}>Service charge %</Text><TextInput value={service} onChangeText={setService} style={styles.input} accessibilityLabel="Service charge percent" keyboardType="decimal-pad" /></View><View style={{ flex: 1, gap: 6 }}><Text style={styles.muted}>GST % (after service)</Text><TextInput value={gst} onChangeText={setGst} style={styles.input} accessibilityLabel="GST percent" keyboardType="decimal-pad" /></View></View></Card> : <Card style={styles.gap}>{people.map((person) => <View key={person.user_id} style={styles.member}><Touchable accessibilityLabel={`${selected.includes(person.user_id) ? "Exclude" : "Include"} ${person.display_name}`} onPress={() => { const next = Object.fromEntries(people.map((entry) => [entry.user_id, selected.includes(entry.user_id)])); setSelection({ ...next, [person.user_id]: !selected.includes(person.user_id) }); }} style={styles.check}><Ionicons name={selected.includes(person.user_id) ? "checkmark-circle" : "ellipse-outline"} color={selected.includes(person.user_id) ? t.violet : t.muted} size={25} /></Touchable><Text style={[styles.body, { flex: 1 }]}>{person.display_name}</Text>{mode !== "equal" && selected.includes(person.user_id) ? <TextInput value={values[person.user_id] ?? ""} onChangeText={(value) => setValues({ ...values, [person.user_id]: value })} placeholder={mode === "shares" ? "1" : "0.00"} placeholderTextColor={t.muted} style={[styles.input, { width: 95 }]} keyboardType={mode === "shares" ? "number-pad" : "numbers-and-punctuation"} accessibilityLabel={`${person.display_name} ${mode === "percent" ? "percent" : mode === "shares" ? "shares" : "SGD amount"}`} /> : null}</View>)}</Card>}
    {supersedes ? <><SectionLabel>Why this correction?</SectionLabel><TextInput value={reason} onChangeText={setReason} style={styles.input} placeholder="Explain what changed (required)" placeholderTextColor={t.muted} accessibilityLabel="Required correction reason" multiline /><Text style={styles.muted}>The original stays in history. Confirmed settlements stay confirmed and keep counting.</Text></> : null}
    <Card style={styles.gap}><View style={styles.between}><Text style={styles.body}>Save this split as a template</Text><Switch value={saveAsTemplate} onValueChange={setSaveAsTemplate} accessibilityLabel="Save split template" /></View>{saveAsTemplate && <TextInput style={styles.input} value={templateName} onChangeText={setTemplateName} placeholder="Template name" placeholderTextColor={t.muted} accessibilityLabel="Template name" />}<View style={styles.between}><Text style={styles.body}>Recurring review reminder</Text><Switch value={recurring} onValueChange={setRecurring} accessibilityLabel="Create recurring reminder" disabled={!!supersedes || currency !== "SGD"} /></View>{recurring && <><Text style={styles.muted}>Creates a draft to approve. Never posts automatic expenses.</Text><View style={styles.row}>{(["weekly", "monthly"] as const).map((value) => <Touchable key={value} onPress={() => setCadence(value)} style={[styles.chip, cadence === value && styles.active]}><Text style={styles.body}>{value}</Text></Touchable>)}</View><TextInput style={styles.input} value={nextDate} onChangeText={setNextDate} placeholder="First reminder YYYY-MM-DD" placeholderTextColor={t.muted} accessibilityLabel="First recurring reminder date" /></>}</Card>
    <Card tone="brand" style={styles.gap}><View style={styles.between}><Text style={styles.heading}>Review your split</Text><Text style={styles.heading}>{money(totalPreview)}</Text></View>{preview?.ok ? preview.shares.map((share) => <View key={share.user_id} style={styles.between}><Text style={styles.body}>{people.find((person) => person.user_id === share.user_id)?.display_name ?? "Member"}</Text><Text style={styles.body}>{money(share.amount_cents)}</Text></View>) : <Text style={styles.muted}>{previewError || "Enter the amount and choose participants"}</Text>}</Card>
    <Button label={busy ? "Saving…" : supersedes ? "Confirm correction" : "Confirm and save expense"} disabled={busy || !preview?.ok || !group || !description.trim() || (!!supersedes && reason.trim().length < 3)} onPress={() => { void run(save); }} />
    <Button label="Save device draft for later" variant="secondary" disabled={busy || !me.data || !preview?.ok} onPress={() => { void run(async () => { if (!me.data) return; const body = WalletExpenseSchema.parse(build()); await saveWalletDraft(me.data.id, { id: params.offline || key, label: description, expense: body, updated_at: new Date().toISOString() }); notify("Draft saved on this device", "Open Wallet → Insights & tools to review it. Nothing has been added to the group ledger."); }); }} />
  </ScrollView></Screen>;
}
const useStyles = makeStyles((t) => ({ content: { padding: space.lg, paddingBottom: 48, gap: 16 }, header: { flexDirection: "row", alignItems: "center", gap: 10 }, title: { ...type.title, color: t.text, flex: 1 }, icon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: t.surfaceAlt }, body: { ...type.bodyMed, color: t.text }, muted: { ...type.small, color: t.muted, lineHeight: 21 }, heading: { ...type.heading, color: t.text }, label: { ...type.label, color: t.muted }, amount: { fontSize: 42, fontWeight: "700", color: t.text, minHeight: 64 }, input: { ...type.body, color: t.text, backgroundColor: t.surfaceAlt, minHeight: 50, borderRadius: 14, padding: 14 }, chips: { gap: 8 }, chip: { borderRadius: 24, backgroundColor: t.surfaceAlt, minHeight: 46, paddingHorizontal: 15, justifyContent: "center" }, active: { backgroundColor: t.violetSoft, borderWidth: 1, borderColor: t.violet }, personChip: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: 24, backgroundColor: t.surfaceAlt }, gap: { gap: 12 }, row: { flexDirection: "row", gap: 10, alignItems: "center" }, between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }, member: { flexDirection: "row", alignItems: "center", gap: 8 }, check: { minHeight: 48, width: 44, alignItems: "center", justifyContent: "center" }, item: { gap: 10, borderTopWidth: 1, borderColor: t.border, paddingTop: 12 }, }));
