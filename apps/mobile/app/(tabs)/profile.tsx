import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { sgDate } from "@/lib/format";
import { Avatar, Button, Card, ErrorNotice, Loading, Pill, Screen } from "@/components/ui";
import { space, t } from "@/components/theme";

const BAND_COPY: Record<string, string> = {
  excellent: "You turn up. Groups you are in get served first.",
  good:      "Solid. Keep showing up and this climbs.",
  fair:      "A few misses. Turning up a couple of times pulls this back.",
  poor:      "Missed a lot. Requests from your groups wait longer.",
};

const BAND_TONE: Record<string, "good" | "neutral" | "warn" | "bad"> = {
  excellent: "good", good: "neutral", fair: "warn", poor: "bad",
};

const OUTCOME_TONE: Record<string, "good" | "warn" | "bad"> = {
  attended: "good", excused: "warn", no_show: "bad",
};

export default function ProfileScreen() {
  const { data, error, loading, reload } = useApi(() => api.myProfile());

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const p = data!;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.muted} />
        }
      >
        <View style={styles.head}>
          <Avatar name={p.display_name} size={64} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{p.display_name}</Text>
            {p.neighbourhood ? <Text style={styles.meta}>{p.neighbourhood}</Text> : null}
          </View>
        </View>

        {p.bio ? <Text style={styles.bio}>{p.bio}</Text> : null}

        <Card style={{ gap: space.md }}>
          <View style={styles.meterHead}>
            <Text style={styles.cardTitle}>Wibez meter</Text>
            <Pill label={p.wibez_band} tone={BAND_TONE[p.wibez_band] ?? "neutral"} />
          </View>
          <Text style={styles.score}>{p.wibez_score}</Text>
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${p.wibez_score}%` }]} />
          </View>
          <Text style={styles.body}>{BAND_COPY[p.wibez_band] ?? ""}</Text>
          <View style={styles.counts}>
            <Text style={styles.count}>{p.attended_count} turned up</Text>
            <Text style={styles.count}>{p.no_show_count} missed</Text>
          </View>
        </Card>

        {p.interests.length > 0 && (
          <Card style={{ gap: space.sm }}>
            <Text style={styles.cardTitle}>Into</Text>
            <View style={styles.chips}>
              {p.interests.map((i) => <Pill key={i} label={i} />)}
            </View>
          </Card>
        )}

        <View style={{ gap: space.sm }}>
          <Text style={styles.sectionLabel}>What you have been to</Text>
          {p.history.length === 0 ? (
            <Text style={styles.quiet}>
              Nothing yet. Your meter starts at {p.wibez_score} and moves once you go to something.
            </Text>
          ) : (
            p.history.slice(0, 20).map((h) => (
              <Card key={`${h.id}-${h.recorded_at}`} style={styles.historyRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.historyTitle} numberOfLines={1}>{h.title}</Text>
                  <Text style={styles.meta}>{h.group_name} · {sgDate(h.recorded_at)}</Text>
                </View>
                <Pill label={h.outcome.replace("_", " ")}
                      tone={OUTCOME_TONE[h.outcome] ?? "neutral"} />
              </Card>
            ))
          )}
        </View>

        <Button label="Settings" variant="secondary"
                onPress={() => router.push("/profile/settings")} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  head: { flexDirection: "row", alignItems: "center", gap: space.lg },
  name: { color: t.text, fontSize: 22, fontWeight: "700" },
  meta: { color: t.dim, fontSize: 13, marginTop: 2 },
  bio: { color: t.muted, fontSize: 14, lineHeight: 20 },
  cardTitle: { color: t.text, fontSize: 15, fontWeight: "600" },
  meterHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  score: { color: t.text, fontSize: 40, fontWeight: "800", lineHeight: 44 },
  bar: { height: 6, borderRadius: 999, backgroundColor: "#1F1F23", overflow: "hidden" },
  barFill: { height: "100%", backgroundColor: t.brand },
  body: { color: t.muted, fontSize: 14, lineHeight: 20 },
  counts: { flexDirection: "row", gap: space.lg },
  count: { color: t.dim, fontSize: 13 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  sectionLabel: { color: t.dim, fontSize: 12, textTransform: "uppercase", letterSpacing: 1 },
  quiet: { color: t.dim, fontSize: 14, lineHeight: 20 },
  historyRow: {
    flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md,
  },
  historyTitle: { color: t.text, fontSize: 14 },
});
