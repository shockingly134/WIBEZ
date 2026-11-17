import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { Vote } from "@wibez/core";
import { FadeIn, Touchable } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { useReducedMotion } from "@/lib/motion";
import { useNeedsYou } from "@/lib/use-needs-you";
import {
  ANSWERS, COLLAPSE_MS, CONFIRM_MS, PICK_TIMES_LABEL, answerLabel, confirmation, moreRow, pendingCount,
  rowView, visibleIds, type RowEntry,
} from "@/lib/needs-you";

const openChat = (groupId: string, planId: string) =>
  router.push(`/groups/${groupId}/chat?reveal=${planId}`);

/** The tabular figures the count and tallies use, so digits do not jostle as they change. */
const tabular = { fontVariant: ["tabular-nums" as const] };

function Row({ entry, last, onAnswer, onCollapse, onRemove }: {
  entry: RowEntry; last: boolean;
  onAnswer: (vote: Vote) => void; onCollapse: () => void; onRemove: () => void;
}) {
  const { t } = useTheme();
  const s = useStyles();
  const reduced = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.4;
  const { phase } = entry;
  const view = rowView(entry.plan, Date.now());
  const sending = phase.kind === "sending";

  // The confirmation stays for a few seconds, then the row folds away.
  useEffect(() => {
    if (phase.kind !== "done") return;
    const timer = setTimeout(onCollapse, CONFIRM_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.kind]);

  const measured = useRef(0);
  const height = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (phase.kind !== "collapsing") return;
    if (reduced || measured.current === 0) { onRemove(); return; }
    height.setValue(measured.current);
    const animation = Animated.timing(height, {
      toValue: 0, duration: COLLAPSE_MS, easing: Easing.out(Easing.cubic), useNativeDriver: false,
    });
    animation.start(({ finished }) => { if (finished) onRemove(); });
    return () => animation.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.kind]);

  const collapsing = phase.kind === "collapsing";
  const confirmed = phase.kind === "done" || collapsing;
  const vote = confirmed || sending ? phase.vote : null;

  return (
    <Animated.View
      onLayout={(e) => { if (!collapsing) measured.current = e.nativeEvent.layout.height; }}
      style={collapsing && !reduced && measured.current > 0
        ? { height, overflow: "hidden", opacity: height.interpolate({ inputRange: [0, measured.current], outputRange: [0, 1] }) }
        : undefined}
      accessibilityLiveRegion="polite"
    >
      <View style={[s.row, !last && s.rowRule]}>
        {confirmed ? (
          <View style={s.confirm}>
            <Ionicons name="checkmark-circle" size={20} color={t.green} />
            <Text style={s.confirmText}>{confirmation(vote!, view.title)}</Text>
            <Touchable
              accessibilityLabel={`Open ${view.title}`}
              onPress={() => openChat(view.groupId, view.planId)}
              style={s.openLink}
            >
              <Text style={s.linkText}>Open</Text>
            </Touchable>
          </View>
        ) : (
          <>
            {/* A plain vertical stack, so nothing depends on how much width is left. */}
            <View style={s.stack}>
              <Touchable
                accessibilityLabel={view.openLabel}
                onPress={() => openChat(view.groupId, view.planId)}
                style={s.body}
              >
                <Text style={s.title} numberOfLines={1}>{view.title}</Text>
                <Text style={s.detail} numberOfLines={1}>
                  {view.groupName} · <Text style={view.time.kind === "upcoming" ? undefined : s.dimText}>{view.time.label}</Text>
                </Text>
              </Touchable>

              <View style={[s.answers, stacked && s.answersStacked]}>
                {ANSWERS.map((a) => {
                  const chosen = sending && vote === a.vote;
                  return (
                    <View key={a.vote} style={s.answerSlot}>
                      <Touchable
                        accessibilityLabel={answerLabel(a.vote, view.title, view.time)}
                        disabled={sending || entry.stale}
                        onPress={() => onAnswer(a.vote)}
                        style={[s.answer, chosen && s.answerOn]}
                      >
                        <Text style={[s.answerText, chosen && s.answerTextOn]}>{a.label}</Text>
                      </Touchable>
                    </View>
                  );
                })}
              </View>

              <View style={s.foot}>
                <Text style={[s.answered, tabular]} numberOfLines={1}>{view.answered}</Text>
                <Touchable
                  accessibilityLabel={`${PICK_TIMES_LABEL} for ${view.title}`}
                  onPress={() => openChat(view.groupId, view.planId)}
                  style={s.openLink}
                >
                  <Text style={s.linkText} numberOfLines={1}>{PICK_TIMES_LABEL}</Text>
                </Touchable>
              </View>
            </View>
            {entry.notice && (
              <Text accessibilityRole="alert" style={[s.notice, entry.stale ? s.noticeWarn : s.noticeBad]}>
                {entry.notice}
              </Text>
            )}
          </>
        )}
      </View>
    </Animated.View>
  );
}

