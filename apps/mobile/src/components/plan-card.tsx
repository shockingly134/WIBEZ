import { memo, useContext, useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { NavigationContext } from "@react-navigation/native";
import type { Vote } from "@wibez/core";
import { useReducedMotion } from "@/lib/motion";
import {
  FEWER_TIMES_LABEL, STALE_PLAN_NOTICE, canChangeTimes, closedCardLabel, closedSummary, computeTally, displayChoice, displayVotes,
  forgetOpenedTimes, hiddenTimeCount, isTimeShown, isVotable, moreTimesLabel, optionCounts, planMoney, rememberTimes, settledWindow,
  startsExpanded, statusCopy, statusTone, tallySentence, tallyText, timesOpened, votingClosedReason, windowLabel,
  type CardEntry, type Me,
} from "@/lib/plan-card";
import { AvatarStack, Pill, Touchable } from "./ui";
import { makeStyles, radius, space, type, useTheme } from "./theme";

const CHIPS: { vote: Vote; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { vote: "in", label: "I'm in", icon: "checkmark" },
  { vote: "maybe", label: "Maybe", icon: "help" },
  { vote: "out", label: "Can't", icon: "close" },
];

/** A short crossfade when a count changes; an instant swap under Reduce Motion. */
function Crossfade({ value, style }: { value: string; style: object }) {
  const reduced = useReducedMotion();
  const [previous, setPrevious] = useState<string | null>(null);
  const shown = useRef(value);
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (shown.current === value) return;
    const before = shown.current;
    shown.current = value;
    fade.stopAnimation();
    if (reduced) { setPrevious(null); fade.setValue(1); return; }
    setPrevious(before);
    fade.setValue(0);
    const animation = Animated.timing(fade, { toValue: 1, duration: 160, easing: Easing.out(Easing.quad), useNativeDriver: true });
    animation.start(({ finished }) => { if (finished) setPrevious(null); });
    return () => animation.stop();
  }, [value, reduced, fade]);
  return (
    <View>
      <Animated.Text style={[style, { opacity: fade }]}>{value}</Animated.Text>
      {previous !== null && (
        <Animated.Text aria-hidden importantForAccessibility="no-hide-descendants"
          style={[style, { position: "absolute", left: 0, top: 0, opacity: fade.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}>
          {previous}
        </Animated.Text>
      )}
    </View>
  );
}

export type PlanCardProps = {
  /**
   * `card` is the chat card. `page` is the same answering controls for the plan
   * page, without the title, status pill, details link or card chrome (the page
   * has its own), and with a read-only summary in place of the chips once
   * voting has closed.
   */
  variant?: "card" | "page";
  entry: CardEntry;
  me: Me;
  memberCount: number;
  /** Set when the whole group is read-only (archived), with the reason to show. */
  readOnlyReason?: string | null;
  /** Bumped by the plan strip; each change tints the card briefly. */
  highlight?: number;
  onVote: (planId: string, vote: Vote) => void;
  onTogglePref: (planId: string, index: number) => void;
  onDismiss: (planId: string) => void;
};

/**
 * A plan inside the conversation: vote and pick times without leaving the chat.
 * Layout is fixed per state, so a vote changes colours and counts but never
 * moves a neighbouring control.
 */
export const PlanCard = memo(function PlanCard({
  variant = "card", entry, me, memberCount, readOnlyReason, highlight = 0, onVote, onTogglePref, onDismiss,
}: PlanCardProps) {
  const { t } = useTheme();
  const s = useStyles();
  const reduced = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const plan = entry.server;
  const choice = displayChoice(entry, me);
  const votes = displayVotes(entry, me);
  const votable = !readOnlyReason && isVotable(plan.status);
  const tally = computeTally(votes, memberCount, { open: votable });
  const counts = optionCounts(votes, plan.preferred_windows.length);
  const settled = settledWindow(plan);
  // The status pill already says why a plan is closed; only an archived group adds news.
  const closedReason = readOnlyReason ?? null;
  const timesEditable = votable && canChangeTimes(plan.status);
  const stacked = fontScale >= 1.4;

  // Only the first few times show until asked; the card opens out when the member's own pick or the settled time is hidden.
  const total = plan.preferred_windows.length;
  const hiddenTimes = hiddenTimeCount(total);
  const [expanded, setExpanded] = useState(() => timesOpened(plan.id) || startsExpanded(total, choice.prefs, settled));
  const setTimesOpen = (open: boolean) => { setExpanded(open); rememberTimes(plan.id, open); };
  const ownPickHidden = startsExpanded(total, choice.prefs, null);
  const hadOwnPickHidden = useRef(ownPickHidden);
  useEffect(() => {
    // A pick that arrives later (from another device, or once the votes load) opens the card once.
    if (ownPickHidden && !hadOwnPickHidden.current) { setExpanded(true); rememberTimes(plan.id, true); }
    hadOwnPickHidden.current = ownPickHidden;
  }, [ownPickHidden, plan.id]);
  // Leaving the conversation forgets which cards were opened out.
  const navigation = useContext(NavigationContext);
  useEffect(() => navigation?.addListener("beforeRemove", forgetOpenedTimes), [navigation]);

  // A brief surface tint when the plan strip points here. None under Reduce Motion.
  const tint = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!highlight || reduced) return;
    tint.stopAnimation();
    tint.setValue(0);
    const animation = Animated.sequence([
      Animated.timing(tint, { toValue: 1, duration: 150, easing: Easing.out(Easing.quad), useNativeDriver: false }),
      Animated.timing(tint, { toValue: 0, duration: 450, easing: Easing.in(Easing.quad), useNativeDriver: false }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [highlight, reduced, tint]);

  const meta = [
    plan.budget_per_head_cents != null ? `${planMoney(plan.budget_per_head_cents)} each` : null,
    plan.organiser_name ? `by ${plan.organiser_name}` : null,
  ].filter(Boolean).join(" · ");

  const timeHint = !timesEditable || plan.preferred_windows.length === 0 ? null
    : choice.vote === null && choice.prefs.length > 0 ? "Vote to save these times."
    : choice.vote === "out" ? "Times count once you're in or maybe."
    : "Tap the times you can make, best first.";

  const page = variant === "page";

  if (!votable && !page) {
    const summary = closedSummary(plan, choice, tally);
    return (
      <Animated.View
        style={[s.card, s.cardCompact, { backgroundColor: tint.interpolate({ inputRange: [0, 1], outputRange: [t.surface, t.violetSoft] }) }]}
      >
        <View style={s.head}>
          <View accessible accessibilityLabel={closedCardLabel(plan.title, plan.status, summary, plan.paid)} style={s.compactBody}>
            <Text accessibilityRole="header" style={s.compactTitle}>{plan.title}</Text>
            <Text style={s.tallyText}>{summary}</Text>
            {closedReason && <Text style={s.hint}>{closedReason}</Text>}
          </View>
          <Pill label={statusCopy(plan.status, plan.paid)} tone={statusTone(plan.status)} />
        </View>
        <Touchable surfaceFeedback accessibilityLabel={`Details for ${plan.title}`}
          onPress={() => router.push(`/requests/${plan.id}`)} style={s.details}>
          <View style={s.detailsInner}>
            <Text style={s.detailsText}>Details</Text>
            <Ionicons name="arrow-forward" size={16} color={t.violet} />
          </View>
        </Touchable>
      </Animated.View>
    );
  }

  const tabbable = Math.max(0, CHIPS.findIndex((c) => c.vote === choice.vote));
  // Web only: arrow keys move focus between the answers; Space or Enter picks one.
  const onGroupKeyDown = (e: { key: string; target: unknown; currentTarget: unknown; preventDefault: () => void }) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    const group = e.currentTarget as HTMLElement;
    const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'));
    const at = radios.findIndex((r) => r === e.target || r.contains(e.target as Node));
    if (at < 0 || radios.length === 0) return;
    e.preventDefault();
    radios[(at + step + radios.length) % radios.length]!.focus();
  };

  return (
    <Animated.View
      style={page ? s.pageRoot : [s.card, { backgroundColor: tint.interpolate({ inputRange: [0, 1], outputRange: [t.surface, t.violetSoft] }) }]}
    >
      {!page && (
        <View style={s.head}>
          <Text accessibilityRole="header" style={s.title}>{plan.title}</Text>
          <Pill label={statusCopy(plan.status, plan.paid)} tone={statusTone(plan.status)} />
        </View>
      )}
      {!page && !!meta && <Text style={s.meta}>{meta}</Text>}

      {plan.preferred_windows.length > 0 && (
        <View style={s.times}>
          {plan.preferred_windows.map((w, i) => {
            if (!isTimeShown(i, expanded)) return null;
            const label = windowLabel(w);
            const countText = `${counts[i]} ${counts[i] === 1 ? "person" : "people"}`;
            if (!timesEditable) {
              const chosen = settled === i;
              return (
                <View key={i} accessible accessibilityLabel={`${label}${chosen ? ", chosen time" : ""}`}
                  accessibilityValue={{ text: countText }} style={[s.option, chosen && s.optionChosen]}>
                  <Ionicons name={chosen ? "checkmark-circle" : "time-outline"} size={20} color={chosen ? t.violet : t.dim} />
                  <View style={s.optionBody}>
                    <Text style={[s.optionText, settled !== null && !chosen && { color: t.dim }]}>{label}</Text>
                    {chosen && <Text style={s.optionNote}>Chosen time</Text>}
                  </View>
                  <Text style={s.count}>{counts[i]}</Text>
                </View>
              );
            }
            const rank = choice.prefs.indexOf(i);
            const picked = rank >= 0;
            return (
              <Touchable key={i} accessibilityRole="checkbox" checked={picked} haptic="none" surfaceFeedback
                accessibilityLabel={label}
                accessibilityValue={{ text: `${picked ? `Choice ${rank + 1}. ` : ""}${countText} can make it` }}
                onPress={() => onTogglePref(plan.id, i)} style={[s.optionTouch, picked && s.optionPicked]}>
                <View style={s.optionRow}>
                  <Ionicons name={picked ? "checkbox" : "square-outline"} size={22} color={picked ? t.violet : t.muted} />
                  <Text style={s.optionText}>{label}</Text>
                  {/* Same width picked or not, so the count never moves. */}
                  <Text aria-hidden importantForAccessibility="no-hide-descendants" selectable={false} style={s.rank}>
                    {picked ? `#${rank + 1}` : ""}
                  </Text>
                  <Crossfade value={String(counts[i])} style={s.count} />
                </View>
              </Touchable>
            );
          })}
          {hiddenTimes > 0 && (
            <Touchable accessibilityRole="button" expanded={expanded} haptic="none" surfaceFeedback
              accessibilityLabel={expanded ? FEWER_TIMES_LABEL : moreTimesLabel(hiddenTimes)}
              onPress={() => setTimesOpen(!expanded)} style={s.moreTimes}>
              <View style={s.moreTimesInner}>
                <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={t.violet} />
                <Text style={s.moreTimesText}>{expanded ? FEWER_TIMES_LABEL : moreTimesLabel(hiddenTimes)}</Text>
              </View>
            </Touchable>
          )}
          {timeHint && <Text style={s.hint}>{timeHint} Singapore time.</Text>}
          {!timeHint && <Text style={s.hint}>Singapore time.</Text>}
        </View>
      )}

      {votable && <View accessibilityRole="radiogroup" accessibilityLabel={`Your answer for ${plan.title}`}
        style={[s.chips, stacked && s.chipsStacked]}
        {...(Platform.OS === "web" ? { onKeyDown: onGroupKeyDown } : {})}>
        {CHIPS.map((c, ci) => {
          const on = choice.vote === c.vote;
          return (
            // The wrapper takes the row's share: Touchable styles its inner view, not its hit area.
            <View key={c.vote} style={!stacked && s.chipFlex}>
              <Touchable accessibilityRole="radio" checked={on} selected={on} haptic="medium"
                accessibilityLabel={c.label} disabled={!votable}
                {...(Platform.OS === "web" ? { focusable: ci === tabbable } : {})}
                onPress={() => onVote(plan.id, c.vote)} style={[s.chip, on && s.chipOn]}>
                <View style={s.chipInner}>
                  <Ionicons name={c.icon} size={16} color={on ? t.onViolet : t.text} />
                  <Text style={[s.chipText, on && { color: t.onViolet }]}>{c.label}</Text>
                </View>
              </Touchable>
            </View>
          );
        })}
      </View>}

      {!votable && (
        <View accessible style={s.closed}>
          <Text style={s.tallyText}>{closedSummary(plan, choice, tally)}</Text>
          <Text style={s.hint}>{readOnlyReason ?? votingClosedReason(plan.status)}</Text>
        </View>
      )}

      {!page && (
        <View style={s.tally} accessible accessibilityLabel={tallySentence(tally)}>
          {tally.inPeople.length > 0 && (
            <AvatarStack size={28} max={5}
              people={tally.inPeople.map((p) => ({ id: p.id, display_name: p.display_name, avatar_url: p.avatar_url }))} />
          )}
          <Crossfade value={tallyText(tally)} style={s.tallyText} />
        </View>
      )}

      {!page && (
        <Touchable surfaceFeedback accessibilityLabel={`Details for ${plan.title}`}
          onPress={() => router.push(`/requests/${plan.id}`)} style={s.details}>
          <View style={s.detailsInner}>
            <Text style={s.detailsText}>Details</Text>
            <Ionicons name="arrow-forward" size={16} color={t.violet} />
          </View>
        </Touchable>
      )}

      {entry.notice && (
        <View accessibilityLiveRegion="polite" style={[s.notice, entry.notice === STALE_PLAN_NOTICE ? s.noticeWarn : s.noticeBad]}>
          <Text style={[s.noticeText, { color: entry.notice === STALE_PLAN_NOTICE ? t.amber : t.red }]}>{entry.notice}</Text>
          <Touchable haptic="none" accessibilityLabel="Dismiss message" onPress={() => onDismiss(plan.id)} style={s.noticeClose}>
            <Ionicons name="close" size={18} color={t.muted} />
          </Touchable>
        </View>
      )}
    </Animated.View>
  );
});

const useStyles = makeStyles((t) => ({
  card: { width: "100%", maxWidth: 560, alignSelf: "center", marginVertical: space.md, padding: space.lg, gap: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: t.border },
  pageRoot: { gap: space.md },
  closed: { gap: space.xs },
  cardCompact: { gap: space.xs, paddingVertical: space.md },
  compactBody: { gap: space.xs, flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  compactTitle: { ...type.heading, color: t.text },
  head: { flexDirection: "row", alignItems: "flex-start", flexWrap: "wrap", gap: space.sm },
  title: { ...type.heading, color: t.text, flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  meta: { ...type.small, color: t.muted, fontVariant: ["tabular-nums"] },
  times: { gap: space.xs },
  option: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm, minHeight: 48, flexDirection: "row", alignItems: "center", gap: space.md },
  optionTouch: { borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm, minHeight: 48, justifyContent: "center" },
  optionRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  optionPicked: { backgroundColor: t.violetSoft },
  optionChosen: { backgroundColor: t.violetSoft },
  optionBody: { flex: 1, gap: 2 },
  optionText: { ...type.small, color: t.text, flex: 1 },
  optionNote: { ...type.micro, color: t.violet, letterSpacing: 0 },
  rank: { ...type.micro, color: t.violet, letterSpacing: 0, fontVariant: ["tabular-nums"], minWidth: 22, textAlign: "right" },
  count: { ...type.smallMed, color: t.muted, fontVariant: ["tabular-nums"], minWidth: 20, textAlign: "right" },
  hint: { ...type.micro, color: t.muted, letterSpacing: 0, lineHeight: 17 },
  moreTimes: { alignSelf: "flex-start", borderRadius: radius.md },
  moreTimesInner: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.md, minHeight: 48 },
  moreTimesText: { ...type.smallMed, color: t.violet },
  chips: { flexDirection: "row", gap: space.sm },
  chipsStacked: { flexDirection: "column" },
  chip: { borderRadius: radius.md, backgroundColor: t.surfaceAlt, minHeight: 48, justifyContent: "center", paddingHorizontal: space.md },
  chipFlex: { flex: 1 },
  chipOn: { backgroundColor: t.violet },
  chipInner: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  chipText: { ...type.smallMed, color: t.text },
  tally: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.sm, minHeight: 28 },
  tallyText: { ...type.small, color: t.muted, fontVariant: ["tabular-nums"] },
  details: { alignSelf: "flex-start", borderRadius: radius.md },
  detailsInner: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: space.xs, minHeight: 48 },
  detailsText: { ...type.smallMed, color: t.violet },
  notice: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.md, paddingLeft: space.md },
  noticeWarn: { backgroundColor: t.amberSoft },
  noticeBad: { backgroundColor: t.redSoft },
  noticeText: { ...type.small, flex: 1, paddingVertical: space.sm },
  noticeClose: { alignItems: "center" },
}));
