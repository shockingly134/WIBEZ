import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ledgerTotals, readLedger, type LedgerEntry } from "@/ai/ledger";
import { Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { sgDate } from "@/lib/format";

const TASK_LABEL: Record<string, string> = {
  draft_from_chat: "Draft from chat", fit_check: "Would this work for me?", share_note: "Share note",
  compose_options: "Write options", refine_options: "Refine options", booking_review: "Booking review",
  limits_from_note: "Fill limits from my words",
};

/**
 * What left my device: every AI action on this browser, where it ran, and
 * the names of the fields sent (never their content). Kept only here, in this
 * browser's storage, and readable by nobody else.
 */
export default function PrivacyLedger() {
  const s = useStyles();
  const { t } = useTheme();
  const [entries] = useState<LedgerEntry[]>(() => readLedger().slice().reverse());
  const totals = ledgerTotals(entries);
  const share = totals.total ? Math.round((totals.onDevice / totals.total) * 100) : 0;

  return (
    <Screen>
      <ScrollView contentContainerStyle={s.content}>
        <Text style={s.sub}>Every AI action in this browser. Field names only: never what you wrote.</Text>

        <View style={s.stats}>
          <View style={[s.stat, { backgroundColor: t.greenSoft }]}>
            <Ionicons name="lock-closed" size={16} color={t.green} />
            <Text style={[s.number, { color: t.green }]}>{totals.onDevice}</Text>
            <Text style={s.statLabel}>On this device</Text>
          </View>
          <View style={[s.stat, { backgroundColor: t.blueSoft }]}>
            <Ionicons name="cloud-outline" size={16} color={t.blue} />
            <Text style={[s.number, { color: t.blue }]}>{totals.inCloud}</Text>
            <Text style={s.statLabel}>In the cloud</Text>
          </View>
          <View style={[s.stat, { backgroundColor: t.surfaceAlt }]}>
            <Ionicons name="hand-left-outline" size={16} color={t.muted} />
            <Text style={[s.number, { color: t.text }]}>{totals.manual}</Text>
            <Text style={s.statLabel}>Done by hand</Text>
          </View>
        </View>
        {totals.total > 0 && <Text style={s.sub}>{`${share}% of AI actions stayed on this device. ${totals.charsSent} characters went to the cloud in all.`}</Text>}

        {entries.length === 0 ? (
          <Text style={s.empty}>No AI actions yet. Try Draft from chat when you make a plan.</Text>
        ) : entries.map((e, i) => {
          const cloud = e.source === "in_cloud";
          const device = e.source === "on_device";
          return (
            <View key={`${e.at}-${i}`} style={s.row}>
              <View style={[s.badge, { backgroundColor: device ? t.greenSoft : cloud ? t.blueSoft : t.surfaceAlt }]}>
                <Ionicons name={device ? "lock-closed" : cloud ? "cloud-outline" : "hand-left-outline"} size={14} color={device ? t.green : cloud ? t.blue : t.muted} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.task}>{TASK_LABEL[e.task] ?? e.task}</Text>
                <Text style={s.meta}>
                  {device ? "On this device · nothing sent" : cloud ? `Cloud · sent ${e.fieldsSent.join(", ") || "public fields"} (${e.charsSent} characters)` : "Not run · you filled it in"}
                </Text>
              </View>
              <Text style={s.time}>{sgDate(e.at)}</Text>
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

const useStyles = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.md, maxWidth: 640, width: "100%", alignSelf: "center" },
  title: { ...type.title, color: t.text },
  sub: { ...type.small, color: t.muted },
  stats: { flexDirection: "row", gap: space.sm },
  stat: { flex: 1, borderRadius: radius.md, padding: space.md, gap: 2 },
  number: { ...type.display, fontSize: 28 },
  statLabel: { ...type.small, fontSize: 12.5, color: t.muted },
  empty: { ...type.body, color: t.muted, paddingVertical: space.xl, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: t.border },
  badge: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  task: { ...type.bodyMed, color: t.text },
  meta: { ...type.small, fontSize: 12.5, color: t.muted },
  time: { ...type.small, fontSize: 12, color: t.dim },
}));
