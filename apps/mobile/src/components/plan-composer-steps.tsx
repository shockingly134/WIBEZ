import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Platform, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useReducedMotion } from "@/lib/motion";
import {
  BUDGET_CHIPS, MAX_HEADCOUNT, MIN_HEADCOUNT, TITLE_MAX, moneyShort, stepHeadcount, suggestTitle,
  type BudgetChoice, type ComposerIssue, type ComposerState, type ComposerStep,
} from "@/lib/plan-composer";
import {
  MAX_PER_DAY, MAX_WINDOWS, blockedMessage, dayKey, parseDayKey, pickSlot, picksByDay, removePick,
} from "@/lib/plan-calendar";
import { ActivityPicker } from "./activity-picker";
import { CalendarGrid } from "./calendar-grid";
import { DaySlots } from "./day-slots";
import { PickChips } from "./pick-chips";
import { FieldError, focusField, useStacked, webKeys, type Register } from "./plan-composer-common";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

export { focusField, useStacked, type Register };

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

export function StepWhat({ state, issue, reg, onPick, onOther, onOtherText, onName, onSubmit }: {
  state: ComposerState; issue: ComposerIssue | null; reg: Register;
  onPick: (a: string) => void; onOther: () => void; onOtherText: (text: string) => void;
  onName: (text: string) => void; onSubmit: () => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  return (
    <View style={s.stepBody}>
      <Text accessibilityRole="header" style={s.question}>What are you up for?</Text>
      <ActivityPicker state={state} issue={issue} reg={reg} onPick={onPick} onOther={onOther} onOtherText={onOtherText} />

      <View style={s.field}>
        <Text style={s.label}>Call it something (optional)</Text>
        <TextInput
          ref={reg("name", "group") as never}
          value={state.name ?? suggestTitle(state.activity)} onChangeText={onName}
          placeholder={suggestTitle(state.activity) || "Pick an activity first"} placeholderTextColor={t.dim}
          accessibilityLabel="Plan name, optional" returnKeyType="next" onSubmitEditing={onSubmit}
          style={s.input} maxLength={TITLE_MAX}
        />
        <FieldError issue={issue} field="name" reg={reg} />
      </View>
    </View>
  );
}

/* ── Step 2: when ─────────────────────────────────────────────────────────── */

/** The current time, refreshed each half minute so slots that start to pass are disabled as they do. */
function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function StepWhen({ selected, issue, reg, onChange }: {
  selected: string[]; issue: ComposerIssue | null; reg: Register; onChange: (next: string[]) => void;
}) {
  const s = useStyles();
  const now = useNow();
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const open = openDay ? parseDayKey(openDay) : null;
  const toggle = (id: string) => {
    const result = pickSlot(selected, id, now);
    setNotice(result.blocked ? blockedMessage(result.blocked) : null);
    if (!result.blocked) onChange(result.selected);
  };

  return (
    <View style={s.stepBody}>
      <Text accessibilityRole="header" style={s.question}>When could you go?</Text>
      <Text style={s.hint}>
        Tap a day, then the times you could make. Up to {MAX_PER_DAY} a day and {MAX_WINDOWS} in all, best first. Singapore time, two hours each.
      </Text>
      <CalendarGrid now={now} picks={picksByDay(selected)} openDay={openDay} reg={reg}
        onOpenDay={(key) => { setOpenDay(key); setNotice(null); }} />
      {open && (
        <DaySlots key={dayKey(open)} day={open} now={now} selected={selected} notice={notice} onToggle={toggle} />
      )}
      <PickChips selected={selected} onRemove={(i) => { setNotice(null); onChange(removePick(selected, i)); }} />
      <FieldError issue={issue} field="windows" reg={reg} />
    </View>
  );
}

/* ── Step 3: details ──────────────────────────────────────────────────────── */

export function StepDetails({ state, issue, reg, onHeadcount, onBudget, onBooking, children }: {
  state: ComposerState; issue: ComposerIssue | null; reg: Register;
  onHeadcount: (n: number) => void; onBudget: (b: BudgetChoice) => void; onBooking: (needs: boolean) => void;
  /** Anything that follows the fields, such as the optional "Get options from W" entry. */
  children?: ReactNode;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const bookingOn = (needs: boolean) => state.needsBooking === needs;
  const announced = useRef(state.headcount);
  useEffect(() => {
    if (announced.current === state.headcount) return;
    announced.current = state.headcount;
    // Browsers and Android read the live region; iOS needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(`${state.headcount} ${state.headcount === 1 ? "person" : "people"}`);
  }, [state.headcount]);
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

      {state.needsBooking && <BudgetField budget={state.budget} issue={issue} reg={reg} onBudget={onBudget} />}

      {children}
    </View>
  );
}

/** The budget chips and the "Other" amount: one control, used by the details step and by "Get options from W". */
export function BudgetField({ budget, issue, reg, onBudget }: {
  budget: BudgetChoice; issue: ComposerIssue | null; reg: Register; onBudget: (b: BudgetChoice) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const stacked = useStacked();
  const otherOn = budget.kind === "other";
  const chipItems = [
    ...BUDGET_CHIPS.map((cents) => ({
      label: moneyShort(cents), on: budget.kind === "chip" && budget.cents === cents,
      press: () => onBudget({ kind: "chip", cents }),
    })),
    { label: "Other", on: otherOn, press: () => onBudget({ kind: "other", text: budget.kind === "other" ? budget.text : "" }) },
  ];
  return (
    <View ref={reg("budget", "group") as never} style={s.field}>
      <Text style={s.label}>Most you would pay each</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Budget per person" style={s.chips} {...webKeys(true)}>
        {chipItems.map((item, i) => (
          <ChipButton key={item.label} label={item.label} on={item.on} stacked={stacked}
            tabbable={i === Math.max(0, chipItems.findIndex((c) => c.on))} onPress={item.press} />
        ))}
      </View>
      {budget.kind === "other" && (
        <View style={s.moneyRow}>
          <Text style={s.moneyPrefix}>S$</Text>
          <TextInput
            ref={reg("budget", "group") as never}
            value={budget.text} onChangeText={(text) => onBudget({ kind: "other", text })}
            keyboardType="decimal-pad" maxLength={6} placeholder="12.50" placeholderTextColor={t.dim}
            accessibilityLabel="Most you would pay each, in Singapore dollars" style={[s.input, s.moneyInput]}
          />
        </View>
      )}
      <FieldError issue={issue} field="budget" reg={reg} />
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

  input: {
    backgroundColor: t.surfaceAlt, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 13,
    minHeight: 48, ...type.body, color: t.text,
  },

  list: { gap: space.sm },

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
