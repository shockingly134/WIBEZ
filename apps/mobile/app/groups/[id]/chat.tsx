import * as Crypto from "expo-crypto";
import { useIsFocused } from "@react-navigation/native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, Animated, Easing, FlatList, KeyboardAvoidingView,
  Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { statusCopy } from "@/lib/plan-card";
import { useReducedMotion } from "@/lib/motion";
import { confirmAction } from "@/lib/dialog";
import * as Haptics from "expo-haptics";
import { REACTIONS, dayLabel, groupMessages, withinEditWindow, mergeMessages,
  type ChatMessage,
} from "@wibez/core";
import { api, onSessionChange } from "@/lib/session";
import { chat } from "@/lib/chat";
import { ASSISTANT_DRAFT_A11Y, ASSISTANT_DRAFT_LABEL, isAssistantDraft } from "@/lib/chat-labels";
import { useApi } from "@/lib/use-api";
import { usePlanCards } from "@/lib/use-plan-cards";
import { mergePlanCards, type StreamItem } from "@/lib/plan-card";
import { stripPlans } from "@/lib/upcoming-plans";
import { revealStep } from "@/lib/plan-page";
import { PlanCard } from "@/components/plan-card";
import { SuggestionCard } from "@/components/suggestion-card";
import { BookingReviewCard } from "@/components/booking-review-view";
import { bookingReviewCardMeta } from "@/lib/booking-review";
import { suggestionCardMeta } from "@/lib/plan-suggestions";
import { Avatar, Empty, ErrorNotice, Loading, Screen } from "@/components/ui";
import { ChatPalette, makeStyles, radius, space, type, useTheme } from "@/components/theme";

type Row = ReturnType<typeof groupMessages>[number] & { pending?: boolean; failed?: boolean };
type Item = StreamItem<Row>;

/** The size of the first history page the chat transport loads (`src/lib/chat.ts`). */
const FIRST_PAGE = 80;
const OLDER_PAGE = 50;

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-SG", {
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Singapore",
  });

/** A centred note. Joins, status changes — things that are not anyone's words. */
function SystemNote({ body }: { body: string }) {
  const styles = useStylesSheet();
  return (
    <View style={styles.systemWrap}>
      <Text style={styles.systemText}>{body}</Text>
    </View>
  );
}

function DayDivider({ label }: { label: string }) {
  const styles = useStylesSheet();
  return (
    <View style={styles.dayWrap}>
      <Text style={styles.dayText}>{label}</Text>
    </View>
  );
}

function Reactions({ message, onToggle, mine }: {
  message: ChatMessage; onToggle: (emoji: string) => void; mine: boolean;
}) {
  const styles = useStylesSheet();
  if (message.reactions.length === 0) return null;
  return (
    <View style={[styles.reactions, mine && { justifyContent: "flex-end" }]}>
      {message.reactions.map((r) => (
        <Pressable
          key={r.emoji}
          onPress={() => onToggle(r.emoji)}
          style={[styles.reaction, r.mine && styles.reactionMine]}
          hitSlop={4}
        >
          <Text style={styles.reactionEmoji}>{r.emoji}</Text>
          {r.count > 1 && <Text style={styles.reactionCount}>{r.count}</Text>}
        </Pressable>
      ))}
    </View>
  );
}

/**
 * Long-press sheet: the reactions row, then what you can do with the message.
 * One gesture, everything it could lead to — the shape every chat app uses.
 */
