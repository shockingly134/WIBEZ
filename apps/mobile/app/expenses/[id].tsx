import { Alert, ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money, sgDate } from "@/lib/format";
import {
  Avatar, Button, Card, ErrorNotice, ListSkeleton, Pill, Screen, SectionLabel,
} from "@/components/ui";
import { makeStyles, space, type } from "@/components/theme";

/**
 * One expense, and who owes what on it.
 *
 * A correction writes a new expense and voids this one, which is why the action
 * is "Remove it" rather than "Edit" — the old numbers stay readable, because
 * somebody may already have settled against them.
 */
export default function ExpenseScreen() {
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const expense = useApi(() => api.money.expense(id!), [id]);
  const me = useApi(() => api.me(), []);

  if (expense.loading && !expense.data) return <Screen><ListSkeleton rows={3} /></Screen>;
  if (expense.error) {
    return <Screen><ErrorNotice message={expense.error} onRetry={expense.reload} /></Screen>;
  }

  const d = expense.data!;
  const mine = d.paid_by === me.data?.id;

  function voidIt() {
    Alert.alert("Remove this expense?", "It stays on the record, but stops counting.", [
      { text: "Keep it", style: "cancel" },
      {
        text: "Remove", style: "destructive",
        onPress: async () => {
          try {
            await api.money.void(id!);
            router.back();
          } catch (e) {
            Alert.alert("Couldn't remove it", e instanceof Error ? e.message : "Try again");
          }
        },
      },
    ]);
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <Text style={styles.amount}>{money(d.total_cents)}</Text>
          <Text style={styles.description}>{d.description}</Text>
          <Text style={styles.meta}>
            {d.collected_by === "wibez"
              ? "Everyone paid WIBEZ directly"
              : `${d.paid_by_name ?? "Someone"} paid`}
            {" · "}{sgDate(d.spent_at)}
          </Text>
          {d.voided_at ? <Pill label="Removed" tone="bad" /> : null}
        </View>

        <SectionLabel>
          Split {d.split_mode === "equal" ? "equally" : `by ${d.split_mode}`}
        </SectionLabel>
        {d.shares.map((s) => (
          <Card key={s.user_id} style={styles.row}>
            <Avatar name={s.display_name} url={s.avatar_url} size={34} />
            <Text style={styles.name}>
              {s.user_id === me.data?.id ? "You" : s.display_name}
            </Text>
            <Text style={styles.share}>{money(s.amount_cents)}</Text>
          </Card>
        ))}

        {/* Stated rather than implied: every cent landed on somebody. */}
        <Text style={styles.footnote}>
          {money(d.shares.reduce((n, s) => n + s.amount_cents, 0))} split between{" "}
          {d.shares.length} {d.shares.length === 1 ? "person" : "people"}.
        </Text>

        <Button label="Correction history & details" variant="secondary" onPress={() => router.push(`/wallet/history?id=${id}`)} />
        {mine && !d.voided_at && d.collected_by === "member" ? (
          <Button label="Remove it" variant="secondary" onPress={voidIt} />
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content:     { padding: space.lg, gap: space.sm, paddingBottom: space.xxl },
  hero:        { alignItems: "center", gap: space.xs, paddingVertical: space.xl },
  amount:      { ...type.display, color: t.text },
  description: { ...type.heading, color: t.text },
  meta:        { ...type.small, color: t.muted },
  row:         { flexDirection: "row", alignItems: "center", gap: space.sm },
  name:        { ...type.body, color: t.text, flex: 1 },
  share:       { ...type.bodyMed, color: t.text },
  footnote:    { ...type.micro, color: t.muted, textAlign: "center",
                 paddingVertical: space.md },
}));
