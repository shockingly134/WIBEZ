import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, Text, View } from "react-native";
import Svg, { Circle, G, Path, Text as SvgText } from "react-native-svg";
import { Ionicons } from "@expo/vector-icons";
import type { HomeRegion } from "@wibez/core";
import { useReducedMotion } from "@/lib/motion";
import { REGION_ORDER, regionLabel } from "@/lib/onboarding";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme, type Palette } from "./theme";

type Hue = "violet" | "blue" | "green" | "brand" | "amber";
const hueOf = (t: Palette, h: Hue) => ({
  violet: { soft: t.violetSoft, ink: t.violet },
  blue: { soft: t.blueSoft, ink: t.blue },
  green: { soft: t.greenSoft, ink: t.green },
  brand: { soft: t.brandSoft, ink: t.brand },
  amber: { soft: t.amberSoft, ink: t.amber },
}[h]);

// Geographic planning-region overview. District choices stay explicit below it.
const regions = require("@/data/singapore-regions.json") as { name: string; path: string }[];
const positions: Record<string, [number, number]> = { West: [96, 107], North: [170, 57], "North-East": [223, 92], East: [267, 116], Central: [197, 147] };
export function SingaporeMap({ value, onChange }: { value: HomeRegion | null; onChange: (r: HomeRegion) => void }) {
  const s = useStyles(), { t } = useTheme();
  const fills = [t.blueSoft, t.greenSoft, t.violetSoft, t.amberSoft, t.brandSoft];
  return <View style={s.mapCard}>
    <View style={[s.sea, { aspectRatio: 420 / 250 }]}>
      <Svg viewBox="0 0 420 250" width="100%" height="100%" accessibilityLabel="Singapore planning region overview">
        {regions.map((r, i) => <Path key={r.name} d={r.path} fill={fills[i]} stroke={t.surface} strokeWidth={1.4} />)}
        {regions.flatMap(r => (r.name === "North-East" ? ["North", "East"] : [r.name]).map((line, i, lines) => (
          <SvgText key={`${r.name}-${i}`} x={positions[r.name]?.[0]} y={positions[r.name]![1] + (i - (lines.length - 1) / 2) * 13} textAnchor="middle" alignmentBaseline="middle" fontFamily="-apple-system, system-ui, sans-serif" fontSize={12} fontWeight="700" fill={t.text}>{line}</SvgText>
        )))}
      </Svg>
    </View>
    <Text style={{ ...type.micro, color: t.muted }}>Singapore planning regions · URA 2019</Text>
    <Text style={{ ...type.bodyMed, color: t.text, marginTop: 8 }}>Choose your home district</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel="Your district" style={s.regionRow}>
      {REGION_ORDER.map(r => <Touchable key={r} accessibilityRole="radio" checked={r === value} selected={r === value} accessibilityLabel={regionLabel(r)} onPress={() => onChange(r)} style={[s.regionChip, r === value && s.regionChipOn]}><Text style={[s.regionChipText, r === value && { color: t.onViolet }]}>{regionLabel(r)}</Text></Touchable>)}
    </View>
  </View>;
}

// ── cards ────────────────────────────────────────────────────────────────────

