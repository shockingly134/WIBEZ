import { useRef } from "react";
import { PanResponder, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Touchable } from "./ui";
import { makeStyles, type, useTheme } from "./theme";

export function BudgetRange({ comfort, limit, onChange }: { comfort: number; limit: number; onChange: (comfort: number, limit: number) => void }) {
  const s = styles();
  const ceiling = Math.max(200, Math.ceil(limit / 50) * 50);
  return <View style={s.root}>
    <View style={s.summary}><Text style={s.currency}>SGD / person</Text><Text style={s.amount}>${comfort}<Text style={s.dash}> — </Text>${limit}</Text><Text style={s.caption}>Comfortable → maximum</Text></View>
    <AmountSlider label="Comfortable spend" value={comfort} max={ceiling} onChange={v => onChange(v, Math.max(limit, v))} />
    <AmountSlider label="Maximum spend" value={limit} max={ceiling} onChange={v => onChange(Math.min(comfort, v), v)} />
    <Text style={s.note}>Set either amount from $0 to ${ceiling}. Your maximum is a ceiling, never a target.</Text>
  </View>;
}
function AmountSlider({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (v: number) => void }) {
  const s = styles(), { t } = useTheme();
  const track = useRef<View>(null), bounds = useRef({ left: 0, width: 1 });
  const latest = useRef({ value, max, onChange }); latest.current = { value, max, onChange };
  const update = (pageX: number) => { const { max, onChange } = latest.current; onChange(Math.max(0, Math.min(max, Math.round(((pageX - bounds.current.left) / bounds.current.width * max) / 5) * 5))); };
  const pan = useRef(PanResponder.create({ onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: e => { const x = e.nativeEvent.pageX; track.current?.measureInWindow((left, _y, width) => { bounds.current = { left, width }; update(x); }); },
    onPanResponderMove: (_e, g) => update(g.moveX),
  })).current;
  return <View style={s.slider}>
    <View style={s.row}><Text style={s.label}>{label}</Text><Text style={s.value}>${value}</Text></View>
    <View style={s.row}>
      <Touchable accessibilityLabel={`Decrease ${label}`} onPress={() => onChange(Math.max(0, value - 5))} style={s.adjust}><Ionicons name="remove" size={20} color={t.violet} /></Touchable>
      <View ref={track} {...pan.panHandlers} accessibilityRole="adjustable" accessibilityLabel={label} accessibilityValue={{ min: 0, max, now: value, text: `${value} Singapore dollars` }} accessibilityActions={[{ name: "increment" }, { name: "decrement" }]} onAccessibilityAction={e => onChange(Math.max(0, Math.min(max, value + (e.nativeEvent.actionName === "increment" ? 5 : -5))))} style={s.trackTouch}>
        <View style={s.track}><View style={[s.fill, { width: `${value / max * 100}%` }]} /></View>
        <View pointerEvents="none" style={[s.thumb, { left: `${value / max * 100}%` }]}><View style={s.thumbDot} /></View>
      </View>
      <Touchable accessibilityLabel={`Increase ${label}`} onPress={() => onChange(Math.min(max, value + 5))} style={s.adjust}><Ionicons name="add" size={20} color={t.violet} /></Touchable>
    </View>
    <View style={s.scale}><Text style={s.note}>$0</Text><Text style={s.note}>${max}</Text></View>
  </View>;
}
const styles = makeStyles(t => ({
  root: { gap: 24 }, summary: { paddingVertical: 24, alignItems: "center", gap: 10, backgroundColor: t.violetSoft, borderRadius: 24 },
  currency: { ...type.smallMed, color: t.violet }, amount: { fontSize: 48, fontWeight: "600", letterSpacing: -1.5, color: t.text, fontVariant: ["tabular-nums"] }, dash: { color: t.violet }, caption: { ...type.small, color: t.muted },
  slider: { gap: 4 }, row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }, label: { ...type.bodyMed, color: t.text }, value: { ...type.heading, color: t.violet, fontVariant: ["tabular-nums"] },
  trackTouch: { flex: 1, height: 48, justifyContent: "center" }, track: { height: 6, backgroundColor: t.border, borderRadius: 3, overflow: "hidden" }, fill: { height: 6, backgroundColor: t.violet }, thumb: { position: "absolute", marginLeft: -16, width: 32, height: 32, borderRadius: 16, backgroundColor: t.violet, alignItems: "center", justifyContent: "center" }, thumbDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: t.onViolet }, adjust: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: t.surfaceAlt }, scale: { flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 60 }, note: { ...type.small, color: t.muted, lineHeight: 20 },
}));
