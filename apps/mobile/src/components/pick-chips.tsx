import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { pickChipLabel } from "@/lib/plan-composer";
import { MAX_WINDOWS } from "@/lib/plan-calendar";
import { useStacked } from "./plan-composer-common";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/**
 * The picked times, best first: "1st · Sat 21 Nov, 7pm–9pm". Order is the order
 * they were picked; removing one renumbers the rest. Each has its own
 * "Remove" button named in full.
 */
export function PickChips({ selected, onRemove }: { selected: readonly string[]; onRemove: (index: number) => void }) {
  const s = useStyles();
  const { t } = useTheme();
  const stacked = useStacked();
  return (
    <View style={s.root}>
      <Text accessibilityLiveRegion="polite" style={s.title}>
        {selected.length === 0 ? "Your times, best first" : `Your times, best first (${selected.length} of ${MAX_WINDOWS})`}
      </Text>
      {selected.length === 0 ? (
        <Text style={s.empty}>Pick a day, then a time. Nothing is shared until the last step.</Text>
      ) : (
        <View accessibilityRole="list" style={s.chips}>
          {selected.map((id, i) => {
            const label = pickChipLabel(i, id);
            return (
              <View key={id} accessibilityRole="none" style={[s.chip, stacked && { width: "100%" }]}>
                <Text style={s.chipText}>{label}</Text>
                <Touchable accessibilityLabel={`Remove ${label}`} haptic="light" onPress={() => onRemove(i)} style={s.remove}>
                  <Ionicons name="close" size={18} color={t.muted} />
                </Touchable>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  root: { gap: space.sm },
  title: { ...type.micro, color: t.dim, textTransform: "uppercase" },
  empty: { ...type.small, color: t.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 48, paddingLeft: space.md,
    borderRadius: radius.pill, backgroundColor: t.violetSoft, maxWidth: "100%",
  },
  chipText: { ...type.smallMed, color: t.text, flexShrink: 1, fontVariant: ["tabular-nums"] },
  remove: { alignItems: "center", justifyContent: "center" },
}));
