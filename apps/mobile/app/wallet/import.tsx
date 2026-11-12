import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { ImportPreview } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money } from "@/lib/format";
import { confirmAction } from "@/lib/dialog";
import { Button, Card, ErrorNotice, Pill, Screen, SectionLabel, Touchable } from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

export default function WalletImportScreen() {
  const styles = useStyles(); const { t } = useTheme();
  const [csv, setCsv] = useState(""); const [group, setGroup] = useState(""); const [people, setPeople] = useState<string[]>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null); const [selected, setSelected] = useState<number[]>([]); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const groups = useApi(() => api.listGroups(), []); const members = useApi(() => group ? api.listMembers(group) : Promise.resolve([]), [group]);
  async function review() {
    setBusy(true); setError("");
    try { const result = await api.walletPlus.previewImport({ csv, group_id: group, participant_ids: people }); setPreview(result); setSelected(result.rows.filter((row) => !row.duplicate).map((row) => row.index)); }
    catch (e) { setError(e instanceof Error ? e.message : "Check the CSV"); } finally { setBusy(false); }
  }
  async function save() {
    if (!preview) return; setBusy(true); setError("");
    try { const result = await api.walletPlus.confirmImport(preview.id, selected); router.replace("/wallet/tools" as never); if (!result.created.length) setError("No new expenses; duplicates were skipped"); }
    catch (e) { setError(e instanceof Error ? e.message : "Import failed"); } finally { setBusy(false); }
  }
  return <Screen><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
    <View style={styles.header}><Touchable style={styles.icon} accessibilityLabel="Back" onPress={() => router.back()}><Ionicons name="arrow-back" size={24} color={t.text} /></Touchable><Text style={styles.title}>Import expenses</Text></View>
    <Text style={styles.muted}>Paste a CSV export with date, description and amount columns. Use positive SGD amounts, YYYY-MM-DD dates and at most 200 rows. You are recorded as the payer; choose everyone sharing these bills.</Text>
    {error ? <ErrorNotice message={error} /> : null}
    {!preview ? <>
      <SectionLabel>Group</SectionLabel><ScrollView horizontal contentContainerStyle={styles.chips}>{groups.data?.map((entry) => <Touchable key={entry.id} onPress={() => { setGroup(entry.id); setPeople([]); }} style={[styles.chip, group === entry.id && styles.active]}><Text style={styles.body}>{entry.name}</Text></Touchable>)}</ScrollView>
      <SectionLabel>Split equally between</SectionLabel>{members.data?.map((person) => <Touchable key={person.user_id} style={styles.member} selected={people.includes(person.user_id)} accessibilityLabel={`${people.includes(person.user_id) ? "Exclude" : "Include"} ${person.display_name}`} onPress={() => setPeople(people.includes(person.user_id) ? people.filter((id) => id !== person.user_id) : [...people, person.user_id])}><Ionicons name={people.includes(person.user_id) ? "checkmark-circle" : "ellipse-outline"} size={25} color={people.includes(person.user_id) ? t.violet : t.muted} /><Text style={styles.body}>{person.display_name}</Text></Touchable>)}
      <Card style={styles.gap}><Text style={styles.heading}>CSV format</Text><Text selectable style={styles.mono}>{'date,description,amount\n2026-10-01,Dinner,54.20\n2026-10-02,Taxi,18.00'}</Text></Card>
      <TextInput style={styles.csv} placeholder="Paste CSV here…" placeholderTextColor={t.muted} value={csv} onChangeText={setCsv} multiline textAlignVertical="top" autoCapitalize="none" accessibilityLabel="CSV expense data" maxLength={200000} />
      <Button label={busy ? "Preparing preview…" : "Preview import"} onPress={() => { void review(); }} disabled={busy || !group || !people.length || !csv.trim()} />
    </> : <>
      {preview.warnings.map((warning) => <Text key={warning} style={styles.muted}>{warning}</Text>)}
      <Pill label={`${selected.length} selected · ${money(preview.rows.filter((row) => selected.includes(row.index)).reduce((sum, row) => sum + row.amount_cents, 0))} total`} tone="info" />
      {preview.rows.map((row) => <Touchable key={row.index} accessibilityLabel={`${row.description}, ${money(row.amount_cents)}${row.duplicate ? ", duplicate skipped" : ""}`} disabled={row.duplicate} selected={selected.includes(row.index)} onPress={() => setSelected(selected.includes(row.index) ? selected.filter((index) => index !== row.index) : [...selected, row.index])}><Card style={styles.importRow}><Ionicons name={selected.includes(row.index) ? "checkmark-circle" : "ellipse-outline"} size={25} color={row.duplicate ? t.dim : t.violet} /><View style={{ flex: 1, gap: 4 }}><Text style={styles.body}>{row.description}</Text><Text style={styles.muted}>{row.date}</Text>{row.duplicate && <Pill label="Duplicate · skipped" />}</View><Text style={styles.heading}>{money(row.amount_cents)}</Text></Card></Touchable>)}
      <Button label={busy ? "Saving…" : `Confirm ${selected.length} expenses`} disabled={busy || !selected.length} onPress={() => confirmAction("Add these expenses?", `${selected.length} selected bills will enter the group ledger. No money moves.`, save, "Add expenses")} />
      <Button label="Back to CSV" variant="secondary" onPress={() => setPreview(null)} disabled={busy} />
    </>}
  </ScrollView></Screen>;
}
const useStyles = makeStyles((t) => ({ content: { padding: space.lg, paddingBottom: 48, gap: 16 }, header: { flexDirection: "row", alignItems: "center", gap: 12 }, title: { ...type.title, color: t.text }, icon: { width: 48, height: 48, borderRadius: 24, backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center" }, body: { ...type.bodyMed, color: t.text }, heading: { ...type.heading, color: t.text }, muted: { ...type.small, color: t.muted, lineHeight: 21 }, mono: { fontFamily: "monospace", fontSize: 13, color: t.muted, lineHeight: 21 }, gap: { gap: 10 }, chips: { gap: 8 }, chip: { minHeight: 46, borderRadius: 24, backgroundColor: t.surfaceAlt, paddingHorizontal: 16, justifyContent: "center" }, active: { backgroundColor: t.violetSoft }, member: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50 }, csv: { fontFamily: "monospace", fontSize: 14, color: t.text, backgroundColor: t.surfaceAlt, borderRadius: 18, minHeight: 230, padding: 16 }, importRow: { flexDirection: "row", alignItems: "center", gap: 12 } }));
