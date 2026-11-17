import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useReducedMotion } from "@/lib/motion";
import {
  MAX_PER_DAY, WEEK_HEADERS, buildMonth, dayLabel, dayOf, firstOpenDayIn, hitSlopFor, moveDay,
  parseDayKey, shiftMonth, type CalendarDay, type DayKey,
} from "@/lib/plan-calendar";
import type { Register } from "./plan-composer-common";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

const MONTH_MS = 220;
/** react-native-web passes `role` through; the Role type has no "gridcell", which the browser grid pattern needs. */
const GRIDCELL = { role: "gridcell" } as object;

/**
 * A month at a time, Monday first, from today to eight weeks ahead. A day with
 * picks carries one dot per pick; a day that cannot be picked is dimmed and
 * says so to a screen reader. In the browser the arrow keys move between days
 * and Enter or Space opens one. Month changes slide briefly, and not at all
 * under Reduce Motion.
 */
export function CalendarGrid({ now, picks, openDay, onOpenDay, reg }: {
  now: number;
  /** How many times are picked on each day. */
  picks: Record<DayKey, number>;
  openDay: DayKey | null;
  onOpenDay: (key: DayKey) => void;
  reg: Register;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const reduced = useReducedMotion();
  const { fontScale } = useWindowDimensions();

  const [shown, setShown] = useState(() => {
    const start = openDay ? parseDayKey(openDay) : dayOf(now);
    return { year: start.year, month: start.month };
  });
  const [direction, setDirection] = useState<1 | -1>(1);
  const [restKey, setRestKey] = useState<DayKey | null>(openDay);
  const [columnWidth, setColumnWidth] = useState(48);
  const pendingFocus = useRef<DayKey | null>(null);

  const month = buildMonth(shown.year, shown.month, now);
  // Keyboard focus rests on one day: the last one visited, else the first that can be picked in this month.
  const inMonth = (key: DayKey | null) => key !== null && month.weeks.some((w) => w.some((d) => d?.key === key && d.state === "open"));
  const resting = inMonth(restKey) ? restKey : inMonth(openDay) ? openDay : firstOpenDayIn(month);

  const go = (delta: 1 | -1) => {
    const next = shiftMonth(shown, delta, now);
    if (next.year === shown.year && next.month === shown.month) return;
    setDirection(delta);
    setShown(next);
  };

  // Slide the days in the direction of travel; the title and arrows stay put.
  const progress = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  const label = month.title;
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(label);
    if (reduced) { progress.setValue(1); return; }
    progress.setValue(0);
    const animation = Animated.timing(progress, { toValue: 1, duration: MONTH_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [label, reduced, progress]);

  // After a keyboard move that crossed into another month, focus the day once it exists.
  useEffect(() => {
    const key = pendingFocus.current;
    if (!key || Platform.OS !== "web") return;
    pendingFocus.current = null;
    document.getElementById(dayId(key))?.focus();
  });

  const onKeyDown = (e: { key: string; preventDefault: () => void }) => {
    const delta = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" ? -7 : e.key === "ArrowDown" ? 7 : 0;
    if (!delta || !resting) return;
    e.preventDefault();
    const to = moveDay(restKey && inMonth(restKey) ? restKey : resting, delta, now) ?? null;
    if (!to) return;
    const target = parseDayKey(to);
    pendingFocus.current = to;
    setRestKey(to);
    if (target.year !== shown.year || target.month !== shown.month) {
      setDirection(delta > 0 ? 1 : -1);
      setShown({ year: target.year, month: target.month });
    } else {
      document.getElementById(dayId(to))?.focus();
    }
  };

  const slop = hitSlopFor(columnWidth);
  const cellMin = Math.max(48, Math.ceil(16 * 1.25 * fontScale) + 22);

  return (
    <View ref={reg("windows", "group") as never} style={s.root}>
      <View style={s.head}>
        <Touchable accessibilityLabel="Previous month" disabled={!month.hasPrev} haptic="light" onPress={() => go(-1)} style={s.arrow}>
          <Ionicons name="chevron-back" size={22} color={t.violet} />
        </Touchable>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={s.title}>{month.title}</Text>
        <Touchable accessibilityLabel="Next month" disabled={!month.hasNext} haptic="light" onPress={() => go(1)} style={s.arrow}>
          <Ionicons name="chevron-forward" size={22} color={t.violet} />
        </Touchable>
      </View>

      <View role="grid" aria-label={`${month.title}, times to pick`} onLayout={(e) => setColumnWidth(e.nativeEvent.layout.width / 7)}
        {...(Platform.OS === "web" ? { onKeyDown } : {})}>
        <View role="row" style={s.row}>
          {WEEK_HEADERS.map((h) => (
            <View key={h.full} role="columnheader" accessibilityLabel={h.full} style={s.headCell}>
              <Text aria-hidden style={s.weekday}>{h.short}</Text>
            </View>
          ))}
        </View>
        <Animated.View style={{
          opacity: progress,
          transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [reduced ? 0 : 24 * direction, 0] }) }],
        }}>
          {month.weeks.map((week, wi) => (
            <View key={wi} role="row" style={s.row}>
              {week.map((day, di) => (
                <View key={di} {...GRIDCELL} style={s.cell}>
                  {day && (
                    <DayCell day={day} count={picks[day.key] ?? 0} on={openDay === day.key} minHeight={cellMin} slop={slop}
                      rests={day.key === resting} onFocus={() => setRestKey(day.key)} onPress={() => onOpenDay(day.key)} />
                  )}
                </View>
              ))}
            </View>
          ))}
        </Animated.View>
      </View>
    </View>
  );
}

