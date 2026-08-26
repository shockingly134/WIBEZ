import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY, money, sgDate } from "@/lib/format";
import { Button, Card, ErrorNotice, Loading, Pill, Screen } from "@/components/ui";
import { radius, space, t } from "@/components/theme";

type Vote = { user_id: string; vote: string; display_name: string };
type Quote = {
  venue_total_cents: number; platform_fee_cents: number;
  total_cents: number; per_head_cents: number; expires_at: string; status: string;
} | null;

const VOTE_TONE: Record<string, "good" | "warn" | "neutral"> = {
  in: "good", maybe: "warn", out: "neutral",
};

export default function RequestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi(() => api.getRequest(id!), [id]);

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const r = data!;
  const votes = (r.votes ?? []) as Vote[];
  const quote = r.quote as Quote;
  const canVote = ["draft", "voting", "queued"].includes(r.status);
  const canSubmit = ["draft", "voting"].includes(r.status);

  async function cast(vote: "in" | "out" | "maybe") {
    try {
      await api.vote(id!, vote);
      await reload();
    } catch (e) {
      Alert.alert("Could not save your vote", e instanceof Error ? e.message : "Try again");
    }
  }

  async function send() {
    try {
      const res = await api.submitRequest(id!);
      await reload();
      if (res.request.status === "self_serve") {
        Alert.alert(
          "All yours",
          "Nothing to book here — settle a time between you and go. This one stays free.",
        );
      } else if (res.request.status === "voting") {
        Alert.alert(
          "Not enough of you yet",
          "Fewer than half the group has said they are in. Chase them and try again.",
        );
      }
    } catch (e) {
      // The honest refusals — too_late and an unresolved report — arrive here.
      Alert.alert("Not this one", e instanceof Error ? e.message : "Try again");
    }
  }

  async function acceptQuote() {
    try {
      await api.acceptQuote(id!);
      await reload();
    } catch (e) {
      Alert.alert("Could not accept", e instanceof Error ? e.message : "Try again");
    }
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.muted} />
        }
      >
        <View style={styles.head}>
          <Text style={styles.title}>{r.title}</Text>
          <Pill label={REQUEST_STATUS_COPY[r.status] ?? r.status} tone="brand" />
        </View>
        <Text style={styles.sub}>{r.activity_type}</Text>

        {r.decline_reason ? (
          <Card style={{ borderColor: "rgba(248,113,113,0.35)" }}>
            <Text style={styles.declineLabel}>Why we could not do this one</Text>
            <Text style={styles.decline}>{r.decline_reason}</Text>
          </Card>
        ) : null}

        {quote && ["quoted", "accepted", "booked"].includes(r.status) ? (
          <Card style={{ gap: space.sm }}>
            <Text style={styles.cardTitle}>The price</Text>
            <View style={styles.line}>
              <Text style={styles.lineLabel}>Venue</Text>
              <Text style={styles.lineValue}>{money(quote.venue_total_cents)}</Text>
            </View>
            <View style={styles.line}>
              <Text style={styles.lineLabel}>WIBEZ fee</Text>
              <Text style={styles.lineValue}>{money(quote.platform_fee_cents)}</Text>
            </View>
            <View style={[styles.line, styles.total]}>
              <Text style={styles.totalLabel}>Total</Text>
              <Text style={styles.totalValue}>{money(quote.total_cents)}</Text>
            </View>
            <Text style={styles.perHead}>{money(quote.per_head_cents)} each</Text>
            {r.status === "quoted" && (
              <>
                <Text style={styles.expiry}>
                  Holds until {sgDate(quote.expires_at)}. After that the slot goes.
                </Text>
                <Button label="Accept and pay" onPress={acceptQuote} />
              </>
            )}
          </Card>
        ) : null}

        <Card style={{ gap: space.md }}>
          <Text style={styles.cardTitle}>Who is in</Text>
          <Text style={styles.count}>
            {r.headcount_confirmed} of {r.headcount_requested}
          </Text>
          {votes.map((v) => (
            <View key={v.user_id} style={styles.line}>
              <Text style={styles.lineLabel}>{v.display_name}</Text>
              <Pill label={v.vote} tone={VOTE_TONE[v.vote] ?? "neutral"} />
            </View>
          ))}
          {canVote && (
            <View style={styles.voteRow}>
              {(["in", "maybe", "out"] as const).map((v) => (
                <Pressable key={v} onPress={() => cast(v)} style={styles.voteButton}>
                  <Text style={styles.voteText}>{v}</Text>
                </Pressable>
              ))}
            </View>
          )}
        </Card>

        {r.preferred_windows.length > 0 && (
          <Card style={{ gap: space.sm }}>
            <Text style={styles.cardTitle}>When</Text>
            {r.preferred_windows.map((w, i) => (
              <Text key={i} style={styles.lineLabel}>{sgDate(w.start)}</Text>
            ))}
          </Card>
        )}

        {canSubmit && (
          <Button label="Send it" onPress={send} />
        )}
        <Button label="Back to the group" variant="ghost"
                onPress={() => router.push(`/groups/${r.group_id}`)} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  title: { color: t.text, fontSize: 22, fontWeight: "700", flex: 1 },
  sub: { color: t.muted, fontSize: 14, marginTop: -space.md },
  cardTitle: { color: t.text, fontSize: 15, fontWeight: "600" },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  lineLabel: { color: t.muted, fontSize: 14 },
  lineValue: { color: t.text, fontSize: 14 },
  total: { borderTopWidth: 1, borderTopColor: t.border, paddingTop: space.sm, marginTop: 2 },
  totalLabel: { color: t.text, fontSize: 15, fontWeight: "600" },
  totalValue: { color: t.text, fontSize: 15, fontWeight: "700" },
  perHead: { color: t.brand, fontSize: 14, fontWeight: "600" },
  expiry: { color: t.dim, fontSize: 12, lineHeight: 17 },
  count: { color: t.text, fontSize: 20, fontWeight: "700" },
  voteRow: { flexDirection: "row", gap: space.sm, marginTop: space.sm },
  voteButton: {
    flex: 1, paddingVertical: 10, borderRadius: radius.md,
    borderWidth: 1, borderColor: t.border, alignItems: "center",
  },
  voteText: { color: t.text, fontSize: 14, textTransform: "capitalize" },
  declineLabel: { color: t.red, fontSize: 12, marginBottom: 6 },
  decline: { color: t.text, fontSize: 14, lineHeight: 20 },
});