/**
 * Plans in the member's groups that are waiting for their answer, above the
 * chat list. Absent until there is something to answer: nothing is reserved
 * while loading, so the list never shifts down and back up.
 */
export function NeedsYou({ refreshKey }: { refreshKey: number }) {
  const s = useStyles();
  const { state, answer, collapse, remove } = useNeedsYou(refreshKey);
  const [expanded, setExpanded] = useState(false);

  if (state.order.length === 0) return null;
  const count = pendingCount(state);
  const shown = visibleIds(state.order, expanded);
  const more = moreRow(state.order.length, state.beyond, expanded);

  return (
    <FadeIn>
      <View style={s.section}>
        <View style={s.heading}>
          <Text accessibilityRole="header" style={s.headingText}>Needs you</Text>
          <Text style={[s.headingCount, tabular]} accessibilityLabel={`${count} waiting`}>{count}</Text>
        </View>
        <View style={s.card}>
          {shown.map((id, i) => {
            const entry = state.rows[id]!;
            return (
              <Row
                key={id}
                entry={entry}
                last={i === shown.length - 1 && !more}
                onAnswer={(vote) => void answer(id, vote)}
                onCollapse={() => collapse(id)}
                onRemove={() => remove(id)}
              />
            );
          })}
          {more?.kind === "expand" && (
            <Touchable
              accessibilityLabel={`Show ${more.label} plans waiting for you`}
              expanded={false}
              onPress={() => setExpanded(true)}
              style={s.more}
            >
              <Text style={[s.linkText, tabular]}>{more.label}</Text>
            </Touchable>
          )}
          {more?.kind === "beyond" && (
            <View style={s.more}><Text style={[s.answered, tabular]}>{more.label}</Text></View>
          )}
        </View>
      </View>
    </FadeIn>
  );
}

const useStyles = makeStyles((t) => ({
  section: { gap: space.sm },
  heading: { flexDirection: "row", alignItems: "center", gap: space.sm },
  headingText: { ...type.heading, color: t.text },
  headingCount: { ...type.micro, color: t.onViolet, backgroundColor: t.violet, borderRadius: radius.pill, minWidth: 22, textAlign: "center", paddingHorizontal: 7, paddingVertical: 2, overflow: "hidden" },
  card: { backgroundColor: t.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: t.border, overflow: "hidden" },

  row: { paddingHorizontal: space.md, paddingVertical: space.sm },
  rowRule: { borderBottomWidth: 1, borderBottomColor: t.border },
  stack: { gap: space.xs },
  body: { gap: 2, paddingVertical: space.xs },
  title: { ...type.bodyMed, color: t.text },
  detail: { ...type.small, color: t.muted },
  dimText: { color: t.dim },
  answers: { flexDirection: "row", gap: space.sm },
  answersStacked: { flexDirection: "column" },
  answerSlot: { flex: 1, minWidth: 0 },
  answer: {
    minHeight: 48, paddingHorizontal: space.sm, borderRadius: radius.md,
    backgroundColor: t.surfaceAlt, borderWidth: 1, borderColor: t.border,
    alignItems: "center", justifyContent: "center",
  },
  answerOn: { backgroundColor: t.violet, borderColor: t.violet },
  answerText: { ...type.smallMed, color: t.text },
  answerTextOn: { color: t.onViolet },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, minWidth: 0 },
  answered: { ...type.micro, letterSpacing: 0, color: t.dim, flexShrink: 1 },
  openLink: { minHeight: 48, justifyContent: "center", paddingHorizontal: space.xs, flexShrink: 1 },
  linkText: { ...type.smallMed, color: t.violet },
  notice: { ...type.small, paddingBottom: space.xs },
  noticeWarn: { color: t.amber },
  noticeBad: { color: t.red },
  confirm: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48 },
  confirmText: { ...type.bodyMed, color: t.text, flex: 1 },
  more: { minHeight: 48, alignItems: "center", justifyContent: "center", borderTopWidth: 1, borderTopColor: t.border },
}));
