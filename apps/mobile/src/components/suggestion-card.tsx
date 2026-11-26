import { memo, useEffect, useState } from "react";
import { Platform, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import type { ChooseSuggestion, Suggestion, SuggestionCardMeta, SuggestionRanking, SuggestionReaction } from "@wibez/core";
import { BOOKING_COPY, rankedOrder } from "@/lib/booking-review";
import { api } from "@/lib/session";
import { useSuggestionCard } from "@/lib/use-suggestion-set";
import { poolExhausted, poolView, refineDraft } from "@/lib/option-pool";
import {
  SUGGESTION_COPY, chosenOption, copyFor, isDemoContent, isRunning, optionView, permissionsFor, visibleOptions,
  type ReactionEntry,
} from "@/lib/plan-suggestions";
import { PlanOptionPreview } from "./plan-option-preview";
import { ChooseSheet } from "./suggestion-choose-sheet";
import { FitCheck } from "./fit-check";
import { webKeys, useStacked } from "./plan-composer-common";
import { ByW, Inline, OptionBody, UncheckedTerms } from "./suggestion-parts";
import { Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

const NONE: ReactionEntry = { up: 0, down: 0, mine: null };

/**
 * Good idea / Not for me: a radio-like pair per option, naming the option in
 * each label. One choice at most; tapping the chosen one again clears it.
 */
function Reactions({ title, entry, disabled, onReact }: {
  title: string; entry: ReactionEntry; disabled: boolean; onReact: (r: SuggestionReaction) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const stacked = useStacked();
  const items = [
    { kind: "up" as const, label: SUGGESTION_COPY.goodIdea, a11y: copyFor.goodIdeaLabel(title), icon: "thumbs-up" as const, count: entry.up },
    { kind: "down" as const, label: SUGGESTION_COPY.notForMe, a11y: copyFor.notForMeLabel(title), icon: "thumbs-down" as const, count: entry.down },
  ];
  const tabbable = entry.mine === "down" ? 1 : 0;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={copyFor.reactionsFor(title)}
      style={[s.reactions, stacked && { flexDirection: "column" }]} {...webKeys(true)}>
      {items.map((item, i) => {
        const on = entry.mine === item.kind;
        return (
          <Touchable key={item.kind} accessibilityRole="radio" checked={on} selected={on} disabled={disabled} haptic="light"
            accessibilityLabel={item.a11y} accessibilityValue={{ text: copyFor.reactionCount(item.count) }}
            {...(Platform.OS === "web" ? { focusable: tabbable === i } : {})}
            onPress={() => onReact(item.kind)} style={[s.reaction, on && s.reactionOn, stacked && { alignSelf: "stretch" }]}>
            <Ionicons name={on ? item.icon : (`${item.icon}-outline` as never)} size={18} color={on ? t.violet : t.muted} />
            <Text style={[s.reactionText, on && { color: t.text }]}>{item.label}</Text>
            <Text style={[s.reactionCount, on && { color: t.text }]}>{item.count}</Text>
          </Touchable>
        );
      })}
    </View>
  );
}

/**
 * One card for a shared set of options, rendered from the `plan_suggestions`
 * chat message. It loads the set from the API (the message only says which
 * set and which version), refetches when a refine bumps the version, and
 * carries the assistant's cyan with the label "Suggested by W, the AI
 * assistant". Any member can react; only the creator can refine or turn an
 * option into a plan. Once one becomes the plan, reactions are read-only.
 */
export const SuggestionCard = memo(function SuggestionCard({ meta, readOnlyReason, onChosen }: {
  meta: SuggestionCardMeta;
  /** Set when the whole group is read-only (archived), with the reason to show. */
  readOnlyReason?: string | null;
  /** The new plan's id, so the chat can reveal its card. */
  onChosen: (planId: string) => void;
}) {
  const s = useStyles();
  const { t } = useTheme();
  const card = useSuggestionCard(meta.set_id, meta.version);
  const [choosing, setChoosing] = useState<Suggestion | null>(null);
  // Show more presses. A refine (new meta.version) starts again at the top three.
  const [pages, setPages] = useState(0);
  useEffect(() => setPages(0), [meta.version]);
  const [ranking, setRanking] = useState<SuggestionRanking | null>(null);
  const { set } = card;
  const reactionKey = set ? JSON.stringify(card.reactions.entries) : "";

  // The engine's order: re-ranked when reactions change. Only the order and a count come back.
  useEffect(() => {
    if (!set?.shared_at) return;
    let live = true;
    api.suggestions.getRanking(set.id).then((r) => { if (live) setRanking(r); }).catch(() => { if (live) setRanking(null); });
    return () => { live = false; };
  }, [set?.id, set?.current_version, set?.shared_at, reactionKey]);

  if (!set) {
    return (
      <View style={s.card}>
        <ByW />
        {card.gone ? <Text style={s.muted}>{SUGGESTION_COPY.cardGone}</Text>
          : card.error ? (
            <>
              <Inline>{SUGGESTION_COPY.cardError}</Inline>
              <Touchable accessibilityLabel={SUGGESTION_COPY.retry} onPress={() => void card.refresh()} style={s.textButton}>
                <Text style={s.textButtonLabel}>{SUGGESTION_COPY.retry}</Text>
              </Touchable>
            </>
          ) : <Text accessibilityLiveRegion="polite" style={s.muted}>{SUGGESTION_COPY.cardLoading}</Text>}
      </View>
    );
  }

  const can = permissionsFor(set);
  const options = rankedOrder(visibleOptions(set), ranking);
  const pool = poolView(options, pages);
  const ranked = !!ranking && ranking.mode !== "too_few_members" && ranking.mode !== "insufficient_options";
  const chosen = chosenOption(set);
  const archived = !!readOnlyReason;
  // Every option seen and turned down: a second, sharper search, drafted in code.
  const usedUp = !chosen && !archived && poolExhausted(options, card.reactions.entries, pages);
  const reactDisabled = !can.canReact || archived;
  const now = Date.now();

  async function choose(body: ChooseSuggestion) {
    const result = await api.suggestions.chooseSuggestion(set!.id, body);
    card.accept(result.set);
    setChoosing(null);
    onChosen(result.request.id);
  }

  return (
    <View style={s.card}>
      <ByW />
      <Text accessibilityRole="header" style={s.headline}>{`Compare ${Math.min(3, options.length)} plans`}</Text>

      {chosen && (
        <View accessible style={s.chosenBanner}>
          <Ionicons name="checkmark-circle" size={18} color={t.violet} />
          <Text style={s.chosenText}>{`${SUGGESTION_COPY.chosenBanner} ${SUGGESTION_COPY.reactionsClosed}`}</Text>
        </View>
      )}
      {isRunning(set) && <Inline tone="info">{SUGGESTION_COPY.refiningCard}</Inline>}
      {archived && <Text style={s.muted}>{readOnlyReason}</Text>}

      {pool.shown.map((option, i) => {
        const view = optionView(option, now);
        const isChosen = chosen?.id === option.id;
        const entry = card.reactions.entries[option.id] ?? NONE;
        return (
          <View key={option.id} style={[s.option, i > 0 && s.optionDivider, chosen && !isChosen && { opacity: 0.7 }]}>
            {isChosen && (
              <View style={s.becamePill}>
                <Ionicons name="checkmark" size={14} color={t.violet} />
                <Text style={s.becamePillText}>{SUGGESTION_COPY.becamePlan}</Text>
              </View>
            )}
            {ranked && ranking!.top === option.id && !chosen && (
              <View style={s.bestPill} accessible accessibilityLabel={`${BOOKING_COPY.bestFit}. ${ranking!.top_attend_count !== null ? BOOKING_COPY.fitsCount(ranking!.top_attend_count, ranking!.member_count) : ""}`}>
                <Ionicons name="star" size={13} color={t.green} />
                <Text style={s.bestPillText}>
                  {ranking!.top_attend_count !== null ? `${BOOKING_COPY.bestFit} · ${BOOKING_COPY.fitsCount(ranking!.top_attend_count, ranking!.member_count)}` : BOOKING_COPY.bestFit}
                </Text>
              </View>
            )}
            <PlanOptionPreview option={option} index={i} detailContent={<>
              <OptionBody view={view} variant="full" showHeading={false} budgetTag={SUGGESTION_COPY.overBudget} />
              <UncheckedTerms demo={isDemoContent(option.title, [option.source_url])} />
            </>} />
            <FitCheck groupId={set.group_id} option={option} />
            <Reactions title={view.title} entry={entry} disabled={reactDisabled}
              onReact={(kind) => void card.react(option.id, kind)} />
            {can.canChoose && !archived && (
              <Touchable accessibilityLabel={copyFor.turnIntoPlanLabel(view.title)} haptic="light"
                onPress={() => setChoosing(option)} style={s.secondary}>
                <Text style={s.secondaryLabel}>{SUGGESTION_COPY.turnIntoPlan}</Text>
              </Touchable>
            )}
          </View>
        );
      })}

      {pool.nextPage > 0 ? (
        <Touchable accessibilityLabel={`Show ${pool.nextPage} more plans, already on this phone`} onPress={() => setPages((p) => p + 1)} style={s.secondary}>
          <Text style={s.secondaryLabel}>{`Show ${pool.nextPage} more`}</Text>
        </Touchable>
      ) : pages > 0 ? (
        <Touchable accessibilityLabel="Show the top three plans" onPress={() => setPages(0)} style={s.secondary}>
          <Text style={s.secondaryLabel}>Show top three</Text>
        </Touchable>
      ) : null}
      {usedUp && (
        <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
          <Inline tone="info">The group passed on every option here.</Inline>
          {can.canRefine ? (
            <Touchable accessibilityLabel="Search again with a sharper request" haptic="light"
              onPress={() => router.push(`/suggestions/${set.id}?mode=refine&draft=${encodeURIComponent(refineDraft(options))}`)} style={s.secondary}>
              <Text style={s.secondaryLabel}>Search again</Text>
            </Touchable>
          ) : set.is_creator ? null : <Text style={s.muted}>The organiser can search again.</Text>}
        </View>
      )}
      <Text style={s.muted}>Covers are AI illustrations, not venue photos.</Text>
      {card.reactError && <Inline>{card.reactError}</Inline>}
      {ranked && <Text style={s.muted}>{BOOKING_COPY.rankedBy}</Text>}

      <View style={s.footer}>
        {set.is_creator && !archived && !chosen && (
          <Touchable accessibilityLabel={SUGGESTION_COPY.refineCard} haptic="light"
            onPress={() => router.push(`/suggestions/${set.id}?mode=refine`)} style={s.secondary}>
            <Text style={s.secondaryLabel}>{SUGGESTION_COPY.refineCard}</Text>
          </Touchable>
        )}
        {chosen && set.request_id && (
          <Touchable accessibilityLabel={SUGGESTION_COPY.openPlan} haptic="light"
            onPress={() => router.push(`/requests/${set.request_id}`)} style={s.secondary}>
            <Text style={s.secondaryLabel}>{SUGGESTION_COPY.openPlan}</Text>
          </Touchable>
        )}
      </View>

      {choosing && <ChooseSheet set={set} option={choosing} onClose={() => setChoosing(null)} onChoose={choose}
        onRequestSent={(requestId) => { setChoosing(null); void card.refresh(); onChosen(requestId); }} />}
    </View>
  );
});

const useStyles = makeStyles((t) => ({
  card: {
    width: "100%", maxWidth: 560, alignSelf: "center", marginVertical: space.md, padding: space.lg, gap: space.md,
    borderRadius: 16, backgroundColor: t.surface,
  },
  headline: { ...type.heading, color: t.text },
  muted: { ...type.small, color: t.muted },
  chosenBanner: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: t.violetSoft, borderRadius: radius.md, padding: space.sm },
  chosenText: { ...type.smallMed, color: t.text, flex: 1 },
  becamePill: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", backgroundColor: t.violetSoft, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 4 },
  becamePillText: { ...type.micro, color: t.violet },
  bestPill: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", backgroundColor: t.greenSoft, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 4 },
  bestPillText: { ...type.micro, color: t.green },
  option: { gap: space.sm },
  optionDivider: { borderTopWidth: 1, borderTopColor: t.border, paddingTop: space.md },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  reaction: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 48, minWidth: 48,
    paddingHorizontal: space.md, borderRadius: radius.pill, backgroundColor: t.surfaceAlt, borderWidth: 2, borderColor: "transparent",
  },
  reactionOn: { backgroundColor: t.violetSoft, borderColor: t.violet },
  reactionText: { ...type.smallMed, color: t.muted },
  reactionCount: { ...type.smallMed, color: t.muted, fontVariant: ["tabular-nums"] },
  footer: { gap: space.sm },
  secondary: { minHeight: 48, borderRadius: radius.md, alignItems: "center", justifyContent: "center", paddingHorizontal: space.lg, backgroundColor: t.surfaceAlt },
  secondaryLabel: { ...type.bodyMed, color: t.text },
  textButton: { minHeight: 48, justifyContent: "center", alignSelf: "flex-start" },
  textButtonLabel: { ...type.bodyMed, color: t.blue },
}));