const dayId = (key: DayKey) => `cal-day-${key}`;

function DayCell({ day, count, on, minHeight, slop, rests, onFocus, onPress }: {
  day: CalendarDay; count: number; on: boolean; minHeight: number; slop: number; rests: boolean;
  onFocus: () => void; onPress: () => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const [focused, setFocused] = useState(false);
  const open = day.state === "open";
  const dots = Math.min(count, MAX_PER_DAY);
  return (
    <Pressable
      nativeID={dayId(day.key)} accessibilityRole="button" accessibilityLabel={dayLabel(day, count)}
      accessibilityState={{ disabled: !open, selected: on }}
      disabled={!open} hitSlop={{ left: slop, right: slop }}
      {...(Platform.OS === "web" ? { focusable: open && rests, tabIndex: open && rests ? 0 : -1 } : {})}
      onFocus={() => { setFocused(true); onFocus(); }} onBlur={() => setFocused(false)}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        s.day, { minHeight },
        open && (pressed || hovered) && !on && { backgroundColor: t.violetSoft },
        focused && { outlineColor: t.focus, outlineWidth: 2, outlineStyle: "solid", outlineOffset: -2 },
      ]}>
      <View style={[s.number, on && { backgroundColor: t.violet }, day.isToday && !on && { borderWidth: 2, borderColor: t.violet }]}>
        <Text style={[s.numberText, !open && { color: t.dim, opacity: 0.55 }, on && { color: t.onViolet }]}>{day.day}</Text>
        <View style={s.dots}>
          {Array.from({ length: dots }, (_, i) => <View key={i} style={[s.dot, { backgroundColor: on ? t.onViolet : t.violet }]} />)}
        </View>
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((t) => ({
  root: { gap: space.sm },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { ...type.heading, color: t.text, flexShrink: 1, textAlign: "center" },
  arrow: { alignItems: "center" },
  row: { flexDirection: "row" },
  headCell: { flex: 1, alignItems: "center", paddingVertical: space.xs },
  weekday: { ...type.micro, color: t.dim },
  cell: { flex: 1 },
  day: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: radius.md },
  number: { minWidth: 40, minHeight: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", paddingHorizontal: 4, paddingVertical: 2 },
  numberText: { ...type.smallMed, color: t.text, fontVariant: ["tabular-nums"] },
  dots: { flexDirection: "row", gap: 3, height: 5, marginTop: 1 },
  dot: { width: 5, height: 5, borderRadius: 3 },
}));