/** A raised answer card: white at rest, sun yellow with an ink edge when picked. */
export function ChoiceTile({ title, hint, icon, hue, on, multi, onPress }: {
  title: string; hint?: string; icon: string; hue: Hue; on: boolean; multi: boolean; onPress: () => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const h = hueOf(t, hue);
  const reduced = useReducedMotion();
  const settle = useRef(new Animated.Value(on ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { settle.setValue(on ? 1 : 0); return; }
    Animated.spring(settle, { toValue: on ? 1 : 0, friction: 6, tension: 160, useNativeDriver: true }).start();
  }, [on, reduced, settle]);
  return (
    <View style={s.tileCell}>
    <Touchable accessibilityRole={multi ? "checkbox" : "radio"} checked={on} selected={on} haptic="light" accessibilityLabel={hint ? `${title}. ${hint}` : title}
      onPress={onPress} style={[s.tile, on && s.tileOn]}>
      {on && multi && <View style={s.tick}><Ionicons name="checkmark" size={13} color={t.onViolet} /></View>}
      <Animated.View style={[s.tileIcon, { backgroundColor: h.soft, transform: [{ scale: settle.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }, { rotate: settle.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-8deg"] }) }] }]}>
        <Ionicons name={icon as never} size={24} color={h.ink} />
      </Animated.View>
      <Text style={[s.tileTitle, on && { color: t.violet }]}>{title}</Text>
      {hint ? <Text style={[s.tileHint, on && { color: t.violet }]}>{hint}</Text> : null}
    </Touchable>
    </View>
  );
}

/** A spend band: the band, a local example, and 1 to 4 coins for the price level. */
export function PriceTag({ title, hint, coins, on, onPress }: { title: string; hint: string; coins: number; on: boolean; onPress: () => void }) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <Touchable accessibilityRole="radio" checked={on} selected={on} haptic="light" accessibilityLabel={`${title}, ${hint}`}
      onPress={onPress} style={[s.tag, on && s.tileOn]}>
      <View style={{ flex: 1 }}>
        <Text style={[s.tagTitle, on && { color: t.violet }]}>{title}</Text>
        {hint ? <Text style={[s.tileHint, on && { color: t.violet }]}>{hint}</Text> : null}
      </View>
      <View style={s.coins} accessibilityElementsHidden>
        {[1, 2, 3, 4].map((i) => <View key={i} style={[s.coin, i <= coins && { backgroundColor: t.brand }]} />)}
      </View>
    </Touchable>
  );
}

/** A switch row in the same card language. */
export function ToggleRow({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <Touchable accessibilityRole="switch" checked={on} haptic="light" accessibilityLabel={label} onPress={onPress} style={s.toggleRow}>
      <Text style={s.toggleLabel}>{label}</Text>
      <View style={[s.track, on && { backgroundColor: t.violet }]}>
        <View style={[s.knob, on && { transform: [{ translateX: 18 }] }]} />
      </View>
    </Touchable>
  );
}

export function PrivateNote({ children }: { children: ReactNode }) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <View style={s.lockRow}>
      <Ionicons name="lock-closed" size={13} color={t.violet} />
      <Text style={s.lockText}>{children}</Text>
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  mapCard: { gap: space.sm },
  sea: { width: "100%", aspectRatio: 220 / 122, borderRadius: radius.lg, backgroundColor: t.blueSoft, padding: 6, overflow: "hidden" },
  pinWrap: { position: "absolute", marginLeft: -7, marginTop: -26 },
  regionRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, justifyContent: "center" },
  regionChip: { minHeight: 44, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center" },
  regionChipOn: { backgroundColor: t.violet },
  regionChipText: { ...type.smallMed, fontSize: 12.5, color: t.text },

  tile: {
    width: "100%", minHeight: 112, padding: 18, gap: 12, borderRadius: 16,
    backgroundColor: t.surface, borderWidth: 1.5, borderColor: t.border, borderBottomWidth: 1.5,
  },
  tileCell: { width: "48.6%" },
  tileOn: { backgroundColor: t.violetSoft, borderColor: t.violet, borderBottomWidth: 1.5 },
  tick: { position: "absolute", top: 10, right: 10, width: 22, height: 22, borderRadius: 11, backgroundColor: t.violet, alignItems: "center", justifyContent: "center" },
  tileIcon: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tileTitle: { ...type.bodyMed, color: t.text },
  tileHint: { ...type.small, fontSize: 12.5, color: t.muted },

  tag: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, minHeight: 60, borderRadius: radius.md, backgroundColor: t.surface, borderWidth: 1.5, borderColor: t.border },
  tagTitle: { ...type.bodyMed, color: t.text },
  coins: { flexDirection: "row", gap: 3 },
  coin: { width: 9, height: 9, borderRadius: 5, backgroundColor: t.border },

  toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: t.surfaceAlt },
  toggleLabel: { ...type.bodyMed, color: t.text },
  track: { width: 44, height: 26, borderRadius: 13, backgroundColor: t.border, padding: 3 },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: t.surface },

  lockRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  lockText: { ...type.small, fontSize: 12.5, color: t.violet },
}));