function MessageSheet({
  message, mine, canEdit, onPick, onReply, onEdit, onDelete, onPin, onClose,
}: {
  message: ChatMessage | null; mine: boolean; canEdit: boolean;
  onPick: (emoji: string) => void;
  onReply: () => void; onEdit: () => void; onDelete: () => void; onPin: () => void;
  onClose: () => void;
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const pop = useRef(new Animated.Value(0)).current;
  const visible = message !== null;
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) { pop.setValue(visible ? 1 : 0); return; }
    Animated.timing(pop, {
      toValue: visible ? 1 : 0, duration: visible ? 200 : 120,
      easing: visible ? Easing.out(Easing.back(1.4)) : Easing.in(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [visible, pop, reduced]);

  const actions: { icon: keyof typeof Ionicons.glyphMap; label: string;
                   onPress: () => void; danger?: boolean }[] = [
    { icon: "arrow-undo-outline", label: "Reply", onPress: onReply },
    ...(message?.pinned_at
      ? [{ icon: "pin" as const, label: "Unpin", onPress: onPin }]
      : [{ icon: "pin-outline" as const, label: "Pin", onPress: onPin }]),
    ...(canEdit ? [{ icon: "create-outline" as const, label: "Edit", onPress: onEdit }] : []),
    ...(mine ? [{ icon: "trash-outline" as const, label: "Delete",
                  onPress: onDelete, danger: true }] : []),
  ];

  return (
    <Modal transparent visible={visible} animationType={reduced ? "none" : "fade"} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Animated.View style={[styles.sheet, {
          opacity: pop,
          transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }) }],
        }]}>
          <View style={styles.picker}>
            {REACTIONS.map((emoji) => (
              <Pressable key={emoji} onPress={() => onPick(emoji)} style={styles.pickerItem}>
                <Text style={styles.pickerEmoji}>{emoji}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.actions}>
            {actions.map((a) => (
              <Pressable key={a.label} onPress={a.onPress} style={styles.action}>
                <Ionicons name={a.icon} size={18} color={a.danger ? t.red : t.text} />
                <Text style={[styles.actionLabel, a.danger && { color: t.red }]}>{a.label}</Text>
              </Pressable>
            ))}
          </View>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

function Bubble({ row, mine, onLongPress, onToggleReaction }: {
  row: Row; mine: boolean;
  onLongPress: () => void; onToggleReaction: (emoji: string) => void;
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { message, firstOfBurst, lastOfBurst } = row;
  const isHost = message.kind === "host";

  /** Square off the corner that faces the previous bubble in a burst. */
  const corners = mine
    ? { borderBottomRightRadius: lastOfBurst ? radius.lg : 6,
        borderTopRightRadius: firstOfBurst ? radius.lg : 6 }
    : { borderBottomLeftRadius: lastOfBurst ? radius.lg : 6,
        borderTopLeftRadius: firstOfBurst ? radius.lg : 6 };

  const meta = (
    <View style={styles.metaRow}>
      {message.pinned_at && (
        <Ionicons name="pin" size={10}
                  color={mine ? t.onBrandSoft : t.dim} />
      )}
      {isAssistantDraft(message) && (
        // t.blue is the assistant accent (see assistant-design.ts); on the brand
        // bubble it would lose contrast, so own messages use the meta white.
        <Text
          accessible
          accessibilityLabel={ASSISTANT_DRAFT_A11Y}
          style={[styles.time, { color: mine ? t.onBrandSoft : t.blue, fontWeight: "600" }]}
        >
          {ASSISTANT_DRAFT_LABEL}
        </Text>
      )}
      {message.edited_at && (
        <Text style={[styles.time, mine && { color: t.onBrandSoft }]}>
          edited
        </Text>
      )}
      <Text style={[styles.time, mine && { color: t.onBrandSoft }]}>
        {clock(message.created_at)}
      </Text>
      {mine && (
        <Ionicons
          name={row.pending ? "time-outline" : row.failed ? "alert-circle" : "checkmark-done"}
          size={13}
          color={row.failed ? t.red : t.onBrandSoft}
        />
      )}
    </View>
  );

  return (
    <View style={[
      styles.bubbleRow,
      mine ? { justifyContent: "flex-end" } : { justifyContent: "flex-start" },
      { marginTop: firstOfBurst ? space.md : 2 },
    ]}>
      {!mine && (
        <View style={styles.gutter}>
          {lastOfBurst && (
            <Avatar name={message.author_name} url={message.avatar_url} size={28} />
          )}
        </View>
      )}

      <View style={{ maxWidth: "80%", flexShrink: 1 }}>
        {!mine && firstOfBurst && (
          <Text style={[styles.author, isHost && { color: t.brandText }]}>
            {isHost ? `${message.author_name} · host` : message.author_name}
          </Text>
        )}

        <Pressable
          accessibilityRole="button" accessibilityLabel="Message actions"
          onPress={onLongPress}
          onLongPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
            onLongPress();
          }}
          delayLongPress={280}
        >
          {mine ? (
            <View style={[styles.bubble, corners, { backgroundColor: t.brand }, row.pending && { opacity: 0.6 }]}>
              {/* Inside the bubble, not above it: on an outgoing message the
                  quote's light text has to sit on the bubble, not on the page. */}
              {message.reply_to && (
                <View style={[styles.quote, styles.quoteMine]}>
                  <Text style={[styles.quoteName, { color: t.onBrand }]}
                        numberOfLines={1}>
                    {message.reply_to.author_name}
                  </Text>
                  <Text style={[styles.quoteBody, { color: t.onBrandSoft }]}
                        numberOfLines={1}>
                    {message.reply_to.deleted ? "Message deleted" : message.reply_to.body}
                  </Text>
                </View>
              )}
              <Text style={[styles.bodyMine, message.deleted && styles.tombstone]}>
                {message.deleted ? "This message was deleted" : message.body}
              </Text>
              {meta}
            </View>
          ) : (
            <View style={[
              styles.bubble,
              corners,
              { backgroundColor: isHost ? t.brandSoft : t.surface },
            ]}>
              {message.reply_to && (
                <View style={styles.quote}>
                  <Text style={styles.quoteName} numberOfLines={1}>
                    {message.reply_to.author_name}
                  </Text>
                  <Text style={styles.quoteBody} numberOfLines={1}>
                    {message.reply_to.deleted ? "Message deleted" : message.reply_to.body}
                  </Text>
                </View>
              )}
              <Text style={[styles.body, message.deleted && styles.tombstone]}>
                {message.deleted ? "This message was deleted" : message.body}
              </Text>
              {meta}
            </View>
          )}
        </Pressable>

        <Reactions message={message} onToggle={onToggleReaction} mine={mine} />
      </View>
    </View>
  );
}

/** The chat screen sits on its own sky (light) or navy (dark) palette; the rest of the app stays warm. */
export default function ChatScreen() {
  return <ChatPalette><ChatScreenBody /></ChatPalette>;
}

function ChatScreenBody() {
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id, reveal } = useLocalSearchParams<{ id: string; reveal?: string }>();
  const focused = useIsFocused();
  const sendIntent = useRef<{ body: string; reply: string | null; nonce: string } | null>(null);
  const group = useApi(() => api.getGroup(id!), [id]);
  const me = useApi(() => api.me(), []);
  const meCard = useMemo(() => me.data
    ? { id: me.data.id, display_name: me.data.display_name, avatar_url: me.data.avatar_url ?? null }
    : null, [me.data]);
  const cards = usePlanCards(id, meCard);
  const refreshCards = cards.refresh;
  const planList = cards.state.order.map(planId => cards.state.plans[planId]!.server);
  // Upcoming plans first, then plans still being organised (plan policy). Hidden behind the "Active plans" button.
  const stripList = stripPlans(planList);
  const [showPlans, setShowPlans] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [pending, setPending] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState<ChatMessage | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [pinned, setPinned] = useState<ChatMessage[]>([]);
  const [typing, setTyping] = useState<{ user_id: string; display_name: string }[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reachedStart, setReachedStart] = useState(false);
  const listRef = useRef<FlatList<Item>>(null);
  /** Per-plan counters; bumping one tints that card briefly. */
  const [highlights, setHighlights] = useState<Record<string, number>>({});
  /**
   * A plan to show whose card may not be on screen yet: from the plan strip, or
   * from a `reveal` link. `olderPages` counts the history pages pulled for it;
   * `awaitUntil` is how long to wait for a plan just made to reach the card
   * list (null until everything has loaded, 0 for no wait).
   */
  const scrollTarget = useRef<{ planId: string; olderPages: number; awaitUntil: number | null } | null>(null);
  /** A scroll to a card that is waiting for the list to measure; a drag by the member cancels it. */
  const pendingScroll = useRef<string | null>(null);
  const scrollRetries = useRef(0);
  /** The list has been laid out with content. scrollToIndex before that has nothing to measure. */
  const [listLaidOut, setListLaidOut] = useState(false);
  const revealed = useRef<string | null>(null);
  const [identity, setIdentity] = useState(0);
  const [reloadChat, setReloadChat] = useState(0);
  const nearBottom = useRef(true);
  const [pinPreview, setPinPreview] = useState(false);
  const generation = useRef(0);
  const resetIdentityState = useCallback(() => {
    generation.current++;
    setMessages(null); setPending([]); setDraft(""); setSending(false);
    setPinned([]); setTyping([]); setActing(null); setReplyTo(null); setEditing(null);
    setPinPreview(false); setLoadingOlder(false); setReachedStart(false); setError(null); setListLaidOut(false);
    sendIntent.current = null; nearBottom.current = true;
  }, []);
  useEffect(() => onSessionChange(() => { resetIdentityState(); setIdentity(v => v + 1); }), [resetIdentityState]);
  useLayoutEffect(() => {
    resetIdentityState();
    return () => { generation.current++; };
  }, [id, focused, identity, reloadChat, resetIdentityState]);

  /** Pulls the previous page when the list reaches the top of what it has. */
  const loadOlder = useCallback(async () => {
    const requestGeneration = generation.current;
    const oldest = messages?.[0];
    if (!id || !oldest || loadingOlder || reachedStart) return;
    setLoadingOlder(true);
    try {
      const older = await chat.history(id, { before: oldest.id, limit: 50 });
      if (generation.current !== requestGeneration) return;
      // A short page is the start of the conversation; no need to ask again.
      if (older.length < OLDER_PAGE) setReachedStart(true);
      if (older.length > 0) setMessages((all) => mergeMessages(older, all ?? []));
    } catch (e) {
      if (generation.current !== requestGeneration) return;
      setError(e instanceof Error ? e.message : "Could not load older messages. Scroll up to retry.");
    } finally {
      if (generation.current === requestGeneration) setLoadingOlder(false);
    }
  }, [id, messages, loadingOlder, reachedStart]);

  /** Applies a reaction locally first — a tap should never wait on a round trip. */
  const toggleReaction = useCallback(async (message: ChatMessage, emoji: string) => {
    const requestGeneration = generation.current;
    const already = message.reactions.find((r) => r.emoji === emoji && r.mine);
    const next = already ? null : emoji;
    void Haptics.selectionAsync().catch(() => undefined);

    setMessages((all) => (all ?? []).map((m) => {
      if (m.id !== message.id) return m;
      const others = m.reactions
        .map((r) => (r.mine ? { ...r, count: r.count - 1, mine: false } : r))
        .filter((r) => r.count > 0);
      if (next === null) return { ...m, reactions: others };
      const hit = others.find((r) => r.emoji === next);
      return {
        ...m,
        reactions: hit
          ? others.map((r) => r.emoji === next ? { ...r, count: r.count + 1, mine: true } : r)
          : [...others, { emoji: next, count: 1, mine: true }],
      };
    }));

    try {
      const saved = await chat.react(message.id, next);
      if (generation.current !== requestGeneration) return;
      setMessages((all) => (all ?? []).map((m) => m.id === saved.id ? saved : m));
    } catch (e) {
      if (generation.current !== requestGeneration) return;
      setError(e instanceof Error ? e.message : "Could not update reaction");
      setMessages(all => (all ?? []).map(m => m.id === message.id ? message : m));
    }
  }, []);

  useEffect(() => {
    if (!id || !focused) return;
    const requestGeneration = generation.current;
    return chat.subscribe(id, (next) => {
      if (generation.current !== requestGeneration) return;
      setMessages(next);
      setError(null);
      // Anything arriving while the thread is open has been seen.
      void api.markRead(id).catch(() => undefined);
      // Anything the server has confirmed is no longer pending.
      setPending((p) => p.filter((m) => !next.some((n) => n.client_nonce === m.client_nonce && n.author_id === m.author_id)));
    }, e => { if (generation.current === requestGeneration) setError(e.message); });
  }, [id, identity, reloadChat, focused]);

  /**
   * A heartbeat while the draft has content, rather than a start/stop pair: a
   * client that dies mid-sentence would otherwise leave someone permanently
   * "typing", and the server expires the signal on its own.
   */
  useEffect(() => {
    if (!id || !focused || group.data?.archived_at) return;
    const requestGeneration = generation.current;
    const active = draft.trim().length > 0;
    void chat.setTyping(id, active).catch(() => undefined);
    if (!active) return;
    const beat = setInterval(() => { if (generation.current === requestGeneration) void chat.setTyping(id, true).catch(() => undefined); }, 4000);
    return () => { clearInterval(beat); if (generation.current === requestGeneration) void chat.setTyping(id, false).catch(() => undefined); };
  }, [id, draft, identity, focused, reloadChat, group.data?.archived_at]);

  useEffect(() => {
    if (!id || !focused) return;
    const requestGeneration = generation.current;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const [who, pins] = await Promise.all([chat.typing(id), api.pinned(id)]);
        if (!stopped && generation.current === requestGeneration) { setTyping(who); setPinned(pins); }
      } catch { /* The message transport owns the visible connection error. */ }
      finally { if (!stopped && generation.current === requestGeneration) timer = setTimeout(() => void poll(), 4000); }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [id, identity, focused, reloadChat]);

  const send = useCallback(async () => {
    const requestGeneration = generation.current;
    const body = draft.trim();
    if (body.length === 0 || !id || !me.data || sending || group.data?.archived_at) return;

    if (!sendIntent.current || sendIntent.current.body !== body || sendIntent.current.reply !== (replyTo?.id ?? null)) {
      sendIntent.current = { body, reply: replyTo?.id ?? null, nonce: Crypto.randomUUID() };
    }
    const optimistic: ChatMessage = {
      id: `pending-${Crypto.randomUUID()}`,
      client_nonce: sendIntent.current.nonce,
      thread_id: "",
      author_id: me.data.id,
      author_name: me.data.display_name,
      avatar_url: me.data.avatar_url,
      body,
      kind: "text",
      meta: {},
      reactions: [],
      reply_to: replyTo
        ? { id: replyTo.id, author_name: replyTo.author_name,
            body: replyTo.body, deleted: replyTo.deleted }
        : null,
      edited_at: null,
      deleted: false,
      pinned_at: null,
      attachment_url: null,
      mentions: [],
      created_at: new Date().toISOString(),
    };

    // An edit replaces in place rather than adding a bubble.
    if (editing) {
      const target = editing;
      setDraft("");
      setEditing(null);
      try {
        const saved = await chat.edit(target.id, body);
        if (generation.current !== requestGeneration) return;
        setMessages((all) => (all ?? []).map((m) => m.id === saved.id ? saved : m));
      } catch (e) {
        if (generation.current !== requestGeneration) return;
        setDraft(body);
        setEditing(target);
        setError(e instanceof Error ? e.message : "Could not save that edit");
      }
      return;
    }

    const answering = replyTo;
    setDraft("");
    setReplyTo(null);
    setPending((p) => [...p, optimistic]);
    setSending(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);

    try {
      const saved = await chat.send(id, body, { reply_to: answering?.id ?? null, client_nonce: optimistic.client_nonce! });
      if (generation.current !== requestGeneration) return;
      setMessages((m) => mergeMessages(m ?? [], [saved]));
      nearBottom.current = true;
      sendIntent.current = null;
      setPending((p) => p.filter((x) => x.id !== optimistic.id));
      setError(null);
    } catch (e) {
      if (generation.current !== requestGeneration) return;
      setPending((p) => p.filter((x) => x.id !== optimistic.id));
      setDraft(body);
      setReplyTo(answering);
      setError(e instanceof Error ? e.message : "Could not send that. Try again.");
    } finally {
      if (generation.current === requestGeneration) setSending(false);
    }
  }, [draft, id, me.data, replyTo, editing, sending, group.data?.archived_at]);

  const loadedMessages = messages ?? [];
  const all = mergeMessages(loadedMessages, pending.filter(p => !loadedMessages.some(m => m.client_nonce && m.client_nonce === p.client_nonce)));
  const rows: Row[] = groupMessages(all).map((r) => ({
    ...r,
    pending: pending.some((p) => p.id === r.message.id),
  }));
  // A card waits for the history around it, unless the whole history is here.
  const items: Item[] = mergePlanCards(rows, planList, { complete: reachedStart || loadedMessages.length < FIRST_PAGE });
  const archivedReason = group.data?.archived_at ? "This group is archived, so its plans are read-only." : null;

  /** Scrolls to a plan's card and tints it. False when the card is not loaded yet. */
  const revealPlan = useCallback((planId: string, list: Item[]) => {
    const index = list.findIndex(item => item.type === "plan" && item.planId === planId);
    if (index < 0) return false;
    scrollTarget.current = null;
    pendingScroll.current = planId;
    scrollRetries.current = 0;
    nearBottom.current = false;
    listRef.current?.scrollToIndex({ index, viewPosition: 0.2, animated: !reduced });
    setHighlights(h => ({ ...h, [planId]: (h[planId] ?? 0) + 1 }));
    return true;
  }, [reduced]);
  // A link (the composer, the home screen, a notification) names the plan whose card to show.
  // Only the first load of a given link acts; the member's own scrolling is never overridden.
  useEffect(() => {
    if (!reveal || revealed.current === reveal) return;
    revealed.current = reveal;
    scrollTarget.current = { planId: reveal, olderPages: 0, awaitUntil: null };
    void refreshCards();
  }, [reveal, refreshCards]);
  // Wait until messages, the member and the plan cards have all loaded, then
  // scroll to the card, pulling older history first if the card is older than
  // the loaded page, or open the plan's own page if it is not in this chat.
  useEffect(() => {
    const target = scrollTarget.current;
    if (!target) return;
    const ready = !!messages && !!me.data && cards.state.loaded && listLaidOut;
    if (ready && target.awaitUntil === null) target.awaitUntil = Date.now() + 8000;
    const step = revealStep({
      ready,
      cardShown: items.some(item => item.type === "plan" && item.planId === target.planId),
      planKnown: !!cards.state.plans[target.planId],
      // A plan just made in the composer reaches the card list on the next refresh.
      awaitingNewPlan: (target.awaitUntil ?? 0) > Date.now(),
      reachedStart, olderPagesLoaded: target.olderPages, loadingOlder,
    });
    if (step === "scroll") revealPlan(target.planId, items);
    else if (step === "older") { target.olderPages += 1; void loadOlder(); }
    else if (step === "open_plan") {
      scrollTarget.current = null;
      router.push(`/requests/${target.planId}`);
    }
  });

  if ((!messages && error) || me.error || group.error) return <Screen><ErrorNotice message={error ?? me.error ?? group.error ?? "Could not load chat"} onRetry={() => { setReloadChat(v => v + 1); void me.reload(); void group.reload(); }} /></Screen>;
  if (!messages || !me.data) return <Screen><Loading /></Screen>;


  return (
    <Screen>
      {/* The profile header is the single entrance to members and group controls. */}
      <Stack.Screen
        options={{
          // The header shares the chat's sky surface, so the screen reads as one piece.
          headerStyle: { backgroundColor: t.bg },
          headerTitle: () => (
            <Pressable
              onPress={() => router.push(`/groups/${id}/details`)}
              accessibilityRole="button" accessibilityLabel="Open group profile and settings"
              style={styles.headerTitle}
            >
              <Avatar name={group.data?.name ?? "Group"} url={group.data?.avatar_url} size={32} />
              <View>
                <Text style={styles.headerName} numberOfLines={1}>
                  {group.data?.name ?? ""}
                </Text>
                <Text style={styles.headerMeta}>
                  {group.data?.member_count ?? 0} {group.data?.member_count === 1 ? "member" : "members"}
                </Text>
              </View>
            </Pressable>
          ),
        }}
      />
      <View style={styles.planStrip}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.planStripContent}>
          {stripList.length > 0 && <Pressable accessibilityRole="button" accessibilityState={{ expanded: showPlans }}
            accessibilityLabel={showPlans ? "Hide active plans" : `Show ${stripList.length} active ${stripList.length === 1 ? "plan" : "plans"}`}
            style={styles.planChip} onPress={() => setShowPlans(v => !v)}>
            <Ionicons name="calendar-outline" size={16} color={t.violet} />
            <Text style={styles.planChipTitle}>{`Active plans · ${stripList.length}`}</Text>
            <Ionicons name={showPlans ? "chevron-up" : "chevron-down"} size={14} color={t.dim} />
          </Pressable>}
          {showPlans && stripList.map(plan => <Pressable key={plan.id} accessibilityRole="button"
            accessibilityLabel={`Show plan ${plan.title} in the chat`} style={styles.planChip}
            onPress={() => { scrollTarget.current = { planId: plan.id, olderPages: 0, awaitUntil: 0 }; revealPlan(plan.id, items); }}>
            <Ionicons name="calendar-outline" size={16} color={t.violet} />
            <Text style={styles.planChipTitle} numberOfLines={1}>{plan.title}</Text>
            <Text style={styles.planChipStatus}>{statusCopy(plan.status, plan.paid)}</Text>
            <Ionicons name="chevron-down" size={14} color={t.dim} />
          </Pressable>)}
          {cards.error && !cards.state.loaded && <Pressable accessibilityRole="button" style={styles.planChip} onPress={() => void cards.refresh()}><Text style={styles.planChipTitle}>Plans unavailable · Retry</Text></Pressable>}
          {!group.data?.archived_at && <Pressable accessibilityRole="button" accessibilityLabel="Create another plan"
            style={styles.planChip} onPress={() => router.push(`/groups/${id}/plan`)}>
            <Ionicons name="add" size={18} color={t.violet} />
            <Text style={styles.planChipTitle}>{stripList.length ? "New plan" : "Plan something"}</Text>
          </Pressable>}
        </ScrollView>
      </View>
      {pinned.length > 0 && (
        <Pressable
          style={styles.pinnedBar}
          accessibilityRole="button" accessibilityLabel="View pinned messages"
          onPress={() => setPinPreview(true)}
        >
          <Ionicons name="pin" size={14} color={t.amber} />
          <Text style={styles.pinnedBody} numberOfLines={1}>{pinned[0]!.body}</Text>
          {pinned.length > 1 && (
            <Text style={styles.typingText}>+{pinned.length - 1}</Text>
          )}
        </Pressable>
      )}

      <Modal visible={pinPreview} transparent animationType={reduced ? "none" : "fade"} onRequestClose={() => setPinPreview(false)}>
        <View style={styles.backdrop}><View style={[styles.actions, { width: "90%", maxHeight: "75%", padding: space.lg }]}>
          <Text style={styles.headerName}>Pinned messages</Text>
          <FlatList data={pinned} keyExtractor={m => m.id} renderItem={({ item }) => <View style={{ paddingVertical: space.md }}><Text style={styles.author}>{item.author_name}</Text><Text style={styles.body}>{item.body}</Text></View>} />
          <Pressable accessibilityRole="button" onPress={() => setPinPreview(false)} style={styles.action}><Text style={styles.actionLabel}>Close</Text></Pressable>
        </View></View>
      </Modal>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={92}
      >
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(item) => item.key}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            // Variable-height rows: jump near it, then land exactly once it is measured.
            const wanted = pendingScroll.current;
            listRef.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
            setTimeout(() => {
              // Skip the retry if the member has taken over the scrolling meanwhile.
              if (!wanted || pendingScroll.current !== wanted) return;
              if (scrollRetries.current++ >= 8) { pendingScroll.current = null; return; }
              listRef.current?.scrollToIndex({ index, viewPosition: 0.2, animated: !reduced });
            }, 120);
          }}
          onScrollBeginDrag={() => { pendingScroll.current = null; scrollTarget.current = null; }}
          contentContainerStyle={styles.list}
          onContentSizeChange={(_width, height) => {
            if (height > 0) setListLaidOut(true);
            if (!loadingOlder && nearBottom.current) listRef.current?.scrollToEnd({ animated: false });
          }}
          onScroll={(e) => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            nearBottom.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 100;
            if (contentOffset.y < 60) void loadOlder();
          }}
          scrollEventThrottle={64}
          ListHeaderComponent={
            <View style={[styles.intro, items.length > 0 && { paddingBottom: 0, gap: 0 }]}>
              {loadingOlder && <ActivityIndicator color={t.dim} style={{ marginBottom: space.md }} />}
              {items.length === 0 && <Avatar name={group.data?.name ?? "Group"} size={56} />}
              {items.length === 0 && <Text style={styles.introTitle}>{group.data?.name ?? ""}</Text>}

            </View>
          }
          ListEmptyComponent={
            <Empty
              title="No messages yet"
              body="Say something to get the plan started."
            />
          }
          renderItem={({ item: entry }) => {
            if (entry.type === "plan") {
              const card = cards.state.plans[entry.planId];
              if (!card || !meCard) return null;
              return (
                <>
                  {entry.dayBreak && <DayDivider label={dayLabel(entry.created_at)} />}
                  <PlanCard entry={card} me={meCard} memberCount={cards.state.memberCount}
                    readOnlyReason={archivedReason} highlight={highlights[entry.planId] ?? 0}
                    onVote={cards.vote} onTogglePref={cards.togglePref} onDismiss={cards.dismiss} />
                </>
              );
            }
            const item = entry.row;
            // W's shared options render as one card, from the message's meta; the card loads its own content.
            const bookingReview = bookingReviewCardMeta(item.message);
            if (bookingReview) {
              return (
                <>
                  {item.dayBreak && <DayDivider label={dayLabel(item.message.created_at)} />}
                  <BookingReviewCard meta={bookingReview} />
                </>
              );
            }
            const suggestions = suggestionCardMeta(item.message);
            if (suggestions) {
              return (
                <>
                  {item.dayBreak && <DayDivider label={dayLabel(item.message.created_at)} />}
                  <SuggestionCard meta={suggestions} readOnlyReason={archivedReason}
                    onChosen={(planId) => router.setParams({ reveal: planId })} />
                </>
              );
            }
            return (
            <>
              {item.dayBreak && <DayDivider label={dayLabel(item.message.created_at)} />}
              {item.message.kind === "system"
                ? <SystemNote body={item.message.body} />
                : (
                  <Bubble
                    row={item}
                    mine={item.message.author_id === me.data!.id}
                    onLongPress={() => { if (!item.message.deleted && !group.data?.archived_at && !item.pending) setActing(item.message); }}
                    onToggleReaction={(emoji) => toggleReaction(item.message, emoji)}
                  />
                )}
            </>
            );
          }}
        />

        {error && (
          <Pressable onPress={() => setError(null)} style={styles.errorBar}>
            <Text style={styles.errorText}>{error}</Text>
          </Pressable>
        )}

        <MessageSheet
          message={acting}
          mine={acting?.author_id === me.data?.id}
          canEdit={
            acting?.author_id === me.data?.id
            && !acting?.deleted
            && withinEditWindow(acting!)
          }
          onClose={() => setActing(null)}
          onPick={(emoji) => {
            if (acting) void toggleReaction(acting, emoji);
            setActing(null);
          }}
          onReply={() => { setReplyTo(acting); setActing(null); }}
          onEdit={() => {
            if (acting) { setEditing(acting); setDraft(acting.body); }
            setActing(null);
          }}
          onDelete={() => {
            const requestGeneration = generation.current;
            const target = acting;
            setActing(null);
            if (!target) return;
            confirmAction("Delete this message?", "Everyone sees that it was deleted.", async () => {
              if (generation.current !== requestGeneration) return;
              try {
                const saved = await chat.remove(target.id);
                if (generation.current !== requestGeneration) return;
                setMessages(all => (all ?? []).map(m => m.id === saved.id ? saved : m));
              } catch (e) { if (generation.current === requestGeneration) setError(e instanceof Error ? e.message : "Could not delete that"); }
            }, "Delete");
          }}
          onPin={async () => {
            const requestGeneration = generation.current;
            const target = acting;
            setActing(null);
            if (!target) return;
            try {
              const saved = await chat.pin(target.id, !target.pinned_at);
              if (generation.current !== requestGeneration) return;
              setMessages((all) => (all ?? []).map((m) => m.id === saved.id ? saved : m));
              const pins = await api.pinned(id!);
              if (generation.current === requestGeneration) setPinned(pins);
            } catch (e) {
              if (generation.current === requestGeneration) setError(e instanceof Error ? e.message : "Could not pin that");
            }
          }}
        />

        {typing.length > 0 && (
          <View style={styles.typing}>
            <Text style={styles.typingText}>
              {typing.length === 1
                ? `${typing[0]!.display_name.split(" ")[0]} is typing…`
                : `${typing.length} people are typing…`}
            </Text>
          </View>
        )}

        {(replyTo || editing) && (
          <View style={styles.banner}>
            <View style={styles.bannerBar} />
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>
                {editing ? "Editing" : `Replying to ${replyTo!.author_name}`}
              </Text>
              <Text style={styles.bannerBody} numberOfLines={1}>
                {(editing ?? replyTo)!.body}
              </Text>
            </View>
            <Pressable
              onPress={() => { setReplyTo(null); setEditing(null); setDraft(""); }}
              hitSlop={8}
            >
              <Ionicons name="close" size={18} color={t.muted} />
            </Pressable>
          </View>
        )}

        {group.data?.archived_at ? <View style={styles.banner}><Text style={styles.body}>Archived group · chat is read-only. Existing debts can still be settled.</Text></View> : <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <Pressable
            accessibilityRole="button" accessibilityLabel="Plan an activity"
            style={styles.plan}
            onPress={() => router.push(`/groups/${id}/plan`)}
            hitSlop={6}
          >
            <Ionicons name="add" size={22} color={t.muted} />
          </Pressable>

          <TextInput
            accessibilityLabel="Message"
            value={draft}
            onChangeText={setDraft}
            placeholder="Message"
            placeholderTextColor={t.dim}
            style={styles.input}
            multiline
            maxLength={4000}
          />

          <Pressable
            accessibilityRole="button" accessibilityLabel={editing ? "Save message edit" : "Send message"}
            onPress={send}
            disabled={draft.trim().length === 0 || sending}
            style={[styles.send, draft.trim().length === 0 && { opacity: 0.35 }]}
            hitSlop={6}
          >
            {sending
              ? <ActivityIndicator size="small" color={t.onBrand} />
              : <Ionicons name="arrow-up" size={20} color="#fff" />}
          </Pressable>
        </View>}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  planStrip: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
  planStripContent: { paddingHorizontal: 16, paddingVertical: 8, gap: 8 },
  planChip: { minHeight: 44, maxWidth: 300, paddingHorizontal: 12, borderRadius: 10, backgroundColor: t.surfaceAlt, flexDirection: "row", alignItems: "center", gap: 7 },
  planChipTitle: { ...type.smallMed, color: t.text, flexShrink: 1 },
  planChipStatus: { ...type.micro, color: t.muted },
  headerTitle: { flexDirection: "row", alignItems: "center", gap: space.sm },
  headerName: { ...type.bodyMed, color: t.text, maxWidth: 190 },
  headerMeta: { fontSize: 12, color: t.dim, marginTop: 1 },

  list: { paddingHorizontal: space.md, paddingVertical: space.lg, flexGrow: 1 },

  intro: { alignItems: "center", paddingHorizontal: space.xl, paddingBottom: space.xxl, gap: space.sm },
  introTitle: { ...type.title, color: t.text, marginTop: space.sm },
  introBody: { ...type.small, color: t.dim, textAlign: "center", lineHeight: 19 },

  dayWrap: { alignItems: "center", marginVertical: space.lg },
  dayText: {
    ...type.micro, color: t.dim, backgroundColor: t.surface,
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, overflow: "hidden",
  },

  systemWrap: { alignItems: "center", marginVertical: space.sm },
  systemText: { ...type.small, color: t.dim, textAlign: "center", paddingHorizontal: space.xl },

  bubbleRow: { flexDirection: "row", alignItems: "flex-end", gap: space.sm },
  gutter: { width: 28 },
  author: { ...type.micro, color: t.muted, marginBottom: 4, marginLeft: 2 },
  bubble: { borderRadius: 16, paddingHorizontal: 13, paddingVertical: 9 },
  body: { ...type.body, color: t.text, lineHeight: 21 },
  bodyMine: { ...type.body, color: t.onBrand, lineHeight: 21 },
  metaRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end",
             gap: 4, marginTop: 3 },
  time: { fontSize: 12, color: t.dim, fontVariant: ["tabular-nums"] },

  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 5 },
  reaction: {
    flexDirection: "row", alignItems: "center", gap: 3,
    backgroundColor: t.surfaceAlt, borderRadius: radius.pill,
    paddingHorizontal: 7, paddingVertical: 3,
  },
  reactionMine: { backgroundColor: t.brandSoft },
  reactionEmoji: { fontSize: 13 },
  reactionCount: { ...type.micro, color: t.muted },

  quote: {
    borderLeftWidth: 3, borderLeftColor: t.brand,
    paddingLeft: 8, paddingVertical: 2, marginBottom: 5,
  },
  quoteMine: { borderLeftColor: "rgba(31,27,22,0.5)" },
  quoteName: { ...type.micro, color: t.brandText, letterSpacing: 0 },
  quoteBody: { ...type.micro, color: t.dim, letterSpacing: 0, marginTop: 1 },
  tombstone: { opacity: 0.6 },

  sheet: { alignItems: "center", gap: space.sm },
  actions: {
    backgroundColor: t.surface, borderRadius: radius.lg,
    paddingVertical: space.xs, minWidth: 200,
    shadowColor: t.shadow, shadowOpacity: 0.16, shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 }, elevation: 8,
  },
  action: { flexDirection: "row", alignItems: "center", gap: space.md,
            paddingHorizontal: space.lg, paddingVertical: 11 },
  actionLabel: { ...type.body, color: t.text },

  banner: {
    flexDirection: "row", alignItems: "center", gap: space.sm,
    paddingHorizontal: space.md, paddingVertical: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border,
    backgroundColor: t.surfaceAlt,
  },
  bannerBar: { width: 3, alignSelf: "stretch", borderRadius: 2, backgroundColor: t.brand },
  bannerTitle: { ...type.micro, color: t.brandText, letterSpacing: 0 },
  bannerBody: { ...type.small, color: t.muted },

  pinnedBar: {
    flexDirection: "row", alignItems: "center", gap: space.sm,
    paddingHorizontal: space.md, paddingVertical: space.sm,
    backgroundColor: t.amberSoft,
  },
  pinnedBody: { ...type.small, color: t.text, flex: 1 },

  typing: { flexDirection: "row", alignItems: "center", gap: 6,
            paddingHorizontal: space.lg, paddingBottom: 6 },
  typingText: { ...type.micro, color: t.dim, letterSpacing: 0 },

  backdrop: {
    flex: 1, backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "center", justifyContent: "center",
  },
  picker: {
    flexDirection: "row", gap: space.xs,
    backgroundColor: t.surface, borderRadius: radius.pill,
    paddingHorizontal: space.sm, paddingVertical: space.sm,
    shadowColor: t.shadow, shadowOpacity: 0.16, shadowRadius: 22,
    shadowOffset: { width: 0, height: 8 }, elevation: 8,
  },
  pickerItem: { paddingHorizontal: 8, paddingVertical: 4 },
  pickerEmoji: { fontSize: 28 },

  errorBar: { backgroundColor: t.redSoft, paddingVertical: space.sm, paddingHorizontal: space.lg },
  errorText: { ...type.small, color: t.red, textAlign: "center" },

  composer: {
    flexDirection: "row", alignItems: "flex-end", gap: space.sm,
    paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border,
    backgroundColor: t.bg,
  },
  plan: {
    width: 48, height: 48, borderRadius: 12, backgroundColor: t.surfaceAlt,
    alignItems: "center", justifyContent: "center",
  },
  input: {
    flex: 1, minHeight: 38, maxHeight: 130,
    backgroundColor: t.surfaceAlt, borderRadius: 12,
    paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9,
    ...type.body, color: t.text,
  },
  send: {
    width: 48, height: 48, borderRadius: 12, backgroundColor: t.brand,
    alignItems: "center", justifyContent: "center",
  },
}));
