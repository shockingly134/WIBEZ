import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  COMMON_ACTIVITIES, OTHER_MAX, activityIcon, activityLabel, checkOtherActivity, isCommonActivity, resultsAnnouncement,
  searchActivities,
} from "@/lib/plan-activities";
import type { ComposerIssue, ComposerState } from "@/lib/plan-composer";
import { FieldError, useStacked, webKeys, type Register } from "./plan-composer-common";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/**
 * Step 1's "what": eight common activities as tiles, a "More" tile that opens a
 * searchable grouped list in place, and "Something else" for the member's own
 * words. Every choice is a radio in one group, so the tiles and the list read
 * as a single question; picking from the list closes it and shows the choice
 * as a selected tile.
 */
export function ActivityPicker({ state, issue, reg, onPick, onOther, onOtherText }: {
  state: ComposerState; issue: ComposerIssue | null; reg: Register;
  onPick: (activity: string) => void; onOther: () => void; onOtherText: (text: string) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const stacked = useStacked();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const otherInput = useRef<TextInput>(null);
  const focusOther = useRef(false);

  const chosen = state.activity;
  const other = state.activityMode === "other";
  // A choice outside the eight shows as one more tile, so it is visible once the list is closed.
  const extra = chosen !== null && !isCommonActivity(chosen) ? chosen : null;
  const tabbableTile = chosen !== null && isCommonActivity(chosen) ? COMMON_ACTIVITIES.findIndex((a) => a === chosen) : extra ? COMMON_ACTIVITIES.length : 0;

  const groups = searchActivities(query);
  const announcement = query.trim() === "" ? "" : resultsAnnouncement(query, groups);
  useEffect(() => {
    if (announcement === "" || Platform.OS !== "ios") return;
    // iOS does not read live regions; the others read the text below.
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(announcement), 600);
    return () => clearTimeout(timer);
  }, [announcement]);

  useEffect(() => {
    if (other && focusOther.current) { focusOther.current = false; otherInput.current?.focus(); }
  }, [other]);

  const pick = (value: string) => { onPick(value); setOpen(false); setQuery(""); };
  const pickOther = () => { focusOther.current = true; onOther(); setOpen(false); setQuery(""); };
  const check = checkOtherActivity(state.otherText);
  const inlineProblem = other && state.otherText.trim() !== "" && !check.ok && issue?.field !== "activity" ? check.message : null;

  return (
    <View>
      <View ref={reg("activity", "group") as never} accessibilityRole="radiogroup" accessibilityLabel="Activity" style={s.root} {...webKeys(true)}>
        <View style={s.grid}>
          {COMMON_ACTIVITIES.map((a, i) => (
            <Tile key={a} value={a} on={chosen === a && !other} tabbable={i === tabbableTile} stacked={stacked} onPress={() => pick(a)} />
          ))}
          {extra !== null && (
            <Tile value={extra} on tabbable={tabbableTile === COMMON_ACTIVITIES.length} stacked={stacked} onPress={() => undefined} />
          )}
        </View>

        <Touchable accessibilityLabel="More activities" expanded={open} haptic="light" surfaceFeedback
          onPress={() => setOpen((v) => !v)} style={s.more}>
          <View style={s.moreRow}>
            <View style={s.tileIcon}><Ionicons name="ellipsis-horizontal" size={22} color={t.muted} /></View>
            <Text style={s.tileLabel} numberOfLines={2}>More</Text>
            <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={t.violet} />
          </View>
        </Touchable>

        {open && (
          <View style={s.panel}>
            <TextInput
              value={query} onChangeText={setQuery} placeholder="Search activities" placeholderTextColor={t.dim}
              accessibilityLabel="Search activities" returnKeyType="search" autoCapitalize="none" autoCorrect={false}
              clearButtonMode="while-editing" style={s.input}
            />
            <Text accessibilityLiveRegion="polite" style={s.count}>{announcement}</Text>
            {groups.map((g) => (
              <View key={g.id} style={s.group}>
                <Text accessibilityRole="header" style={s.groupTitle}>{g.title}</Text>
                <View style={s.chips}>
                  {g.items.map((item) => (
                    <Pick key={item} value={item} on={chosen === item && !other} stacked={stacked} onPress={() => pick(item)} />
                  ))}
                </View>
              </View>
            ))}
            <View style={s.group}>
              <Text accessibilityRole="header" style={s.groupTitle}>Not here?</Text>
              <View style={s.chips}>
                <Touchable accessibilityRole="radio" checked={other} selected={other} accessibilityLabel="Something else" haptic="light"
                  {...(Platform.OS === "web" ? { focusable: false } : {})}
                  onPress={pickOther} style={[s.chip, other && s.chipOn, stacked && { alignSelf: "stretch" }]}>
                  <View style={s.chipRow}>
                    <Ionicons name="create-outline" size={18} color={other ? t.onViolet : t.muted} />
                    <Text style={[s.chipText, other && { color: t.onViolet }]}>Something else</Text>
                  </View>
                </Touchable>
              </View>
            </View>
          </View>
        )}

        {other && (
          <View style={s.otherField}>
            <Text style={s.label}>Your activity</Text>
            <TextInput
              ref={otherInput} value={state.otherText} onChangeText={onOtherText}
              placeholder="For example: padel" placeholderTextColor={t.dim} autoCapitalize="none"
              accessibilityLabel={`Your activity, ${OTHER_MAX} characters at most`} accessibilityHint="Type what you want to do"
              style={s.input}
            />
            {inlineProblem ? (
              <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={s.problem}>
                <Ionicons name="alert-circle" size={18} color={t.red} />
                <Text style={s.problemText}>{inlineProblem}</Text>
              </View>
            ) : (
              <Text style={s.hint}>2 to {OTHER_MAX} characters. It is shown in lower case.</Text>
            )}
          </View>
        )}
      </View>
      <FieldError issue={issue} field="activity" reg={reg} />
    </View>
  );
}

