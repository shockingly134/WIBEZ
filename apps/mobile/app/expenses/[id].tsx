import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { confirmAction, notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money, sgDate, sgTime } from "@/lib/format";
import { Avatar, Button, Card, ErrorNotice, ListSkeleton, Pill, Screen, SectionLabel, Touchable } from "@/components/ui";
import { ReceiptViewer } from "@/components/ReceiptViewer";
import { makeStyles, space, type } from "@/components/theme";

export default function ExpenseScreen() {
  const styles = useStylesSheet();
  const { id, history: showHistory } = useLocalSearchParams<{ id: string; history?: string }>();
  const [expanded, setExpanded] = useState(showHistory === "true");
  const expense = useApi(() => api.money.expense(id!), [id]);
  const me = useApi(() => api.me(), []);
  const history = useApi(() => expanded ? api.walletPlus.revisionHistory(id!) : Promise.resolve(null), [id, expanded]);
  if (expense.loading && !expense.data) return <Screen><ListSkeleton rows={3} /></Screen>;
  if (expense.error) return <Screen><ErrorNotice message={expense.error} onRetry={expense.reload} /></Screen>;
  if (!expense.data) return <Screen><Text>Expense unavailable.</Text></Screen>;
  const d = expense.data;
  function voidIt() {
    confirmAction("Remove this expense?", "It stays on the record, but stops counting towards balances.", async () => {
      try { await api.money.void(id!); await expense.reload(); }
      catch (error) { notify("Couldn't remove it", error instanceof Error ? error.message : "Try again"); }
    }, "Remove");
  }
  return <Screen><ScrollView contentContainerStyle={styles.content}>
    <View style={styles.hero}>
      <Text style={styles.amount}>{money(d.total_cents)}</Text>
      <Text style={styles.description}>{d.description}</Text>
      <Text style={styles.meta}>{d.collected_by === "wibez" ? "Everyone paid WIBEZ directly" : `${d.paid_by_name ?? "A member"} paid`}{" · "}{sgDate(d.spent_at)}</Text>
      {d.voided_at ? <Pill label="Removed or superseded" tone="warn" /> : null}
    </View>
    <SectionLabel>Split {d.split_mode === "equal" ? "equally" : `by ${d.split_mode}`}</SectionLabel>
    {d.shares.map((share) => <Card key={share.user_id} style={styles.row}>
      <Avatar name={share.display_name} url={share.avatar_url} size={34} />
      <Text style={styles.name}>{share.user_id === me.data?.id ? "You" : share.display_name}</Text>
      <Text style={styles.share}>{money(share.amount_cents)}</Text>
    </Card>)}
    <Text style={styles.footnote}>{money(d.shares.reduce((sum, share) => sum + share.amount_cents, 0))} split between {d.shares.length} {d.shares.length === 1 ? "person" : "people"}.</Text>
    {d.receipt_id ? <ReceiptViewer key={d.receipt_id} receiptId={d.receipt_id} onDeleted={() => { void expense.reload(); }} /> : null}
    {d.can_amend ? <Button label="Correct expense" onPress={() => router.push(`/wallet/compose?revise=${id}` as never)} /> : null}
    {d.collected_by === "wibez" && d.request_id ? <Button label="View booking and payment details" variant="secondary" onPress={() => router.push(`/requests/${d.request_id}` as never)} /> : null}
    <Touchable expanded={expanded} accessibilityLabel="Correction history" onPress={() => setExpanded((value) => !value)} style={styles.disclosure}>
      <Text style={styles.heading}>Correction history</Text><Text style={styles.meta}>{expanded ? "Hide" : "Show"}</Text>
    </Touchable>
    {expanded ? <View style={styles.history}>
      <Text style={styles.meta}>Corrections create a new expense. Earlier amounts stay readable, and confirmed settlements continue to count in balances.</Text>
      {history.loading && !history.data ? <ListSkeleton rows={1} /> : null}
      {history.error ? <ErrorNotice message={history.error} onRetry={history.reload} /> : null}
      {history.data?.map((revision) => <View key={revision.expense_id} style={styles.revision}>
        <View style={styles.between}><Pill label={revision.supersedes ? "Correction" : "Original"} tone={revision.voided_at ? "neutral" : "good"} /><Text style={styles.share}>{money(revision.total_cents)}</Text></View>
        <Text style={styles.heading}>{revision.description}</Text>
        <Text style={styles.meta}>{revision.actor_name} · {sgTime(revision.created_at)}</Text>
        {revision.reason ? <Text style={styles.body}>{revision.reason}</Text> : null}
        <Text style={styles.meta}>{revision.voided_at ? `Removed or superseded ${sgTime(revision.voided_at)}` : "Current ledger entry"}</Text>
        {revision.expense_id !== id ? <Button label="View this version" variant="ghost" onPress={() => router.replace(`/expenses/${revision.expense_id}?history=true` as never)} /> : null}
      </View>)}
    </View> : null}
    {d.can_amend ? <Button label="Remove expense" variant="ghost" onPress={voidIt} /> : null}
  </ScrollView></Screen>;
}
const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.sm, paddingBottom: space.xxl, width: "100%", maxWidth: 760, alignSelf: "center" },
  hero: { alignItems: "center", gap: space.xs, paddingVertical: space.xl },
  amount: { ...type.display, color: t.text, fontVariant: ["tabular-nums"] }, description: { ...type.heading, color: t.text, textAlign: "center" },
  meta: { ...type.small, color: t.muted, lineHeight: 21 }, body: { ...type.body, color: t.text }, heading: { ...type.heading, color: t.text },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm }, name: { ...type.body, color: t.text, flex: 1 }, share: { ...type.bodyMed, color: t.text, fontVariant: ["tabular-nums"] },
  footnote: { ...type.micro, color: t.muted, textAlign: "center", paddingVertical: space.md },
  disclosure: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: space.md, minHeight: 48, gap: space.sm },
  history: { gap: space.md }, revision: { gap: space.sm, paddingVertical: space.md, borderTopWidth: 1, borderTopColor: t.border },
  between: { flexDirection: "row", justifyContent: "space-between", gap: space.sm, alignItems: "center" },
}));
