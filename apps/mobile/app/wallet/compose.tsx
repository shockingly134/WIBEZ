import { useEffect, useRef, useState } from "react";
import { Platform, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import * as Crypto from "expo-crypto";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { Ionicons } from "@expo/vector-icons";
import { WALLET_CATEGORIES, convertToSgd, decimalMinor, parseDecimalCents, receiptSplit, reconciledReceiptSplit, splitExpense, WalletExpenseSchema, type ReceiptResult, type SplitInput, type WalletExpenseInput, type WalletRate } from "@wibez/core";
import { ReceiptViewer } from "@/components/ReceiptViewer";
import { api, onSessionChange } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction, notify } from "@/lib/dialog";
import { money } from "@/lib/format";
import { readWalletDrafts, removeWalletDraft, saveWalletDraft } from "@/lib/wallet-drafts";
import { walletCached } from "@/lib/wallet-cache";
import { Avatar, Button, Card, ErrorNotice, Pill, Screen, SectionLabel, Touchable } from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

type Mode = SplitInput["mode"];
type Item = { id: string; label: string; amount: string; participants: string[]; uncertain?: boolean; quantity?: string | null };
type Adjustment = { id: string; label: string; amount: string; discount: boolean };
const modes: { value: Mode; label: string }[] = [{ value: "equal", label: "Equally" }, { value: "exact", label: "Custom amounts" }, { value: "percent", label: "Percent" }, { value: "shares", label: "Shares" }, { value: "adjustment", label: "Adjust" }, { value: "itemised", label: "By item" }];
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
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [more, setMore] = useState(false); const [moreSplit, setMoreSplit] = useState(false); const [extras, setExtras] = useState(false);
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]); const [reviewedBill, setReviewedBill] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const [items, setItems] = useState<Item[]>([]); const [service, setService] = useState("0"); const [gst, setGst] = useState("0");
  const [receipt, setReceipt] = useState<ReceiptResult | null>(null); const [receiptId, setReceiptId] = useState(params.receipt ?? ""); const [raw, setRaw] = useState(false);

  const [reason, setReason] = useState(""); const [supersedes, setSupersedes] = useState(params.revise ?? "");
  const [recurring, setRecurring] = useState(false); const [cadence, setCadence] = useState<"weekly" | "monthly">("monthly"); const [nextDate, setNextDate] = useState("");
  const [templateName, setTemplateName] = useState(""); const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [key, setKey] = useState(() => Crypto.randomUUID());
  const hydrated = useRef(false); const scanned = useRef(false);
  const accountGeneration = useRef(0);
  useEffect(() => onSessionChange(() => {
    accountGeneration.current++; hydrated.current = false; scanned.current = false; setGroup(""); setDescription(""); setAmount(""); setPaidBy(""); setPlan(""); setSelection({}); setValues({}); setItems([]); setReceiptId(""); setReceipt(null);  setReason(""); setSupersedes(""); setRate(null); setStep(0); setAdjustments([]); setReviewedBill(false); setKey(Crypto.randomUUID());
  }), []);
  const me = useApi(() => walletCached("me", () => api.me()), []); const groups = useApi(() => walletCached("groups", () => api.listGroups()), []);
  const members = useApi(() => group ? walletCached(`members.${group}`, () => api.listMembers(group)).then((people) => ({ group_id: group, people })) : Promise.resolve({ group_id: "", people: [] }), [group]);
  const plans = useApi(() => group ? walletCached(`plans.${group}`, () => api.listRequests(group)) : Promise.resolve([]), [group]);
  const groupExpenses = useApi(() => group ? api.money.expenses(group) : Promise.resolve([]), [group]);
  useEffect(() => { setRate(null); }, [currency, date]);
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
      if (!alive) return; hydrated.current = true; scanned.current = true;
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
      if (body.receipt_itemisation) {
        setMode("itemised"); setReviewedBill(true);
        setItems(body.receipt_itemisation.items.map(item => ({ id: Crypto.randomUUID(), label: item.label, amount: decimal(item.amount_cents), participants: [...item.participants] })));
        setAdjustments(body.receipt_itemisation.adjustments.map(a => ({ id: Crypto.randomUUID(), label: a.label, amount: decimal(Math.abs(a.amount_cents)), discount: a.amount_cents < 0 })));
      }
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
  useEffect(() => {
    if (!receiptId) return; let alive = true; let timer: ReturnType<typeof setInterval> | undefined;
    async function load() {
      const generation = accountGeneration.current;
      try {
        const value = await api.walletPlus.receipt(receiptId); if (!alive || generation !== accountGeneration.current) return; setReceipt(value);
        if ((value.status === "ready" || value.status === "failed") && timer) clearInterval(timer);

      } catch (e) { if (alive) setError(e instanceof Error ? e.message : "Receipt unavailable"); }
    }
    void load(); timer = setInterval(() => { void load(); }, 3500);
    return () => { alive = false; clearInterval(timer); };
  }, [receiptId, group]);
  function applyScan(value: ReceiptResult) {
          scanned.current = true;
          const extracted = value.structured;
          setReviewedBill(true); setService("0"); setGst("0");
          if (extracted) {
            if (extracted.merchant) setDescription(current => current || extracted.merchant!.value);
            if (extracted.date) setDate(extracted.date.value);
            if (extracted.currency) setCurrency(extracted.currency.value);
            if (extracted.total) setAmount(decimal(extracted.total.value));
            setItems(extracted.items.map(line => ({ id: Crypto.randomUUID(), label: line.label, amount: line.amount_cents == null ? "" : decimal(line.amount_cents), participants: [], uncertain: line.evidence.uncertain, quantity: line.quantity })));
            setAdjustments(extracted.adjustments.map(a => ({ id: Crypto.randomUUID(), label: a.label, amount: a.amount_cents == null ? "" : decimal(a.amount_cents), discount: a.kind === "discount" })));
            if (extracted.items.length) setMode("itemised");
          } else if (value.lines.length) {
            setMode("itemised"); setItems(value.lines.map(line => ({ id: Crypto.randomUUID(), label: line.label, amount: decimal(line.amount_cents), participants: [], uncertain: true })));
          }
  }
  function receiptInput() {
    return { items: items.map(item => ({ label: item.label, amount_cents: decimalMinor(item.amount), participants: item.participants })),
      adjustments: adjustments.map(a => ({ label: a.label, amount_cents: decimalMinor(a.amount) * (a.discount ? -1 : 1) })), total_cents: decimalMinor(amount) };
  }
  function build(): WalletExpenseInput {
    let total = mode === "itemised" ? 0 : decimalMinor(amount, currency === "JPY" || currency === "KRW" || currency === "VND" ? 0 : currency === "KWD" || currency === "BHD" ? 3 : 2);
    let split: SplitInput;
    const value = (id: string) => mode === "shares" ? (/^\d+$/.test(values[id] || "1") ? Number(values[id] || "1") : NaN) : parseDecimalCents(values[id] || "0", mode === "adjustment") ?? NaN;
    if (mode === "itemised") {
      if (currency !== "SGD") throw new Error("Itemised receipts use SGD. Convert foreign bills with an equal, exact or proportional split.");
      if (items.some(item => item.participants.some(id => !people.some(person => person.user_id === id)))) throw new Error("A participant is no longer in this group. Review the item assignments.");
      const result = reviewedBill ? reconciledReceiptSplit(receiptInput()) : receiptSplit(items.map((item) => ({ label: item.label, amount_cents: decimalMinor(item.amount), participants: item.participants })), parseDecimalCents(service) ?? NaN, parseDecimalCents(gst) ?? NaN);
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
      receipt_itemisation: mode === "itemised" && reviewedBill ? receiptInput() : null,
      itemisation: mode === "itemised" && !reviewedBill ? { items: items.map((item) => ({ label: item.label, amount_cents: decimalMinor(item.amount), participants: item.participants })), service_basis_points: parseDecimalCents(service) ?? NaN, gst_basis_points: parseDecimalCents(gst) ?? NaN } : null };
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
    if (params.offline && me.data) await removeWalletDraft(me.data.id, params.offline).catch(() => { note = "The saved device draft could not be removed. Your expense was saved successfully."; });
    if (params.draft) await api.walletPlus.deleteDraft(params.draft).catch(() => undefined);
    if (note) notify("Expense saved", `The expense is in your ledger. ${note}`);
    router.replace(`/expenses/${result.id}` as never);
  }
  async function pickReceipt(source: "camera" | "photos" | "file") {
    const generation = accountGeneration.current;
    let base64: string; let mime: "image/jpeg" | "image/png" | "application/pdf";
    if (source === "file") {
      const picked = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/jpeg", "image/png"], copyToCacheDirectory: true });
      if (picked.canceled) return;
      const file = picked.assets[0]!;
      if ((file.size ?? 0) > 5_000_000) throw new Error("Choose a receipt smaller than 5 MB");
      mime = file.mimeType === "application/pdf" ? "application/pdf" : file.mimeType === "image/png" ? "image/png" : "image/jpeg";
      if (Platform.OS === "web") {
        const blob = await (await fetch(file.uri)).blob();
        base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]!); reader.onerror = () => reject(new Error("Could not read receipt")); reader.readAsDataURL(blob); });
      } else base64 = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
    } else {
      const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) throw new Error(source === "camera" ? "Allow camera access to scan a bill" : "Allow photo access to choose a receipt");
      const picked = source === "camera" ? await ImagePicker.launchCameraAsync({ base64: true, quality: 0.8 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], base64: true, quality: 0.8 });
      const image = picked.assets?.[0]; if (picked.canceled || !image) return;
      if (!image.base64) throw new Error("This photo could not be read; choose another image");
      base64 = image.base64; mime = image.mimeType === "image/png" ? "image/png" : "image/jpeg";
    }
    const result = await api.walletPlus.uploadReceipt({ base64, mime_type: mime, group_id: group || undefined, cloud_processing_consent: true });
    if (generation !== accountGeneration.current) return;
    scanned.current = false; setReceiptId(result.id); setReceipt(result); setReviewedBill(true); setItems([]); setAdjustments([]);
  }
  const scan = (source: "camera" | "photos" | "file") => confirmAction("Scan your receipt?", "Your receipt will be sent to Google Document AI to suggest items and amounts. Only you can view the original. Review and correct the results before saving; no payment is sent.", () => run(() => pickReceipt(source)), "Scan receipt");
  const changeGroup = (id: string) => { setGroup(id); setPlan(""); setSelection({}); setValues({}); setPaidBy(""); setItems([]); setAdjustments([]); scanned.current = false; if (receipt?.group_id && receipt.group_id !== id) { setReceiptId(""); setReceipt(null);  } };
  const updateItem = (id: string, patch: Partial<Item>) => setItems(items.map((item) => item.id === id ? { ...item, ...patch } : item));
  const next = (value: 0 | 1 | 2) => { setError(null); setStep(value); scroll.current?.scrollTo({ y: 0, animated: false }); };
  const linkedExpense = plan ? groupExpenses.data?.find(e => e.request_id === plan && !e.voided_at && e.id !== supersedes) : null;
  const payerName = people.find(p => p.user_id === (paidBy || me.data?.id))?.display_name ?? "You";
  const ready = !!preview?.ok && !!group && !!description.trim() && (!supersedes || reason.trim().length >= 3) && !linkedExpense;
  const receiptView = receipt ? <View style={styles.gap}>
    <Pill label={receipt.status === "ready" ? "Ready to review" : receipt.status === "failed" ? "Scan unavailable · enter manually" : "Reading your receipt…"} tone={receipt.status === "failed" ? "warn" : "info"} />
    {receipt.status === "ready" && !scanned.current && <Button label="Use scanned values" variant="secondary" onPress={() => applyScan(receipt)} />}
    <ReceiptViewer receiptId={receiptId} onDeleted={() => { setReceiptId(""); setReceipt(null); }} />
    {receipt.structured?.warnings.map((warning, i) => <Text key={i} style={styles.muted}>{warning}</Text>)}
    {receipt.error ? <Text style={styles.muted}>{receipt.error}</Text> : null}
    <Button label={raw ? "Hide extracted text" : "Show extracted text"} variant="ghost" onPress={() => setRaw(!raw)} />
    {raw && <Text selectable style={styles.muted}>{receipt.text || "No text available. You can still enter this expense manually."}</Text>}
  </View> : null;
  return <Screen><ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    <View style={styles.header}><Touchable accessibilityLabel={step ? "Previous step" : "Back"} style={styles.icon} onPress={() => step ? next((step - 1) as 0 | 1) : router.back()}><Ionicons name="arrow-back" size={24} color={t.text} /></Touchable><Text style={styles.title}>{supersedes ? "Correct expense" : "Add expense"}</Text></View>
    <View style={styles.steps}>{["Details", "Split", "Review"].map((name, index) => <Text key={name} accessibilityLabel={`Step ${index + 1}: ${name}${index === step ? ", current" : ""}`} style={[styles.step, index === step && { color: t.violet, borderBottomColor: t.violet }]}>{index + 1}. {name}</Text>)}</View>
    {error && <ErrorNotice message={error} />}
    {step === 0 && <>
      <Text style={styles.muted}>Enter what was paid, or start with a bill. Saving an expense never sends money.</Text>
      <View style={styles.wrap}><Button label="Scan bill" variant="secondary" disabled={busy} onPress={() => scan("camera")} /><Button label="Photos" variant="secondary" disabled={busy} onPress={() => scan("photos")} /><Button label="Upload receipt" variant="secondary" disabled={busy} onPress={() => scan("file")} /></View>
      <Text style={styles.muted}>Photo, screenshot or PDF · up to 5 MB · private to you</Text>
      {receiptView}
      <SectionLabel>Group</SectionLabel>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{groups.data?.map(entry => <Touchable key={entry.id} selected={group === entry.id} style={[styles.chip, group === entry.id && styles.active]} onPress={() => changeGroup(entry.id)} disabled={!!supersedes}><Text style={styles.body}>{entry.name}</Text></Touchable>)}</ScrollView>
      {groups.error ? <ErrorNotice message={groups.error} onRetry={groups.reload} /> : null}
      {groups.data?.length === 0 && <Text style={styles.muted}>Join or create a group before sharing an expense.</Text>}
      <SectionLabel>Total paid · {currency}</SectionLabel>
      <TextInput value={amount} onChangeText={setAmount} style={styles.amount} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={t.dim} accessibilityLabel={`Total amount in ${currency}`} />
      <TextInput value={description} onChangeText={setDescription} style={styles.input} placeholder="What was it for?" placeholderTextColor={t.muted} accessibilityLabel="Expense description" maxLength={140} />
      <SectionLabel>Who paid?</SectionLabel>
      {members.error ? <ErrorNotice message={members.error} onRetry={members.reload} /> : null}
      <View style={styles.wrap}>{people.map(person => <Touchable key={person.user_id} selected={(paidBy || me.data?.id) === person.user_id} onPress={() => setPaidBy(person.user_id)} style={[styles.personChip, (paidBy || me.data?.id) === person.user_id && styles.active]}><Avatar name={person.display_name} url={person.avatar_url} size={28} /><Text style={styles.body}>{person.user_id === me.data?.id ? "You" : person.display_name}</Text></Touchable>)}</View>
      <Button label={more ? "Hide extra details" : "More details · date, category, currency"} variant="ghost" onPress={() => setMore(!more)} />
      {more && <View style={styles.gap}>
        <SectionLabel>Date</SectionLabel><TextInput value={date} onChangeText={setDate} style={styles.input} placeholder="YYYY-MM-DD" placeholderTextColor={t.muted} accessibilityLabel="Expense date in Singapore YYYY-MM-DD" />
        <SectionLabel>Category</SectionLabel><View style={styles.wrap}>{WALLET_CATEGORIES.map(value => <Touchable key={value} onPress={() => setCategory(value)} selected={category === value} style={[styles.chip, category === value && styles.active]}><Text style={styles.body}>{value}</Text></Touchable>)}</View>
        <SectionLabel>Currency</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{["SGD", "USD", "MYR", "AUD", "EUR", "GBP", "JPY", "THB", "IDR", "INR", "HKD", "CNY", "KRW", "VND", "PHP", "KWD", "BHD"].map(unit => <Touchable key={unit} selected={currency === unit} style={[styles.chip, currency === unit && styles.active]} onPress={() => setCurrency(unit)}><Text style={styles.body}>{unit}</Text></Touchable>)}</ScrollView>
        {group && <><SectionLabel>Link to a plan (optional)</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{[{ id: "", title: "No specific plan" }, ...(plans.data ?? [])].map(entry => <Touchable key={entry.id} onPress={() => setPlan(entry.id)} selected={plan === entry.id} style={[styles.chip, plan === entry.id && styles.active]}><Text style={styles.body}>{entry.title}</Text></Touchable>)}</ScrollView></>}
      </View>}
      {currency !== "SGD" && <><Text style={styles.muted}>Foreign bills use the reviewed total and a dated conversion. Item-by-item splitting currently supports SGD only.</Text><Button label="Get dated published rate" variant="secondary" disabled={busy} onPress={() => void run(async () => setRate(await api.walletPlus.rate(currency, date)))} />{rate && <Text style={styles.muted}>{rate.source} · {rate.rate_date}. Your bank may use a different rate.</Text>}</>}
      {linkedExpense && <Card tone="amber" style={styles.gap}><Text style={styles.body}>This plan already has an expense: {linkedExpense.description}. Review it before adding another bill.</Text><Button label="Open existing expense" onPress={() => router.push(`/expenses/${linkedExpense.id}`)} /><Button label="This is a separate purchase" variant="ghost" onPress={() => setPlan("")} /></Card>}
      <Button label="Choose split" disabled={busy || !group || !description.trim() || !amount.trim() || !people.length || !!linkedExpense} onPress={() => { try { decimalMinor(amount, rate?.minor_digits ?? 2); next(1); } catch (e) { setError(e instanceof Error ? e.message : "Check the amount"); } }} />
    </>}
    {step === 1 && <>
      <Text style={styles.heading}>{description} · {currency} {amount}</Text>
      <View style={styles.wrap}>{["equal", "itemised", "exact"].map(value => { const entry = modes.find(m => m.value === value)!; return <Touchable key={value} selected={mode === value} style={[styles.chip, mode === value && styles.active]} onPress={() => { setMode(entry.value); if (entry.value === "itemised") setReviewedBill(true); }}><Text style={styles.body}>{entry.label}</Text></Touchable>; })}</View>
      <Button label={moreSplit ? "Fewer split options" : "More split options"} variant="ghost" onPress={() => setMoreSplit(!moreSplit)} />
      {moreSplit && <View style={styles.wrap}>{modes.filter(m => ["percent", "shares", "adjustment"].includes(m.value)).map(entry => <Touchable key={entry.value} selected={mode === entry.value} style={[styles.chip, mode === entry.value && styles.active]} onPress={() => setMode(entry.value)}><Text style={styles.body}>{entry.label}</Text></Touchable>)}</View>}
      {mode === "itemised" ? <>
        <Text style={styles.muted}>Tap who shared each item. Item amounts are line totals, including quantity. Charges and discounts below apply across the bill.</Text>
        {receiptView}
        <Button label="Split total equally instead" variant="secondary" onPress={() => setMode("equal")} />
        {items.map((item, index) => <View key={item.id} style={styles.item}>
          <View style={styles.between}><Text style={styles.body}>Item {index + 1}{item.quantity ? ` · quantity ${item.quantity}` : ""}</Text><Touchable style={styles.icon} accessibilityLabel={`Remove item ${index + 1}`} onPress={() => setItems(items.filter(row => row.id !== item.id))}><Ionicons name="close" size={20} color={t.muted} /></Touchable></View>
          {item.uncertain && <Text style={styles.warning}>Check this item against your receipt.</Text>}
          <TextInput value={item.label} onChangeText={label => updateItem(item.id, { label })} style={styles.input} placeholder="Item name" placeholderTextColor={t.muted} accessibilityLabel={`Item ${index + 1} description`} />
          <TextInput value={item.amount} onChangeText={value => updateItem(item.id, { amount: value })} style={styles.input} placeholder="Line total S$" placeholderTextColor={t.muted} keyboardType="decimal-pad" accessibilityLabel={`Item ${index + 1} line total`} />
          <View style={styles.wrap}><Touchable style={styles.chip} onPress={() => updateItem(item.id, { participants: people.map(p => p.user_id) })}><Text style={styles.body}>Everyone</Text></Touchable>{people.map(person => <Touchable key={person.user_id} style={[styles.chip, item.participants.includes(person.user_id) && styles.active]} selected={item.participants.includes(person.user_id)} accessibilityLabel={`${person.display_name} shared item ${index + 1}`} onPress={() => updateItem(item.id, { participants: item.participants.includes(person.user_id) ? item.participants.filter(id => id !== person.user_id) : [...item.participants, person.user_id] })}><Text style={styles.body}>{person.user_id === me.data?.id ? "You" : person.display_name}</Text></Touchable>)}</View>
          {!item.participants.length && <Text style={styles.warning}>Choose at least one person.</Text>}
        </View>)}
        <Button label="Add item" variant="secondary" onPress={() => setItems([...items, { id: Crypto.randomUUID(), label: "", amount: "", participants: [] }])} />
        {reviewedBill ? <>
          <SectionLabel>Charges and discounts</SectionLabel><Text style={styles.muted}>Only add charges not already included in item prices. Discounts use positive amounts below.</Text>
          {adjustments.map(a => <View key={a.id} style={styles.item}><TextInput accessibilityLabel="Charge or discount description" value={a.label} onChangeText={label => setAdjustments(adjustments.map(x => x.id === a.id ? { ...x, label } : x))} style={styles.input} placeholder="Service charge, GST or discount" placeholderTextColor={t.muted} /><TextInput accessibilityLabel={`${a.discount ? "Discount" : "Charge"} amount`} value={a.amount} onChangeText={value => setAdjustments(adjustments.map(x => x.id === a.id ? { ...x, amount: value } : x))} style={styles.input} keyboardType="decimal-pad" placeholder="0.00" placeholderTextColor={t.muted} /><View style={styles.between}><Text style={styles.body}>Discount</Text><Switch value={a.discount} accessibilityLabel="This is a discount" onValueChange={discount => setAdjustments(adjustments.map(x => x.id === a.id ? { ...x, discount } : x))} /><Button label="Remove" variant="ghost" onPress={() => setAdjustments(adjustments.filter(x => x.id !== a.id))} /></View></View>)}
          <Button label="Add charge or discount" variant="ghost" onPress={() => setAdjustments([...adjustments, { id: Crypto.randomUUID(), label: "", amount: "", discount: false }])} />
          <SectionLabel>Check bill total · SGD</SectionLabel><TextInput value={amount} onChangeText={setAmount} accessibilityLabel="Reviewed receipt total SGD" style={styles.input} keyboardType="decimal-pad" />
        </> : <View style={styles.gap}><Text style={styles.muted}>This saved draft uses percentage charges. Check they are not already included.</Text><TextInput value={service} onChangeText={setService} style={styles.input} accessibilityLabel="Service charge percent" keyboardType="decimal-pad" /><TextInput value={gst} onChangeText={setGst} style={styles.input} accessibilityLabel="GST percent after service" keyboardType="decimal-pad" /></View>}
      </> : <>
        <Text style={styles.muted}>{mode === "equal" ? "Everyone selected shares the total equally. Tap to exclude someone." : mode === "exact" ? "Enter each person’s amount. All amounts must add up to the bill." : "Adjust each selected person’s share below."}</Text>
        {people.map(person => <View key={person.user_id} style={styles.member}><Touchable accessibilityLabel={`${selected.includes(person.user_id) ? "Exclude" : "Include"} ${person.display_name}`} onPress={() => { const current = Object.fromEntries(people.map(p => [p.user_id, selected.includes(p.user_id)])); setSelection({ ...current, [person.user_id]: !selected.includes(person.user_id) }); }} style={styles.check}><Ionicons name={selected.includes(person.user_id) ? "checkmark-circle" : "ellipse-outline"} color={selected.includes(person.user_id) ? t.violet : t.muted} size={25} /></Touchable><Text style={[styles.body, { flex: 1 }]}>{person.user_id === me.data?.id ? "You" : person.display_name}</Text>{selected.includes(person.user_id) && mode !== "equal" ? <TextInput value={values[person.user_id] ?? ""} onChangeText={value => setValues({ ...values, [person.user_id]: value })} placeholder={mode === "shares" ? "1" : "0.00"} placeholderTextColor={t.muted} style={[styles.input, { width: 95 }]} keyboardType="numbers-and-punctuation" accessibilityLabel={`${person.display_name} ${mode === "percent" ? "percent" : mode === "shares" ? "shares" : "SGD amount"}`} /> : preview?.ok && selected.includes(person.user_id) ? <Text style={styles.body}>{money(preview.shares.find(s => s.user_id === person.user_id)?.amount_cents ?? 0)}</Text> : null}</View>)}
      </>}
      {previewError ? <Text accessibilityRole="alert" style={styles.warning}>{previewError}</Text> : <Text style={styles.muted}>{money(totalPreview)} allocated exactly.</Text>}
      <Button label="Review expense" disabled={busy || !preview?.ok} onPress={() => next(2)} />
    </>}
    {step === 2 && <>
      <Text style={styles.heading}>{description}</Text><Text style={styles.amount}>{money(totalPreview)}</Text>
      <Text style={styles.body}>{payerName} paid · {groups.data?.find(g => g.id === group)?.name}</Text><Text style={styles.muted}>{date} · {category}</Text>
      <SectionLabel>Everyone’s share</SectionLabel>
      {preview?.ok ? preview.shares.map(share => <View key={share.user_id} style={styles.between}><Text style={styles.body}>{share.user_id === me.data?.id ? "You" : people.find(p => p.user_id === share.user_id)?.display_name ?? "Member"}</Text><Text style={styles.body}>{money(share.amount_cents)}</Text></View>) : <Text style={styles.warning}>{previewError}</Text>}
      {preview?.ok && <Text style={styles.body}>Others owe {payerName}: {money(totalPreview - (preview.shares.find(s => s.user_id === (paidBy || me.data?.id))?.amount_cents ?? 0))}</Text>}
      <Text style={styles.muted}>These shares update the group balance. Nobody is charged now.</Text>
      {supersedes && <><SectionLabel>Why this correction?</SectionLabel><TextInput value={reason} onChangeText={setReason} style={styles.input} placeholder="Explain what changed" placeholderTextColor={t.muted} accessibilityLabel="Required correction reason" multiline /><Text style={styles.muted}>Original amounts and confirmed repayments remain in history.</Text></>}
      <Button label={extras ? "Hide extras" : "More · saved split and reminders"} variant="ghost" onPress={() => setExtras(!extras)} />
      {extras && <View style={styles.gap}><View style={styles.between}><Text style={styles.body}>Save this split</Text><Switch value={saveAsTemplate} onValueChange={setSaveAsTemplate} accessibilityLabel="Save split template" /></View>{saveAsTemplate && <TextInput style={styles.input} value={templateName} onChangeText={setTemplateName} placeholder="Template name" placeholderTextColor={t.muted} accessibilityLabel="Template name" />}<View style={styles.between}><Text style={styles.body}>Recurring review reminder</Text><Switch value={recurring} onValueChange={setRecurring} accessibilityLabel="Create recurring reminder" disabled={!!supersedes || currency !== "SGD"} /></View>{recurring && <><Text style={styles.muted}>Creates a draft to approve, never an automatic expense.</Text><View style={styles.wrap}>{(["weekly", "monthly"] as const).map(value => <Touchable key={value} onPress={() => setCadence(value)} style={[styles.chip, cadence === value && styles.active]}><Text style={styles.body}>{value}</Text></Touchable>)}</View><TextInput style={styles.input} value={nextDate} onChangeText={setNextDate} placeholder="First reminder YYYY-MM-DD" placeholderTextColor={t.muted} accessibilityLabel="First recurring reminder date" /></>}</View>}
      <Button label={busy ? "Saving…" : supersedes ? "Save correction" : "Save expense"} disabled={busy || !ready} onPress={() => void run(save)} />
      <Button label="Save draft for later" variant="secondary" disabled={busy || !me.data || !ready} onPress={() => void run(async () => { if (!me.data) return; await saveWalletDraft(me.data.id, { id: params.offline || key, label: description, expense: WalletExpenseSchema.parse(build()), updated_at: new Date().toISOString() }); notify("Draft saved", "Open Wallet to review your draft. Nothing has been added to the group ledger."); })} />
    </>}
  </ScrollView></Screen>;
}
const useStyles = makeStyles((t) => ({ content: { padding: space.lg, paddingBottom: 48, gap: 16, width: "100%", maxWidth: 740, alignSelf: "center" }, wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, steps: { flexDirection: "row", gap: 12 }, step: { ...type.smallMed, color: t.muted, paddingVertical: 12, flex: 1, borderBottomWidth: 2, borderBottomColor: t.border }, warning: { ...type.small, color: t.amber, lineHeight: 22 }, header: { flexDirection: "row", alignItems: "center", gap: 10 }, title: { ...type.title, color: t.text, flex: 1 }, icon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: t.surfaceAlt }, body: { ...type.bodyMed, color: t.text }, muted: { ...type.small, color: t.muted, lineHeight: 21 }, heading: { ...type.heading, color: t.text }, label: { ...type.label, color: t.muted }, amount: { fontSize: 42, fontWeight: "700", color: t.text, minHeight: 64 }, input: { ...type.body, color: t.text, backgroundColor: t.surfaceAlt, minHeight: 50, borderRadius: 14, padding: 14 }, chips: { gap: 8 }, chip: { borderRadius: 24, backgroundColor: t.surfaceAlt, minHeight: 46, paddingHorizontal: 15, justifyContent: "center" }, active: { backgroundColor: t.violetSoft, borderWidth: 1, borderColor: t.violet }, personChip: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: 24, backgroundColor: t.surfaceAlt }, gap: { gap: 12 }, row: { flexDirection: "row", gap: 10, alignItems: "center" }, between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }, member: { flexDirection: "row", alignItems: "center", gap: 8 }, check: { minHeight: 48, width: 44, alignItems: "center", justifyContent: "center" }, item: { gap: 10, borderTopWidth: 1, borderColor: t.border, paddingTop: 12 }, }));