function Tile({ value, on, tabbable, stacked, onPress }: {
  value: string; on: boolean; tabbable: boolean; stacked: boolean; onPress: () => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <View style={stacked ? s.cellFull : s.cell}>
      <Touchable accessibilityRole="radio" checked={on} selected={on} accessibilityLabel={activityLabel(value)} haptic="light"
        {...(Platform.OS === "web" ? { focusable: tabbable } : {})}
        onPress={onPress} style={[s.tile, on && s.tileOn]}>
        <View style={[s.tileIcon, on && s.tileIconOn]}>
          <Ionicons name={activityIcon(value)} size={22} color={on ? t.onViolet : t.muted} />
        </View>
        <Text style={s.tileLabel} numberOfLines={2}>{activityLabel(value)}</Text>
      </Touchable>
    </View>
  );
}

function Pick({ value, on, stacked, onPress }: { value: string; on: boolean; stacked: boolean; onPress: () => void }) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <Touchable accessibilityRole="radio" checked={on} selected={on} accessibilityLabel={activityLabel(value)} haptic="light"
      {...(Platform.OS === "web" ? { focusable: false } : {})}
      onPress={onPress} style={[s.chip, on && s.chipOn, stacked && { alignSelf: "stretch" }]}>
      <View style={s.chipRow}>
        <Ionicons name={activityIcon(value)} size={18} color={on ? t.onViolet : t.muted} />
        <Text style={[s.chipText, on && { color: t.onViolet }]}>{activityLabel(value)}</Text>
      </View>
    </Touchable>
  );
}

const useStyles = makeStyles((t) => ({
  root: { gap: space.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cell: { width: "48.5%", flexGrow: 1 },
  cellFull: { width: "100%" },
  tile: {
    minHeight: 76, borderRadius: radius.md, borderWidth: 2, borderColor: t.border, backgroundColor: t.surface,
    flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm,
  },
  tileOn: { borderColor: t.violet, backgroundColor: t.violetSoft },
  tileIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: t.surfaceAlt },
  tileIconOn: { backgroundColor: t.violet },
  tileLabel: { ...type.bodyMed, color: t.text, flexShrink: 1, flexGrow: 1 },

  more: { borderRadius: radius.md, borderWidth: 2, borderColor: t.border, backgroundColor: t.surface, minHeight: 64, paddingHorizontal: space.md, paddingVertical: space.sm },
  moreRow: { flexDirection: "row", alignItems: "center", gap: space.md },

  panel: { gap: space.md, borderRadius: radius.md, backgroundColor: t.surfaceAlt, padding: space.md },
  input: {
    backgroundColor: t.surface, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 13,
    minHeight: 48, ...type.body, color: t.text,
  },
  count: { ...type.small, color: t.muted },
  group: { gap: space.sm },
  groupTitle: { ...type.micro, color: t.dim, textTransform: "uppercase" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: 48, paddingHorizontal: space.md, borderRadius: radius.pill, justifyContent: "center",
    backgroundColor: t.surface, borderWidth: 2, borderColor: "transparent",
  },
  chipOn: { backgroundColor: t.violet, borderColor: t.violet },
  chipRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  chipText: { ...type.smallMed, color: t.text },

  otherField: { gap: 0, marginTop: space.sm },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  hint: { ...type.small, color: t.muted, marginTop: space.sm },
  problem: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginTop: space.sm },
  problemText: { ...type.small, color: t.red, flex: 1 },
}));
