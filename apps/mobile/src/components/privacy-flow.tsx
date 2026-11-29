import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { LedgerTotals } from "@/ai/ledger";
import { PRIVACY_BRANCHES, PRIVACY_NEVER, PRIVACY_PHONE, activityShares, type ActivityShare, type PrivacyBranch } from "@/lib/privacy-summary";
import { makeStyles, radius, space, type, useTheme } from "./theme";

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * The privacy diagram: the phone at the top, a rail running down from it, and
 * one branch per place data can go, each labelled with when it goes. Drawn
 * with plain views so it reflows on any width and reads in order for a screen
 * reader. The words come from lib/privacy-summary.ts, where tests pin them.
 */
export function PrivacyFlow() {
  const s = useStyles();
  const { t } = useTheme();
  const tones: Record<PrivacyBranch["key"], { ink: string; soft: string; icon: IconName }> = {
    confirmed: { ink: t.blue, soft: t.blueSoft, icon: "cloud-outline" },
    choice: { ink: t.violet, soft: t.violetSoft, icon: "hand-left-outline" },
    stored: { ink: t.muted, soft: t.surfaceAlt, icon: "server-outline" },
  };

  return (
    <View style={s.flow}>
      <View style={[s.node, { backgroundColor: t.greenSoft, borderColor: t.green }]}
        accessible accessibilityLabel={`${PRIVACY_PHONE.title}. ${PRIVACY_PHONE.note} ${PRIVACY_PHONE.items.join(". ")}`}>
        <View style={s.nodeHead}>
          <View style={[s.icon, { backgroundColor: t.surface }]}><Ionicons name="phone-portrait-outline" size={18} color={t.green} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.nodeTitle}>{PRIVACY_PHONE.title}</Text>
            <View style={s.lockLine}>
              <Ionicons name="lock-closed" size={12} color={t.green} />
              <Text style={[s.nodeDetail, { color: t.green }]}>{PRIVACY_PHONE.note}</Text>
            </View>
          </View>
        </View>
        {PRIVACY_PHONE.items.map((item) => <Item key={item} text={item} ink={t.green} />)}
      </View>

      {PRIVACY_BRANCHES.map((branch, i) => {
        const tone = tones[branch.key];
        const last = i === PRIVACY_BRANCHES.length - 1;
        return (
          <View key={branch.key} style={s.branch}>
            <View style={s.rail} importantForAccessibility="no-hide-descendants">
              <View style={[s.trunk, { backgroundColor: t.border }, last && { bottom: undefined, height: 29 }]} />
              <View style={[s.elbow, { backgroundColor: tone.ink }]} />
              <View style={s.arrow}><Ionicons name="caret-forward" size={12} color={tone.ink} /></View>
            </View>
            <View style={{ flex: 1, gap: 6, paddingTop: space.md }}>
              <View style={[s.when, { borderColor: tone.ink }]}>
                <Text style={[s.whenText, { color: tone.ink }]}>{branch.when}</Text>
              </View>
              <View style={[s.node, { backgroundColor: tone.soft, borderColor: "transparent" }]}
                accessible accessibilityLabel={`${branch.when}: to ${branch.to}, ${branch.toDetail}. ${branch.items.join(". ")}`}>
                <View style={s.nodeHead}>
                  <View style={[s.icon, { backgroundColor: t.surface }]}><Ionicons name={tone.icon} size={18} color={tone.ink} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.nodeTitle}>{branch.to}</Text>
                    <Text style={s.nodeDetail}>{branch.toDetail}</Text>
                  </View>
                </View>
                {branch.items.map((item) => <Item key={item} text={item} ink={tone.ink} />)}
              </View>
            </View>
          </View>
        );
      })}

      <View style={[s.node, s.never, { borderColor: t.red }]}
        accessible accessibilityLabel={`Never sent. ${PRIVACY_NEVER.join(". ")}`}>
        <View style={s.nodeHead}>
          <View style={[s.icon, { backgroundColor: t.redSoft }]}><Ionicons name="close-circle-outline" size={18} color={t.red} /></View>
          <Text style={[s.nodeTitle, { flex: 1 }]}>Never sent</Text>
        </View>
        {PRIVACY_NEVER.map((item) => (
          <View key={item} style={s.item}>
            <Ionicons name="close" size={14} color={t.red} style={{ marginTop: 3 }} />
            <Text style={s.itemText}>{item}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Item({ text, ink }: { text: string; ink: string }) {
  const s = useStyles();
  return (
    <View style={s.item}>
      <View style={[s.dot, { backgroundColor: ink }]} />
      <Text style={s.itemText}>{text}</Text>
    </View>
  );
}

/** Where this browser's AI actions ran, as one stacked bar with a legend. */
export function ActivityBar({ totals }: { totals: LedgerTotals }) {
  const s = useStyles();
  const { t } = useTheme();
  const shares = activityShares(totals);
  if (!shares.length) return null;
  const color: Record<ActivityShare["key"], string> = { device: t.green, cloud: t.blue, maybe: t.amber, manual: t.dim };
  return (
    <View style={{ gap: space.sm }} accessible
      accessibilityLabel={`Where your AI actions ran: ${shares.map((x) => `${x.label}, ${x.count}, ${x.percent} percent`).join("; ")}`}>
      <View style={[s.bar, { backgroundColor: t.surfaceAlt }]}>
        {shares.map((x) => <View key={x.key} style={{ flex: x.percent, backgroundColor: color[x.key] }} />)}
      </View>
      <View style={s.legend}>
        {shares.map((x) => (
          <View key={x.key} style={s.legendItem}>
            <View style={[s.swatch, { backgroundColor: color[x.key] }]} />
            <Text style={s.legendText}>{`${x.label} · ${x.count} (${x.percent}%)`}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const RAIL = 30;

const useStyles = makeStyles((t) => ({
  flow: { gap: 0 },
  node: { borderRadius: radius.md, padding: space.md, gap: 8, borderWidth: 1.5 },
  nodeHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
  icon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  nodeTitle: { ...type.bodyMed, color: t.text },
  nodeDetail: { ...type.small, fontSize: 13, color: t.muted },
  lockLine: { flexDirection: "row", alignItems: "center", gap: 4 },
  item: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 8 },
  itemText: { ...type.small, color: t.text, flex: 1, lineHeight: 21 },
  branch: { flexDirection: "row" },
  rail: { width: RAIL, position: "relative" },
  trunk: { position: "absolute", left: 13, top: 0, bottom: 0, width: 3, borderRadius: 2 },
  elbow: { position: "absolute", left: 13, top: 27, width: RAIL - 17, height: 3, borderRadius: 2 },
  arrow: { position: "absolute", left: RAIL - 8, top: 21 },
  when: { alignSelf: "flex-start", borderWidth: 1.5, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3, marginLeft: 6 },
  whenText: { ...type.smallMed, fontSize: 13 },
  never: { marginTop: space.lg, backgroundColor: t.surface },
  bar: { flexDirection: "row", height: 14, borderRadius: 7, overflow: "hidden" },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  legendText: { ...type.small, fontSize: 13, color: t.muted },
}));
