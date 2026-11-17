import { useState } from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { ordinal } from "@/lib/plan-composer";
import {
  CUSTOM_MAX, customFloor, customSlot, dayName, firstCustomMinutes, keyOfPick, dayKey, minutesOf, slotsForDay, stepCustom,
  type Slot, type Ymd,
} from "@/lib/plan-calendar";
import { useStacked } from "./plan-composer-common";
import { Button, Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/**
 * The times on one day, directly under the calendar: four presets as
 * checkboxes, any other time already picked that day, and "Other time" for a
 * start on the hour or half hour. A limit that stops a tap is said here, next
 * to the slots, not swallowed.
 */
export function DaySlots({ day, now, selected, notice, onToggle }: {
  day: Ymd; now: number; selected: readonly string[]; notice: string | null; onToggle: (id: string) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const stacked = useStacked();
  const [otherOpen, setOtherOpen] = useState(false);
  const floor = customFloor(day, now);
  const [minutes, setMinutes] = useState(() => firstCustomMinutes(day, now));

  const presets = slotsForDay(day, now);
  const presetIds = new Set(presets.map((p) => p.id));
  // Times picked on this day that are not a preset, in the order they were picked.
  const extras = selected
    .filter((id) => keyOfPick(id) === dayKey(day) && !presetIds.has(id))
    .map((id) => customSlot(day, minutesOf(id), now));

  const candidate = customSlot(day, Math.max(floor, minutes), now);
  const already = selected.includes(candidate.id);

  return (
    <View style={s.root}>
      <Text accessibilityRole="header" style={s.heading}>{dayName(day)}</Text>
      <View accessibilityLabel={`Times on ${dayName(day)}`} style={s.list}>
        {[...presets, ...extras].map((slot) => (
          <SlotRow key={slot.id} slot={slot} rank={selected.indexOf(slot.id)} onPress={() => onToggle(slot.id)} />
        ))}

        <Touchable accessibilityLabel="Other time" expanded={otherOpen} haptic="light" surfaceFeedback
          onPress={() => setOtherOpen((v) => !v)} style={s.otherToggle}>
          <View style={s.row}>
            <Ionicons name="time-outline" size={22} color={t.muted} />
            <Text style={s.slotText}>Other time</Text>
            <Ionicons name={otherOpen ? "chevron-up" : "chevron-down"} size={20} color={t.violet} />
          </View>
        </Touchable>

        {otherOpen && (
          <View style={s.other}>
            <Text style={s.hint}>Starts on the hour or half hour and runs two hours.</Text>
            <View style={[s.stepper, stacked && { flexWrap: "wrap" }]}>
              <Touchable accessibilityLabel="Start half an hour earlier" disabled={minutes <= floor} haptic="light"
                onPress={() => setMinutes(stepCustom(minutes, -1, floor))} style={s.stepBtn}>
                <Ionicons name="remove" size={24} color={t.text} />
              </Touchable>
              <Text accessibilityLiveRegion="polite" accessibilityLabel={`Start and end, ${candidate.range}`}
                style={s.time}>{candidate.range}</Text>
              <Touchable accessibilityLabel="Start half an hour later" disabled={minutes >= CUSTOM_MAX} haptic="light"
                onPress={() => setMinutes(stepCustom(minutes, 1, floor))} style={s.stepBtn}>
                <Ionicons name="add" size={24} color={t.text} />
              </Touchable>
            </View>
            <Button variant="secondary" full label={already ? "Already picked" : "Add this time"}
              disabled={already || candidate.past} onPress={() => onToggle(candidate.id)} />
          </View>
        )}
      </View>
      {notice && (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={s.note}>
          <Ionicons name="information-circle" size={18} color={t.amber} />
          <Text style={s.noteText}>{notice}</Text>
        </View>
      )}
    </View>
  );
}

function SlotRow({ slot, rank, onPress }: { slot: Slot; rank: number; onPress: () => void }) {
  const s = useStyles();
  const { t } = useTheme();
  const on = rank >= 0;
  const name = slot.name ?? "Other time";
  return (
    <Touchable accessibilityRole="checkbox" checked={on} selected={on} haptic="light" surfaceFeedback disabled={slot.past && !on}
      accessibilityLabel={`${name}, ${slot.range}`}
      accessibilityValue={{ text: on ? `${ordinal(rank + 1)} choice` : slot.past ? "Not available, the time has passed" : "Not selected" }}
      onPress={onPress} style={[s.option, on && s.optionOn]}>
      <View style={s.row}>
        <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? t.violet : t.muted} />
        <Text style={s.slotText}>
          {name} <Text style={s.range}>{slot.range}</Text>
        </Text>
        <Text aria-hidden importantForAccessibility="no-hide-descendants" selectable={false} style={s.rank}>
          {on ? ordinal(rank + 1) : ""}
        </Text>
      </View>
    </Touchable>
  );
}

const useStyles = makeStyles((t) => ({
  root: { gap: space.sm },
  heading: { ...type.heading, color: t.text },
  list: { gap: space.sm },
  option: { borderRadius: radius.md, borderWidth: 2, borderColor: t.border, backgroundColor: t.surface, minHeight: 56, justifyContent: "center", paddingHorizontal: space.md, paddingVertical: space.sm },
  optionOn: { borderColor: t.violet, backgroundColor: t.violetSoft },
  otherToggle: { borderRadius: radius.md, borderWidth: 2, borderColor: t.border, backgroundColor: t.surface, minHeight: 56, justifyContent: "center", paddingHorizontal: space.md, paddingVertical: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  slotText: { ...type.small, color: t.text, flex: 1 },
  range: { color: t.muted, fontVariant: ["tabular-nums"] },
  rank: { ...type.smallMed, color: t.violet, fontVariant: ["tabular-nums"], minWidth: 30, textAlign: "right" },
  other: { gap: space.md, borderRadius: radius.md, backgroundColor: t.surfaceAlt, padding: space.md },
  hint: { ...type.small, color: t.muted },
  stepper: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.lg },
  stepBtn: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: t.surface },
  time: { ...type.heading, color: t.text, minWidth: 150, textAlign: "center", fontVariant: ["tabular-nums"] },
  note: { flexDirection: "row", alignItems: "flex-start", gap: 6, borderRadius: radius.md, padding: space.md, backgroundColor: t.amberSoft },
  noteText: { ...type.small, color: t.amber, flex: 1 },
}));
