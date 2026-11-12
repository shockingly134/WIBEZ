import { ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money, sgTime } from "@/lib/format";
import { Button, Card, ErrorNotice, FadeIn, ListSkeleton, Pill, Screen, SectionLabel, Touchable } from "@/components/ui";
import { makeStyles, space, type, useTheme } from "@/components/theme";

export default function WalletHistoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>(); const styles = useStyles(); const { t } = useTheme();
  const history = useApi(() => api.walletPlus.revisionHistory(id!), [id]);
  const expense = useApi(() => api.money.expense(id!), [id]);
  return <Screen><ScrollView contentContainerStyle={styles.content}>
    <View style={styles.header}><Touchable accessibilityLabel="Back" style={styles.icon} onPress={() => router.back()}><Ionicons name="arrow-back" size={24} color={t.text} /></Touchable><Text style={styles.title}>Expense history</Text></View>
    {expense.error ? <ErrorNotice message={expense.error} onRetry={expense.reload} /> : null}
    {expense.data ? <Card style={styles.gap}><Text style={styles.amount}>{money(expense.data.total_cents)}</Text><Text style={styles.heading}>{expense.data.description}</Text><Text style={styles.muted}>{expense.data.paid_by_name || "A member"} paid · {sgTime(expense.data.spent_at)}</Text>{expense.data.voided_at ? <Pill label="Removed or superseded" tone="warn" /> : <Button label="Correct expense" variant="secondary" onPress={() => router.push(`/wallet/compose?revise=${id}` as never)} />}</Card> : <ListSkeleton rows={1} />}
    <SectionLabel>Who owes what</SectionLabel>
    {expense.data?.shares.map((share) => <View style={styles.between} key={share.user_id}><Text style={styles.body}>{share.display_name}</Text><Text style={styles.body}>{money(share.amount_cents)}</Text></View>)}
    <SectionLabel>Permanent correction trail</SectionLabel>
    <Text style={styles.muted}>Corrections create a new expense. Previous amounts stay readable, and confirmed settlements continue to count in balances.</Text>
    {history.error ? <ErrorNotice message={history.error} onRetry={history.reload} /> : null}
    {history.data?.map((revision, index) => <FadeIn key={revision.expense_id} delay={index * 50}><Card style={styles.gap}><View style={styles.between}><Pill label={revision.supersedes ? "Correction" : "Original"} tone={revision.voided_at ? "neutral" : "good"} /><Text style={styles.heading}>{money(revision.total_cents)}</Text></View><Text style={styles.heading}>{revision.description}</Text><Text style={styles.muted}>{revision.actor_name} · {sgTime(revision.created_at)}</Text>{revision.reason ? <Text style={styles.body}>{revision.reason}</Text> : null}<Text style={styles.muted}>{revision.voided_at ? `Superseded/removed ${sgTime(revision.voided_at)}` : "Current ledger entry"}</Text>{revision.expense_id !== id ? <Button label="View this version" variant="ghost" onPress={() => router.replace(`/wallet/history?id=${revision.expense_id}` as never)} /> : null}</Card></FadeIn>)}
  </ScrollView></Screen>;
}
const useStyles = makeStyles((t) => ({ content: { padding: space.lg, paddingBottom: 48, gap: 18 }, header: { flexDirection: "row", alignItems: "center", gap: 12 }, title: { ...type.title, color: t.text }, icon: { width: 48, height: 48, borderRadius: 24, backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center" }, gap: { gap: 12 }, amount: { fontSize: 38, fontWeight: "800", color: t.text }, heading: { ...type.heading, color: t.text }, body: { ...type.bodyMed, color: t.text }, muted: { ...type.small, color: t.muted, lineHeight: 21 }, between: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12, minHeight: 44 } }));
