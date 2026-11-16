import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction } from "@/lib/dialog";
import { Button, Screen } from "@/components/ui";
import { makeStyles, space, type } from "@/components/theme";
import {
  StepDetails, StepIndicator, StepTransition, StepWhat, StepWhen, focusField, type Register,
} from "@/components/plan-composer-steps";
import {
  LIMIT_MESSAGE, composerSummary, createPayload, creatorVote, defaultHeadcount, hasEntries, initialState,
  suggestWindows, toggleWindow, validateAll, validateStep, withName,
  type ComposerField, type ComposerIssue, type ComposerState, type ComposerStep,
} from "@/lib/plan-composer";

/**
 * The manual plan composer, in three short steps: what, when, details. Nothing
 * is sent until the last one. The AI host will draft the same shape later, so
 * the state and payloads live in `plan-composer.ts`, not here.
 */
export default function PlanScreen() {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const group = useApi(() => api.getGroup(id!), [id]);

  // Offered once, when the screen opens, so a pick never shifts under the member.
  const [options] = useState(() => suggestWindows());
  const [state, setState] = useState<ComposerState>(initialState);
  const [step, setStep] = useState<ComposerStep>(1);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [issue, setIssue] = useState<ComposerIssue | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const scroll = useRef<ScrollView>(null);
  const nodes = useRef<Partial<Record<ComposerField, { group?: unknown; error?: unknown }>>>({});
  const reg: Register = (field, kind) => (node) => { (nodes.current[field] ??= {})[kind] = node; };
  const headcountTouched = useRef(false);
  const submitted = useRef(false);
  /** A plan that was created but whose vote failed: a retry must not create a second one. */
  const created = useRef<{ id: string; version: number } | null>(null);

  // The group's size is the natural headcount, until the member picks their own.
  const memberCount = group.data?.member_count;
  useEffect(() => {
    if (!headcountTouched.current && memberCount) setState((c) => ({ ...c, headcount: defaultHeadcount(memberCount) }));
  }, [memberCount]);

  // Leaving with entries asks first. Once shared, it does not.
  const dirty = useRef(false);
  dirty.current = hasEntries(state) && !submitted.current;
  useEffect(() => navigation.addListener("beforeRemove", (e) => {
    if (!dirty.current) return;
    e.preventDefault();
    confirmAction("Leave this plan?", "What you have entered will be lost.",
      () => { dirty.current = false; navigation.dispatch(e.data.action); }, "Leave");
  }), [navigation]);

  const edit = useCallback((patch: (c: ComposerState) => ComposerState) => {
    setState(patch);
    setIssue(null);
    setSubmitError(null);
  }, []);

  const show = (problem: ComposerIssue) => { setIssue(problem); setFocusTick((n) => n + 1); };
  // Focus waits for the message to render so a screen reader reads it.
  useEffect(() => {
    if (!issue || focusTick === 0) return;
    const timer = setTimeout(() => focusField(nodes.current, issue.field), 60);
    return () => clearTimeout(timer);
    // Only a new attempt moves focus, not every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTick]);

  const goTo = (to: ComposerStep) => {
    setDirection(to > step ? 1 : -1);
    setStep(to);
    setIssue(null);
    setLimitMessage(null);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  async function share() {
    const problem = validateAll(state);
    if (problem) { goTo(problem.step); setTimeout(() => show(problem), 0); return; }
    setBusy(true);
    setSubmitError(null);
    try {
      let plan = created.current;
      if (!plan) {
        const request = await api.createRequest(id!, createPayload(state));
        plan = { id: request.id, version: request.version };
        created.current = plan;
      }
      const vote = creatorVote(plan, state);
      await api.vote(vote.requestId, vote.vote, vote.windowPrefs, vote.planVersion);
      submitted.current = true;
      // Back to the conversation, pointed at the new card.
      router.dismissTo(`/groups/${id}/chat?reveal=${plan.id}`);
    } catch (e) {
      const reason = e instanceof Error ? e.message : "Try again.";
      setSubmitError(created.current
        ? `Your plan is made, but your own answer was not saved. ${reason} Press the button to try again.`
        : `The plan was not shared. ${reason}`);
    } finally {
      setBusy(false);
    }
  }

  function next() {
    if (busy) return;
    const problem = validateStep(step, state);
    if (problem) { show(problem); return; }
    if (step === 3) void share(); else goTo((step + 1) as ComposerStep);
  }

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View style={s.header}>
          <Text accessibilityRole="header" style={s.heading}>Plan something</Text>
          <StepIndicator step={step} />
        </View>

        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
          <StepTransition step={step} direction={direction}>
            {step === 1 && (
              <StepWhat state={state} issue={issue} reg={reg} onSubmit={next}
                onActivity={(a) => edit((c) => ({ ...c, activity: a }))}
                onName={(text) => edit((c) => withName(c, text))} />
            )}
            {step === 2 && (
              <StepWhen options={options} selected={state.selected} issue={issue} reg={reg} limitMessage={limitMessage}
                onToggle={(pick) => {
                  const result = toggleWindow(state.selected, pick);
                  setLimitMessage(result.limitReached ? LIMIT_MESSAGE : null);
                  if (!result.limitReached) edit((c) => ({ ...c, selected: toggleWindow(c.selected, pick).selected }));
                }} />
            )}
            {step === 3 && (
              <StepDetails state={state} issue={issue} reg={reg}
                onHeadcount={(n) => { headcountTouched.current = true; edit((c) => ({ ...c, headcount: n })); }}
                onBudget={(budget) => edit((c) => ({ ...c, budget }))}
                onBooking={(needsBooking) => edit((c) => ({ ...c, needsBooking }))} />
            )}
          </StepTransition>
        </ScrollView>

        <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
          <Text accessibilityLabel={`Summary. ${composerSummary(state)}`} style={s.summary} numberOfLines={3}>
            {composerSummary(state)}
          </Text>
          {submitError && (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.submitError}>{submitError}</Text>
          )}
          <View style={s.actions}>
            {step > 1 && (
              <View style={s.back}>
                <Button label="Back" variant="ghost" onPress={() => goTo((step - 1) as ComposerStep)} />
              </View>
            )}
            <View style={s.primary}>
              <Button label={busy ? "Sharing…" : step === 3 ? "Share with the group" : "Next"} onPress={next} disabled={busy} />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStyles = makeStyles((t) => ({
  header: { width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  heading: { ...type.heading, color: t.dim },
  content: { width: "100%", maxWidth: 560, alignSelf: "center", padding: space.lg, paddingBottom: space.xxl },
  bar: {
    width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm,
    borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.bg,
  },
  summary: { ...type.small, color: t.muted, fontVariant: ["tabular-nums"] },
  submitError: { ...type.small, color: t.red },
  actions: { flexDirection: "row", alignItems: "center", gap: space.sm },
  back: { flexShrink: 0, minWidth: 96 },
  primary: { flex: 1 },
}));
