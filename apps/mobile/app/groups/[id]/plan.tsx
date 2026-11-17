import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import * as Crypto from "expo-crypto";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { confirmAction } from "@/lib/dialog";
import { Button, Screen } from "@/components/ui";
import { PlanSuggestionsEntry } from "@/components/plan-suggestions-entry";
import {
  isFeatureUnavailable, nonceFor, probeOutcome, showEntry, startFields, suggestionErrorText, validateStart, type Probe,
} from "@/lib/plan-suggestions";
import { makeStyles, space, type } from "@/components/theme";
import {
  StepDetails, StepIndicator, StepTransition, StepWhat, StepWhen, focusField, type Register,
} from "@/components/plan-composer-steps";
import {
  chooseActivity, chooseOther, composerSummary, createPayload, creatorVote, defaultHeadcount, hasEntries, initialState,
  validateAll, validateStep, withName, withOtherText,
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

  const [state, setState] = useState<ComposerState>(initialState);
  const [step, setStep] = useState<ComposerStep>(1);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [issue, setIssue] = useState<ComposerIssue | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const scroll = useRef<ScrollView>(null);
  const nodes = useRef<Partial<Record<ComposerField, { group?: unknown; error?: unknown }>>>({});
  const reg: Register = (field, kind) => (node) => { (nodes.current[field] ??= {})[kind] = node; };
  const headcountTouched = useRef(false);
  const submitted = useRef(false);
  /** A plan that was created but whose vote failed: a retry must not create a second one. */
  const created = useRef<{ id: string; version: number } | null>(null);

  // "Get options from W" is offered only where it can run: W is on for the group and the feature answers.
  // The probe is the cheap shared-options list, which says "disabled" while the feature is off.
  const [probe, setProbe] = useState<Probe>("checking");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const askNonce = useRef<{ key: string; nonce: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let alive = true;
    setProbe("checking");
    api.suggestions.listSuggestionSets(id)
      .then(() => { if (alive) setProbe(probeOutcome(null)); })
      .catch((e: unknown) => { if (alive) setProbe(probeOutcome(e)); });
    return () => { alive = false; };
  }, [id]);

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
    setAskError(null);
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

  /** Starts a set of options from what the composer holds, then opens the review screen. */
  async function askW(description: string) {
    if (asking) return;
    const problem = validateStart(state);
    if (problem) { goTo(problem.step); setTimeout(() => show(problem), 0); return; }
    setAsking(true);
    setAskError(null);
    try {
      const fields = startFields(state, description);
      askNonce.current = nonceFor(askNonce.current, fields, () => Crypto.randomUUID());
      const set = await api.suggestions.startSuggestionSet(id!, { ...fields, client_nonce: askNonce.current.nonce });
      router.push(`/suggestions/${set.id}`);
    } catch (e) {
      if (isFeatureUnavailable(e)) setProbe("unavailable");
      setAskError(suggestionErrorText(e));
    } finally {
      setAsking(false);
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
          <StepIndicator step={step} />
        </View>

        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
          <StepTransition step={step} direction={direction}>
            {step === 1 && (
              <StepWhat state={state} issue={issue} reg={reg} onSubmit={next}
                onPick={(a) => edit((c) => chooseActivity(c, a))}
                onOther={() => edit((c) => chooseOther(c))}
                onOtherText={(text) => edit((c) => withOtherText(c, text))}
                onName={(text) => edit((c) => withName(c, text))} />
            )}
            {step === 2 && (
              <StepWhen selected={state.selected} issue={issue} reg={reg}
                onChange={(selected) => edit((c) => ({ ...c, selected }))} />
            )}
            {step === 3 && (
              <StepDetails state={state} issue={issue} reg={reg}
                onHeadcount={(n) => { headcountTouched.current = true; edit((c) => ({ ...c, headcount: n })); }}
                onBudget={(budget) => edit((c) => ({ ...c, budget }))}
                onBooking={(needsBooking) => edit((c) => ({ ...c, needsBooking }))}>
                {showEntry(group.data?.host_enabled, probe) && !group.data?.archived_at && (
                  <PlanSuggestionsEntry state={state} issue={issue} reg={reg} busy={asking} error={askError}
                    onBudget={(budget) => edit((c) => ({ ...c, budget }))} onStart={(d) => void askW(d)} />
                )}
              </StepDetails>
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
