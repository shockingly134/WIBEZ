import { useEffect, useRef } from "react";
import { Animated, Easing, Text, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { Vote } from "@wibez/core";
import { Touchable } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { useReducedMotion } from "@/lib/motion";
import type { useNeedsYou } from "@/lib/use-needs-you";
import {
  ANSWERS, COLLAPSE_MS, CONFIRM_MS, PICK_TIMES_LABEL, answerLabel, confirmation,
  rowView, waitingInGroup, type RowEntry,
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
      toValue: 0, duration: COLLAPSE_MS, easing: Easing.out(Easing.exp), useNativeDriver: false,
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
                {/* Under its own chat, so the group name would repeat the row above. */}
                <Text style={[s.detail, view.time.kind === "upcoming" ? undefined : s.dimText]} numberOfLines={1}>
                  {view.time.label}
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

type NeedsYou = ReturnType<typeof useNeedsYou>;

/**
 * The plans in one chat that are waiting for this member's answer, shown under
 * that chat in the list (there is no separate "Needs you" section). At most two,
 * then "N more in this chat". Absent when nothing in the chat needs an answer.
 */
export function WaitingInChat({ groupId, needs }: { groupId: string; needs: NeedsYou }) {
  const s = useStyles();
  const { state, answer, collapse, remove } = needs;
  const { shown, more } = waitingInGroup(state, groupId);
  if (shown.length === 0) return null;
  return (
    <View style={s.card} accessibilityLabel="Waiting for your answer">
      {shown.map((id, i) => (
        <Row
          key={id}
          entry={state.rows[id]!}
          last={i === shown.length - 1 && more === 0}
          onAnswer={(vote) => void answer(id, vote)}
          onCollapse={() => collapse(id)}
          onRemove={() => remove(id)}
        />
      ))}
      {more > 0 && (
        <Touchable
          accessibilityLabel={`${more} more plans waiting in this chat`}
          onPress={() => router.push(`/groups/${groupId}/chat`)}
          style={s.more}
        >
          <Text style={[s.linkText, tabular]}>{`${more} more in this chat`}</Text>
        </Touchable>
      )}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  // Indented to line up with the chat's name and last message above it.
  card: { marginLeft: 76, marginRight: space.sm, marginBottom: space.sm, backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1, borderColor: t.border, overflow: "hidden" },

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
    minHeight: 44, paddingHorizontal: space.sm, borderRadius: 10,
    backgroundColor: t.surfaceAlt, borderWidth: 1, borderColor: t.border,
    alignItems: "center", justifyContent: "center",
  },
  answerOn: { backgroundColor: t.brand, borderColor: t.brand },
  answerText: { ...type.smallMed, color: t.text },
  answerTextOn: { color: t.onBrand },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, minWidth: 0 },
  answered: { ...type.micro, letterSpacing: 0, color: t.dim, flexShrink: 1 },
  openLink: { minHeight: 44, justifyContent: "center", paddingHorizontal: space.xs, flexShrink: 1 },
  linkText: { ...type.smallMed, color: t.brandText },
  notice: { ...type.small, paddingBottom: space.xs },
  noticeWarn: { color: t.amber },
  noticeBad: { color: t.red },
  confirm: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 48 },
  confirmText: { ...type.bodyMed, color: t.text, flex: 1 },
  more: { minHeight: 48, alignItems: "center", justifyContent: "center", borderTopWidth: 1, borderTopColor: t.border },
}));
