import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Text, TextInput, View, findNodeHandle, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useReducedMotion } from "@/lib/motion";
import {
  ACTIVITIES, BUDGET_CHIPS, MAX_HEADCOUNT, MAX_WINDOWS, MIN_HEADCOUNT, TITLE_MAX, activityLabel, moneyShort,
  optionLabel, ordinal, stepHeadcount, suggestTitle, type BudgetChoice, type ComposerField, type ComposerIssue,
  type ComposerState, type ComposerStep, type WindowOption,
} from "@/lib/plan-composer";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

/** Large text collapses grids to one column, the same threshold the plan card uses. */
export const useStacked = () => useWindowDimensions().fontScale >= 1.4;

type Icon = keyof typeof Ionicons.glyphMap;
const ACTIVITY_ICONS: Record<(typeof ACTIVITIES)[number], Icon> = {
  badminton: "tennisball-outline", bowling: "bowling-ball-outline", karaoke: "mic-outline", dining: "restaurant-outline",
  bouldering: "trail-sign-outline", futsal: "football-outline", "board games": "dice-outline", kayaking: "boat-outline",
};

/** Where each field's focus target lives: the control group (web) and its message (screen readers). */
export type Register = (field: ComposerField, kind: "group" | "error") => (node: unknown) => void;

/** Moves focus to a field: its first control in the browser, its message to a screen reader. */
export function focusField(nodes: Partial<Record<ComposerField, { group?: unknown; error?: unknown }>>, field: ComposerField) {
  const target = nodes[field];
  if (!target) return;
  if (Platform.OS === "web") {
    const root = target.group as HTMLElement | undefined;
    const control = root?.matches?.("input,textarea,button,[tabindex]") ? root
      : root?.querySelector?.<HTMLElement>('[role="radio"],[role="checkbox"],input,button,[tabindex="0"]');
    control?.focus?.();
  } else if (target.error) {
    const handle = findNodeHandle(target.error as never);
    if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
  }
}

/** Arrow keys move between the options of a radio group in the browser; Space or Enter picks. */
const arrowKeys = (e: { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void }) => {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  const group = e.currentTarget as HTMLElement;
  const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
  const at = radios.findIndex((r) => r === e.target || r.contains(e.target as Node));
  if (at < 0 || radios.length === 0) return;
  e.preventDefault();
  radios[(at + step + radios.length) % radios.length]!.focus();
};
const webKeys = (on: boolean) => (Platform.OS === "web" && on ? { onKeyDown: arrowKeys } : {});

function FieldError({ issue, field, reg }: { issue: ComposerIssue | null; field: ComposerField; reg: Register }) {
  const s = useStyles();
  const { t } = useTheme();
  if (!issue || issue.field !== field) return null;
  return (
    <View ref={reg(field, "error") as never} accessible accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.error}>
      <Ionicons name="alert-circle" size={18} color={t.red} />
      <Text style={s.errorText}>{issue.message}</Text>
    </View>
  );
}

/* ── Step indicator ───────────────────────────────────────────────────────── */

const STEP_NAMES = ["What", "When", "Details"] as const;

export function StepIndicator({ step }: { step: ComposerStep }) {
  const s = useStyles();
  return (
    <View accessible accessibilityLabel={`Step ${step} of 3, ${STEP_NAMES[step - 1]}`} accessibilityRole="progressbar"
      accessibilityValue={{ min: 1, max: 3, now: step, text: `Step ${step} of 3` }} style={s.steps}>
      {STEP_NAMES.map((name, i) => <StepMark key={name} index={i + 1} name={name} step={step} />)}
    </View>
  );
}

