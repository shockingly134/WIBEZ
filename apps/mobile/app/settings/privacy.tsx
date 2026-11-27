import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ledgerTotals, readLedger, type LedgerEntry } from "@/ai/ledger";
import { Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { sgDate } from "@/lib/format";
import { PRIVACY_SECTIONS, activityLine, entryLine, type PrivacySection } from "@/lib/privacy-summary";

const TASK_LABEL: Record<string, string> = {
  draft_from_chat: "Draft from chat", fit_check: "Would this work for me?", share_note: "Share note",
  compose_options: "Write options", refine_options: "Refine options", booking_review: "Booking review",
  limits_from_note: "Fill limits from my words",
};

/**
 * What left my device. At the top, a plain-language summary of where each kind
 * of data goes (lib/privacy-summary.ts). Below it, every AI action on this
 * browser, where it ran, and the names of the fields sent (never their
 * content). The ledger is kept only here, in this browser's storage.
 */
export default function PrivacyLedger() {
  const s = useStyles();
  const { t } = useTheme();
  const [entries] = useState<LedgerEntry[]>(() => readLedger().slice().reverse());
  const totals = ledgerTotals(entries);
  const summary = activityLine(totals);

  return (
    <Screen>
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.sections}>
          {PRIVACY_SECTIONS.map((section) => <SummarySection key={section.key} section={section} />)}
        </View>

        <Text style={s.heading} accessibilityRole="header">Your AI activity</Text>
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
        {summary && <Text style={s.sub}>{summary}</Text>}

        {entries.length === 0 ? (
          <Text style={s.empty}>No AI actions yet. Try Draft from chat when you make a plan.</Text>
        ) : entries.map((e, i) => {
          const cloud = e.source === "in_cloud";
          // A failed cloud-capable call may have sent its input: shown as a warning, never as "nothing sent".
          const maybe = e.source === "unknown" && e.cloudAttempted === true;
          const device = e.source === "on_device" || (e.source === "unknown" && !maybe);
          return (
            <View key={`${e.at}-${i}`} style={s.row}>
              <View style={[s.badge, { backgroundColor: device ? t.greenSoft : cloud ? t.blueSoft : maybe ? t.amberSoft : t.surfaceAlt }]}>
                <Ionicons name={device ? "lock-closed" : cloud ? "cloud-outline" : maybe ? "alert-circle-outline" : "hand-left-outline"} size={14} color={device ? t.green : cloud ? t.blue : maybe ? t.amber : t.muted} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.task}>{TASK_LABEL[e.task] ?? e.task}</Text>
                <Text style={s.meta}>{entryLine(e)}</Text>
              </View>
              <Text style={s.time}>{sgDate(e.at)}</Text>
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

const SECTION_ICON: Record<PrivacySection["key"], keyof typeof Ionicons.glyphMap> = {
  device: "phone-portrait-outline", confirmed: "checkmark-circle-outline", choice: "hand-left-outline", saved: "server-outline",
};

function SummarySection({ section }: { section: PrivacySection }) {
  const s = useStyles();
  const { t } = useTheme();
  const tone = section.key === "device" ? { bg: t.greenSoft, ink: t.green } : section.key === "saved" ? { bg: t.surfaceAlt, ink: t.muted } : { bg: t.blueSoft, ink: t.blue };
  return (
    <View style={[s.section, { backgroundColor: tone.bg }]} accessible accessibilityLabel={`${section.title}. ${section.items.join(". ")}`}>
      <View style={s.sectionHead}>
        <Ionicons name={SECTION_ICON[section.key]} size={16} color={tone.ink} />
        <Text style={[s.sectionTitle, { color: t.text }]}>{section.title}</Text>
      </View>
      {section.items.map((item) => (
        <View key={item} style={s.item}>
          <Text style={[s.bullet, { color: tone.ink }]}>•</Text>
          <Text style={s.itemText}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  sections: { gap: space.sm },
  section: { borderRadius: radius.md, padding: space.md, gap: 6 },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  sectionTitle: { ...type.bodyMed },
  item: { flexDirection: "row", gap: 8, paddingLeft: 2 },
  bullet: { ...type.small, lineHeight: 20 },
  itemText: { ...type.small, color: t.text, flex: 1, lineHeight: 20 },
  heading: { ...type.bodyMed, color: t.text, marginTop: space.sm },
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
