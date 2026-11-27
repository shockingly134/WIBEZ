import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { ShareNote } from "@/components/share-note";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SUGGESTION_TEXT_MAX, type SuggestionSet } from "@wibez/core";
import { api } from "@/lib/session";
import { confirmAction } from "@/lib/dialog";
import { useSuggestionPolling } from "@/lib/use-suggestion-set";
import {
  SUGGESTION_COPY, checkRefine, copyFor, failureText, lastRefineError, optionView, permissionsFor, phaseAnnouncement, phaseOf,
  suggestionErrorText, visibleOptions,
} from "@/lib/plan-suggestions";
import { Button, Card, Loading, Screen, Touchable } from "@/components/ui";
import { ByW, GeneratingMark, Inline, OptionBody } from "@/components/suggestion-parts";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

/**
 * The creator's private view of one set of options from W: generating, failed
 * or ready. Only the creator can open it before sharing. Reached from the
 * composer ("Get options") and from the chat card ("Refine"). The truth rules
 * hold here as everywhere: prices, hours, venues and sources appear only as the
 * API sent them, and no line says anything about a slot being free or held.
 */
export default function SuggestionReviewScreen() {
  const s = useStyles();
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  const { id, mode, draft } = useLocalSearchParams<{ id: string; mode?: string; draft?: string }>();
  const poll = useSuggestionPolling(id);
  const { set } = poll;

  // "Search again" from a used-up pool arrives with a code-drafted request the organiser can edit.
  const [prompt, setPrompt] = useState(() => (typeof draft === "string" ? draft.slice(0, SUGGESTION_TEXT_MAX) : ""));
  const [note, setNote] = useState("");
  const [refining, setRefining] = useState(false);
  const [refineError, setRefineError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef<SuggestionSet | null>(null);
  const scroll = useRef<ScrollView>(null);
  const jumped = useRef(false);

  // State changes are announced politely: a hidden live region for browsers and Android, an explicit call on iOS.
  useEffect(() => {
    if (!set) return;
    const message = phaseAnnouncement(previous.current, set);
    previous.current = set;
    if (!message) return;
    setAnnouncement(message);
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
  }, [set]);

  if (!set) {
    if (poll.gone || (poll.error && poll.stop === "errors")) {
      return (
        <Screen>
          <View style={s.centre}>
            <Text accessibilityRole="header" style={s.failTitle}>{SUGGESTION_COPY.loadError}</Text>
            {poll.error && <Inline>{poll.error}</Inline>}
            <View style={s.gap}>
              {!poll.gone && <Button label={SUGGESTION_COPY.retry} variant="secondary" onPress={poll.restart} />}
              <Button label={SUGGESTION_COPY.backToPlanning} variant="ghost" onPress={() => router.dismissTo("/(tabs)/groups")} />
            </View>
          </View>
        </Screen>
      );
    }
    return <Screen><Loading /></Screen>;
  }

  const phase = phaseOf(set);
  const can = permissionsFor(set);
  const options = visibleOptions(set);
  const now = Date.now();
  const running = set.generating_version !== null || set.status === "generating";
  const notice = lastRefineError(set);
  const showShare = set.is_creator && (phase === "ready");

  async function refine() {
    const check = checkRefine(prompt);
    if (!check.ok) { setRefineError(check.message); return; }
    setRefining(true);
    setRefineError(null);
    try {
      const next = await api.suggestions.refineSuggestionSet(set!.id, check.prompt);
      poll.accept(next);
      setPrompt("");
      poll.restart();
    } catch (e) {
      setRefineError(suggestionErrorText(e));
    } finally {
      setRefining(false);
    }
  }

  async function share() {
    setSharing(true);
    setActionError(null);
    try {
      const next = await api.suggestions.shareSuggestionSet(set!.id, note.trim() || undefined);
      poll.accept(next);
      router.dismissTo(`/groups/${next.group_id}/chat`);
    } catch (e) {
      setActionError(`${SUGGESTION_COPY.shareFailed} ${suggestionErrorText(e)}`);
    } finally {
      setSharing(false);
    }
  }

  function remove(optionId: string, title: string) {
    confirmAction(SUGGESTION_COPY.removeTitle, SUGGESTION_COPY.removeBody, async () => {
      setActionError(null);
      try {
        const next = await api.suggestions.removeSuggestion(set!.id, optionId);
        poll.accept(next);
        const message = copyFor.announceRemoved(title);
        setAnnouncement(message);
        if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(message);
      } catch (e) {
        setActionError(`${SUGGESTION_COPY.removeFailed} ${suggestionErrorText(e)}`);
      }
    }, SUGGESTION_COPY.remove);
  }

  const refineSection = set.is_creator && phase !== "generating" && (
    <View style={s.refine} onLayout={(e) => {
      // Opened from the chat card's "Refine": go straight to the prompt once the options are in.
      if (mode === "refine" && !jumped.current) {
        jumped.current = true;
        scroll.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - space.lg), animated: false });
      }
    }}>
      <View style={s.refineHead}>
        <Text accessibilityRole="header" style={s.sectionTitle}>{SUGGESTION_COPY.refineLabel}</Text>
        <Text style={s.refineLeft}>{copyFor.refinementsLeft(set.refinements_left)}</Text>
      </View>
      <TextInput
        value={prompt} onChangeText={(text) => { setPrompt(text); setRefineError(null); }} multiline maxLength={SUGGESTION_TEXT_MAX}
        editable={can.canRefine && !refining} placeholder={SUGGESTION_COPY.refinePlaceholder} placeholderTextColor={t.dim}
        accessibilityLabel={SUGGESTION_COPY.refineA11y}
        style={[s.input, !can.canRefine && { opacity: 0.5 }, Platform.OS === "web" ? ({ outlineColor: t.focus } as object) : null]}
      />
      <Text accessibilityLabel={`${prompt.length} of ${SUGGESTION_TEXT_MAX} characters`} style={s.counter}>
        {copyFor.counter(prompt.length)}
      </Text>
      {can.refineBlocked && <Inline tone="info">{can.refineBlocked}</Inline>}
      {refineError && <Inline>{refineError}</Inline>}
      {can.canRefine && <Text style={s.hint}>{SUGGESTION_COPY.refineNotice}</Text>}
      <Button label={refining ? SUGGESTION_COPY.refining : SUGGESTION_COPY.refineButton} variant="secondary"
        disabled={!can.canRefine || refining || prompt.trim() === ""} onPress={() => void refine()} />
    </View>
  );

  return (
    <Screen>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
          {/* Read out politely when the state changes. */}
          <Text accessibilityLiveRegion="polite" style={s.hidden}>{announcement}</Text>

          <View style={s.top}>
            <ByW />
            <Text style={s.quiet}>
              {set.current_version > 0 ? `${copyFor.version(set.current_version)} · ` : ""}
              {phase === "shared" || phase === "chosen" ? SUGGESTION_COPY.sharedNote : SUGGESTION_COPY.onlyYou}
            </Text>
          </View>

          {phase === "generating" && (
            <View style={s.working}>
              <GeneratingMark />
              <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={s.workingTitle}>
                {poll.stage === "generating" ? "Finding the best matches…" : SUGGESTION_COPY.generatingTitle}
              </Text>
              <Text style={s.workingBody}>{poll.stage === "generating" ? "Sources found. Gemini is comparing places against your plan." : SUGGESTION_COPY.generatingBody}</Text>
              {poll.stop === "timeout" && (
                <Inline tone="info">{`${SUGGESTION_COPY.stalledTitle}. ${SUGGESTION_COPY.stalledBody}`}</Inline>
              )}
              {poll.stop === "errors" && poll.error && <Inline>{poll.error}</Inline>}
              <View style={s.gap}>
                {(poll.stop === "timeout" || poll.stop === "errors") && (
                  <Button label={SUGGESTION_COPY.checkAgain} variant="secondary" onPress={poll.restart} />
                )}
                <Button label={SUGGESTION_COPY.stopWaiting} variant="ghost" onPress={() => set ? router.dismissTo(`/groups/${set.group_id}/plan`) : router.dismissTo("/(tabs)/groups")} />
                {!set.shared_at && <Text style={s.hint}>{SUGGESTION_COPY.stopWaitingNote}</Text>}
              </View>
            </View>
          )}

          {phase === "failed" && (
            <Card style={s.failCard}>
              <Text accessibilityRole="header" style={s.failTitle}>{SUGGESTION_COPY.failedTitle}</Text>
              <Text accessibilityRole="alert" style={s.failBody}>{failureText(set)}</Text>
              <Button label={SUGGESTION_COPY.backToPlanning} variant="secondary" onPress={() => set ? router.dismissTo(`/groups/${set.group_id}/plan`) : router.dismissTo("/(tabs)/groups")} />
            </Card>
          )}

          {running && phase !== "generating" && (
            <Card tone="amber" style={s.banner}>
              <Text accessibilityLiveRegion="polite" style={s.bannerTitle}>{SUGGESTION_COPY.generatingRefineTitle}</Text>
              <Text style={s.hint}>{SUGGESTION_COPY.generatingRefineBody}</Text>
            </Card>
          )}

          {notice && <Inline>{notice}</Inline>}
          {poll.stop === "errors" && poll.error && phase !== "generating" && <Inline>{poll.error}</Inline>}

          {(phase === "ready" || phase === "shared" || phase === "chosen") && (
            <View accessibilityRole="list" style={s.list}>
              <Text style={s.count}>{copyFor.optionCount(options.length)}</Text>
              {options.length === 0 && <Inline tone="info">{SUGGESTION_COPY.noOptionsLeft}</Inline>}
              {options.map((option) => {
                const view = optionView(option, now);
                return (
                  <Card key={option.id} outlined style={s.option}>
                    <OptionBody view={view} variant="full" budgetTag={SUGGESTION_COPY.overYourBudget} />
                    {can.canRemove && (
                      <Touchable accessibilityLabel={copyFor.removeLabel(view.title)} haptic="light"
                        onPress={() => remove(option.id, view.title)} style={s.removeButton}>
                        <Text style={s.removeText}>{SUGGESTION_COPY.remove}</Text>
                      </Touchable>
                    )}
                  </Card>
                );
              })}
            </View>
          )}

          {actionError && <Inline>{actionError}</Inline>}
          {phase !== "chosen" && refineSection}
        </ScrollView>

        {(showShare || phase === "shared" || phase === "chosen") && (
          <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, space.md) }]}>
            {showShare ? (
              <>
                {can.shareBlocked && <Text style={s.hint}>{can.shareBlocked}</Text>}
                <ShareNote titles={set.suggestions.filter((o) => !o.removed).map((o) => o.title)} value={note} onChange={setNote} />
                <Button label={sharing ? SUGGESTION_COPY.sharing : SUGGESTION_COPY.share} disabled={!can.canShare || sharing}
                  onPress={() => void share()} />
              </>
            ) : (
              <Button label={SUGGESTION_COPY.backToChat} variant="secondary" onPress={() => router.dismissTo(`/groups/${set.group_id}/chat`)} />
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStyles = makeStyles((t) => ({
  content: { width: "100%", maxWidth: 560, alignSelf: "center", padding: space.lg, paddingBottom: space.xxl, gap: space.lg },
  hidden: { position: "absolute", width: 1, height: 1, opacity: 0 },
  centre: { flex: 1, width: "100%", maxWidth: 560, alignSelf: "center", padding: space.lg, justifyContent: "center", gap: space.md },
  top: { gap: space.xs },
  quiet: { ...type.small, color: t.muted },
  working: { alignItems: "center", gap: space.md, paddingVertical: space.xl },
  workingTitle: { ...type.title, color: t.text, textAlign: "center" },
  workingBody: { ...type.body, color: t.muted, textAlign: "center" },
  gap: { gap: space.sm, alignSelf: "stretch" },
  failCard: { gap: space.md, padding: space.lg },
  failTitle: { ...type.title, color: t.text },
  failBody: { ...type.body, color: t.text },
  banner: { gap: 2, padding: space.md, borderRadius: radius.md },
  bannerTitle: { ...type.bodyMed, color: t.text },
  list: { gap: space.md },
  count: { ...type.micro, color: t.dim, textTransform: "uppercase", fontVariant: ["tabular-nums"] },
  option: { padding: space.lg, gap: space.sm, borderRadius: radius.lg },
  removeButton: { minHeight: 48, alignSelf: "flex-start", justifyContent: "center", paddingHorizontal: space.sm },
  removeText: { ...type.smallMed, color: t.red },
  refine: { gap: space.sm, paddingTop: space.md, borderTopWidth: 1, borderTopColor: t.border },
  refineHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", flexWrap: "wrap", gap: space.sm },
  sectionTitle: { ...type.heading, color: t.text },
  refineLeft: { ...type.small, color: t.muted, fontVariant: ["tabular-nums"] },
  input: { backgroundColor: t.surfaceAlt, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 13, minHeight: 88, textAlignVertical: "top", ...type.body, color: t.text },
  counter: { ...type.small, color: t.muted, textAlign: "right", fontVariant: ["tabular-nums"] },
  hint: { ...type.small, color: t.muted },
  bar: {
    width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm,
    borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.bg,
  },
}));