function StepMark({ index, name, step }: { index: number; name: string; step: ComposerStep }) {
  const s = useStyles();
  const reduced = useReducedMotion();
  const filled = index <= step;
  const fill = useRef(new Animated.Value(filled ? 1 : 0)).current;
  const { t } = useTheme();
  useEffect(() => {
    if (reduced) { fill.setValue(filled ? 1 : 0); return; }
    const animation = Animated.timing(fill, { toValue: filled ? 1 : 0, duration: 180, easing: Easing.out(Easing.exp), useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [filled, reduced, fill]);
  return (
    <View aria-hidden importantForAccessibility="no-hide-descendants" style={s.stepMark}>
      <View style={s.stepTrack}>
        <Animated.View style={[s.stepFill, { backgroundColor: t.violet, width: fill.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]} />
      </View>
      <Text style={[s.stepName, index === step && s.stepNameOn]}>{index}. {name}</Text>
    </View>
  );
}

/* ── Step 1: what ─────────────────────────────────────────────────────────── */

export function StepWhat({ state, issue, reg, onActivity, onName, onSubmit }: {
  state: ComposerState; issue: ComposerIssue | null; reg: Register;
  onActivity: (a: string) => void; onName: (text: string) => void; onSubmit: () => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const stacked = useStacked();
  const tabbable = Math.max(0, ACTIVITIES.findIndex((a) => a === state.activity));
  return (
    <View style={s.stepBody}>
      <Text accessibilityRole="header" style={s.question}>What are you up for?</Text>
      <View ref={reg("activity", "group") as never} accessibilityRole="radiogroup" accessibilityLabel="Activity" style={s.grid}
        {...webKeys(true)}>
        {ACTIVITIES.map((a, i) => {
          const on = state.activity === a;
          return (
            <View key={a} style={stacked ? s.cellFull : s.cell}>
              <Touchable accessibilityRole="radio" checked={on} selected={on} accessibilityLabel={activityLabel(a)} haptic="light"
                {...(Platform.OS === "web" ? { focusable: i === tabbable } : {})}
                onPress={() => onActivity(a)} style={[s.tile, on && s.tileOn]}>
                <View style={[s.tileIcon, on && s.tileIconOn]}>
                  <Ionicons name={ACTIVITY_ICONS[a]} size={22} color={on ? t.onViolet : t.muted} />
                </View>
                <Text style={s.tileLabel} numberOfLines={2}>{activityLabel(a)}</Text>
              </Touchable>
            </View>
          );
        })}
      </View>
      <FieldError issue={issue} field="activity" reg={reg} />

      <View style={s.field}>
        <Text style={s.label}>Call it something (optional)</Text>
        <TextInput
          ref={reg("name", "group") as never}
          value={state.name ?? suggestTitle(state.activity)} onChangeText={onName}
          placeholder={suggestTitle(state.activity) || "Badminton with the group"} placeholderTextColor={t.dim}
          accessibilityLabel="Plan name, optional" returnKeyType="next" onSubmitEditing={onSubmit}
          style={s.input} maxLength={TITLE_MAX}
        />
        <FieldError issue={issue} field="name" reg={reg} />
      </View>
    </View>
  );
}

/* ── Step 2: when ─────────────────────────────────────────────────────────── */

export function StepWhen({ options, selected, issue, reg, limitMessage, onToggle }: {
  options: WindowOption[]; selected: string[]; issue: ComposerIssue | null; reg: Register;
  limitMessage: string | null; onToggle: (id: string) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const full = selected.length >= MAX_WINDOWS;
  return (
    <View style={s.stepBody}>
      <Text accessibilityRole="header" style={s.question}>When could you go?</Text>
      <Text style={s.hint}>
        Tap in the order you would prefer. Pick up to {MAX_WINDOWS}. Singapore time, two hours each.
      </Text>
      <View ref={reg("windows", "group") as never} accessibilityLabel="Suggested times" style={s.list}>
        {options.map((o) => {
          const rank = selected.indexOf(o.id);
          const on = rank >= 0;
          const label = optionLabel(o);
          return (
            <Touchable key={o.id} accessibilityRole="checkbox" checked={on} selected={on} haptic="light" surfaceFeedback
              accessibilityLabel={label}
              accessibilityValue={{ text: on ? `${ordinal(rank + 1)} choice` : full ? "Not selected, limit reached" : "Not selected" }}
              onPress={() => onToggle(o.id)} style={[s.option, on && s.optionOn]}>
              <View style={s.optionRow}>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={on ? t.violet : t.muted} />
                <Text style={[s.optionText, !on && full && { color: t.dim }]} numberOfLines={1}>{label}</Text>
                <Text aria-hidden importantForAccessibility="no-hide-descendants" selectable={false} style={s.rank}>
                  {on ? ordinal(rank + 1) : ""}
                </Text>
              </View>
            </Touchable>
          );
        })}
      </View>
      <FieldError issue={issue} field="windows" reg={reg} />
      {limitMessage && !(issue?.field === "windows") && (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={s.note}>
          <Ionicons name="information-circle" size={18} color={t.amber} />
          <Text style={s.noteText}>{limitMessage}</Text>
        </View>
      )}
    </View>
  );
}

/* ── Step 3: details ──────────────────────────────────────────────────────── */

export function StepDetails({ state, issue, reg, onHeadcount, onBudget, onBooking }: {
  state: ComposerState; issue: ComposerIssue | null; reg: Register;
  onHeadcount: (n: number) => void; onBudget: (b: BudgetChoice) => void; onBooking: (needs: boolean) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const stacked = useStacked();
  const bookingOn = (needs: boolean) => state.needsBooking === needs;
  const otherOn = state.budget.kind === "other";
  const announced = useRef(state.headcount);
  useEffect(() => {
    if (announced.current === state.headcount) return;
    announced.current = state.headcount;
    // Browsers and Android read the live region; iOS needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(`${state.headcount} ${state.headcount === 1 ? "person" : "people"}`);
  }, [state.headcount]);
  const chipItems = [
    ...BUDGET_CHIPS.map((cents) => ({
      label: moneyShort(cents), on: state.budget.kind === "chip" && state.budget.cents === cents,
      press: () => onBudget({ kind: "chip", cents }),
    })),
    { label: "Other", on: otherOn, press: () => onBudget({ kind: "other", text: state.budget.kind === "other" ? state.budget.text : "" }) },
  ];
  const bookingOptions = [
    { needs: true, title: "We need it booked", line: "We find options and send a quote. Nothing is booked until it is confirmed." },
    { needs: false, title: "We'll sort it ourselves", line: "A picnic, a run, someone's place. It stays free and we stay out of the way." },
  ];
  return (
    <View style={s.stepBody}>
      <Text accessibilityRole="header" style={s.question}>A few details</Text>

      <View ref={reg("headcount", "group") as never} style={s.field}>
        <Text style={s.label}>How many of you</Text>
        <View style={s.stepper}>
          <Touchable accessibilityLabel="Fewer people" disabled={state.headcount <= MIN_HEADCOUNT} haptic="light"
            onPress={() => onHeadcount(stepHeadcount(state.headcount, -1))} style={s.stepperBtn}>
            <Ionicons name="remove" size={24} color={t.text} />
          </Touchable>
          <Text accessibilityLiveRegion="polite" accessibilityLabel={`${state.headcount} ${state.headcount === 1 ? "person" : "people"}`}
            style={s.count}>{state.headcount}</Text>
          <Touchable accessibilityLabel="More people" disabled={state.headcount >= MAX_HEADCOUNT} haptic="light"
            onPress={() => onHeadcount(stepHeadcount(state.headcount, 1))} style={s.stepperBtn}>
            <Ionicons name="add" size={24} color={t.text} />
          </Touchable>
        </View>
        <FieldError issue={issue} field="headcount" reg={reg} />
      </View>

      <View style={s.field}>
        <Text style={s.label}>Do you need it booked?</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="Booking" style={s.list} {...webKeys(true)}>
          {bookingOptions.map((o, i) => (
            <Touchable key={o.title} accessibilityRole="radio" checked={bookingOn(o.needs)} selected={bookingOn(o.needs)}
              accessibilityLabel={`${o.title}. ${o.line}`} haptic="light"
              {...(Platform.OS === "web" ? { focusable: (state.needsBooking ? 0 : 1) === i } : {})}
              onPress={() => onBooking(o.needs)} style={[s.choice, bookingOn(o.needs) && s.choiceOn]}>
              <View style={s.choiceRow}>
                <Ionicons name={bookingOn(o.needs) ? "radio-button-on" : "radio-button-off"} size={22}
                  color={bookingOn(o.needs) ? t.violet : t.muted} />
                <View style={s.choiceBody}>
                  <Text style={s.choiceTitle}>{o.title}</Text>
                  <Text style={s.choiceLine}>{o.line}</Text>
                </View>
              </View>
            </Touchable>
          ))}
        </View>
      </View>

      {state.needsBooking && (
        <View ref={reg("budget", "group") as never} style={s.field}>
          <Text style={s.label}>Most you would pay each</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="Budget per person" style={s.chips} {...webKeys(true)}>
            {chipItems.map((item, i) => (
              <ChipButton key={item.label} label={item.label} on={item.on} stacked={stacked}
                tabbable={i === Math.max(0, chipItems.findIndex((c) => c.on))} onPress={item.press} />
            ))}
          </View>
          {state.budget.kind === "other" && (
            <View style={s.moneyRow}>
              <Text style={s.moneyPrefix}>S$</Text>
              <TextInput
                ref={reg("budget", "group") as never}
                value={state.budget.text} onChangeText={(text) => onBudget({ kind: "other", text })}
                keyboardType="decimal-pad" maxLength={6} placeholder="12.50" placeholderTextColor={t.dim}
                accessibilityLabel="Most you would pay each, in Singapore dollars" style={[s.input, s.moneyInput]}
              />
            </View>
          )}
          <FieldError issue={issue} field="budget" reg={reg} />
        </View>
      )}
    </View>
  );
}

function ChipButton({ label, on, tabbable, stacked, onPress }: {
  label: string; on: boolean; tabbable: boolean; stacked: boolean; onPress: () => void;
}) {
  const s = useStyles();
  return (
    <Touchable accessibilityRole="radio" checked={on} selected={on} accessibilityLabel={label} haptic="light"
      {...(Platform.OS === "web" ? { focusable: tabbable } : {})}
      onPress={onPress} style={[s.chip, on && s.chipOn, stacked && { alignSelf: "stretch" }]}>
      <Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text>
    </Touchable>
  );
}

/* ── Step transition ──────────────────────────────────────────────────────── */

/** A short slide and fade toward the direction of travel; instant under Reduce Motion. */
export function StepTransition({ step, direction, children }: { step: ComposerStep; direction: 1 | -1; children: ReactNode }) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (reduced) { progress.setValue(1); return; }
    progress.setValue(0);
    const animation = Animated.timing(progress, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [step, reduced, progress]);
  return (
    <Animated.View style={{
      opacity: progress,
      transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [reduced ? 0 : 28 * direction, 0] }) }],
    }}>
      {children}
    </Animated.View>
  );
}

const useStyles = makeStyles((t) => ({
  steps: { flexDirection: "row", gap: space.sm },
  stepMark: { flex: 1, gap: 6 },
  stepTrack: { height: 4, borderRadius: 2, backgroundColor: t.surfaceAlt, overflow: "hidden" },
  stepFill: { height: 4, borderRadius: 2 },
  stepName: { ...type.micro, color: t.dim, letterSpacing: 0 },
  stepNameOn: { color: t.violet },

  stepBody: { gap: space.lg },
  question: { ...type.title, color: t.text },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  hint: { ...type.small, color: t.muted, marginTop: -space.sm },
  field: { gap: 0 },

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
  tileLabel: { ...type.bodyMed, color: t.text, flexShrink: 1 },

  input: {
    backgroundColor: t.surfaceAlt, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 13,
    minHeight: 48, ...type.body, color: t.text,
  },

  list: { gap: space.sm },
  option: { borderRadius: radius.md, borderWidth: 2, borderColor: t.border, backgroundColor: t.surface, minHeight: 56, justifyContent: "center", paddingHorizontal: space.md, paddingVertical: space.sm },
  optionOn: { borderColor: t.violet, backgroundColor: t.violetSoft },
  optionRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  optionText: { ...type.small, color: t.text, flex: 1, fontVariant: ["tabular-nums"] },
  rank: { ...type.smallMed, color: t.violet, fontVariant: ["tabular-nums"], minWidth: 30, textAlign: "right" },

  error: { flexDirection: "row", alignItems: "flex-start", gap: 6, marginTop: space.sm },
  errorText: { ...type.small, color: t.red, flex: 1 },
  note: { flexDirection: "row", alignItems: "flex-start", gap: 6, borderRadius: radius.md, padding: space.md, backgroundColor: t.amberSoft },
  noteText: { ...type.small, color: t.amber, flex: 1 },

  stepper: { flexDirection: "row", alignItems: "center", gap: space.lg },
  stepperBtn: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: t.surfaceAlt },
  count: { ...type.display, color: t.text, minWidth: 64, textAlign: "center", fontVariant: ["tabular-nums"] },

  choice: { borderRadius: radius.md, borderWidth: 2, borderColor: t.border, backgroundColor: t.surface, padding: space.md, minHeight: 64 },
  choiceOn: { borderColor: t.violet, backgroundColor: t.violetSoft },
  choiceRow: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  choiceBody: { flex: 1, gap: 2 },
  choiceTitle: { ...type.bodyMed, color: t.text },
  choiceLine: { ...type.small, color: t.muted },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: { minHeight: 48, minWidth: 72, paddingHorizontal: space.lg, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: t.surfaceAlt, borderWidth: 2, borderColor: "transparent" },
  chipOn: { backgroundColor: t.violetSoft, borderColor: t.violet },
  chipText: { ...type.bodyMed, color: t.muted, fontVariant: ["tabular-nums"] },
  chipTextOn: { color: t.text },
  moneyRow: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.md },
  moneyPrefix: { ...type.bodyMed, color: t.muted },
  moneyInput: { flex: 1, fontVariant: ["tabular-nums"] },
}));
