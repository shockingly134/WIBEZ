import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Animated, Easing, FlatList, KeyboardAvoidingView, Modal,
  Platform, Pressable, StyleSheet, Text, TextInput, View,
} from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { REACTIONS, dayLabel, groupMessages, type ChatMessage } from "@wibez/core";
import { api } from "@/lib/session";
import { chat } from "@/lib/chat";
import { useApi } from "@/lib/use-api";
import { Avatar, Empty, Loading, Screen } from "@/components/ui";
import { radius, space, t, type } from "@/components/theme";

type Row = ReturnType<typeof groupMessages>[number] & { pending?: boolean; failed?: boolean };

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-SG", {
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Singapore",
  });

/** A centred note. Joins, status changes — things that are not anyone's words. */
function SystemNote({ body }: { body: string }) {
  return (
    <View style={styles.systemWrap}>
      <Text style={styles.systemText}>{body}</Text>
    </View>
  );
}

function DayDivider({ label }: { label: string }) {
  return (
    <View style={styles.dayWrap}>
      <Text style={styles.dayText}>{label}</Text>
    </View>
  );
}

function Reactions({ message, onToggle, mine }: {
  message: ChatMessage; onToggle: (emoji: string) => void; mine: boolean;
}) {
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

/** Long-press picker. A short row of options, not a keyboard. */
function ReactionPicker({ visible, onPick, onClose }: {
  visible: boolean; onPick: (emoji: string) => void; onClose: () => void;
}) {
  const pop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(pop, {
      toValue: visible ? 1 : 0, duration: visible ? 200 : 120,
      easing: visible ? Easing.out(Easing.back(1.6)) : Easing.in(Easing.quad),
      useNativeDriver: true,
    }).start();
  }, [visible, pop]);

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Animated.View style={[styles.picker, {
          opacity: pop,
          transform: [{ scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }],
        }]}>
          {REACTIONS.map((emoji, i) => (
            <Pressable key={emoji} onPress={() => onPick(emoji)} style={styles.pickerItem}>
              <Text style={styles.pickerEmoji}>{emoji}</Text>
            </Pressable>
          ))}
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

function Bubble({ row, mine, onLongPress, onToggleReaction }: {
  row: Row; mine: boolean;
  onLongPress: () => void; onToggleReaction: (emoji: string) => void;
}) {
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
      <Text style={[styles.time, mine && { color: "rgba(255,255,255,0.78)" }]}>
        {clock(message.created_at)}
      </Text>
      {mine && (
        <Ionicons
          name={row.pending ? "time-outline" : row.failed ? "alert-circle" : "checkmark-done"}
          size={13}
          color={row.failed ? t.red : "rgba(255,255,255,0.78)"}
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

      <View style={{ maxWidth: "76%" }}>
        {!mine && firstOfBurst && (
          <Text style={[styles.author, isHost && { color: t.brand }]}>
            {isHost ? `${message.author_name} · host` : message.author_name}
          </Text>
        )}

        <Pressable
          onLongPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
            onLongPress();
          }}
          delayLongPress={280}
        >
          {mine ? (
            <LinearGradient
              colors={[t.brand, t.brandDeep]}
              start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
              style={[styles.bubble, corners, row.pending && { opacity: 0.6 }]}
            >
              <Text style={styles.bodyMine}>{message.body}</Text>
              {meta}
            </LinearGradient>
          ) : (
            <View style={[
              styles.bubble,
              corners,
              { backgroundColor: isHost ? t.brandSoft : t.surface },
            ]}>
              <Text style={styles.body}>{message.body}</Text>
              {meta}
            </View>
          )}
        </Pressable>

        <Reactions message={message} onToggle={onToggleReaction} mine={mine} />
      </View>
    </View>
  );
}

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const group = useApi(() => api.getGroup(id!), [id]);
  const me = useApi(() => api.me(), []);

  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [pending, setPending] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reacting, setReacting] = useState<ChatMessage | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reachedStart, setReachedStart] = useState(false);
  const listRef = useRef<FlatList<Row>>(null);

  /** Pulls the previous page when the list reaches the top of what it has. */
  const loadOlder = useCallback(async () => {
    const oldest = messages?.[0];
    if (!id || !oldest || loadingOlder || reachedStart) return;
    setLoadingOlder(true);
    try {
      const older = await chat.history(id, { before: oldest.id, limit: 50 });
      if (older.length === 0) setReachedStart(true);
      else setMessages((all) => [...older, ...(all ?? [])]);
    } catch {
      // Leave the thread as it is; scrolling up again retries.
    } finally {
      setLoadingOlder(false);
    }
  }, [id, messages, loadingOlder, reachedStart]);

  /** Applies a reaction locally first — a tap should never wait on a round trip. */
  const toggleReaction = useCallback(async (message: ChatMessage, emoji: string) => {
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
      setMessages((all) => (all ?? []).map((m) => m.id === saved.id ? saved : m));
    } catch {
      // The next poll brings back the truth.
    }
  }, []);

  useEffect(() => {
    if (!id) return;
    void api.markRead(id).catch(() => undefined);
    return chat.subscribe(id, (next) => {
      setMessages(next);
      // Anything arriving while the thread is open has been seen.
      void api.markRead(id).catch(() => undefined);
      // Anything the server has confirmed is no longer pending.
      setPending((p) => p.filter((m) => !next.some((n) => n.body === m.body
        && n.author_id === m.author_id)));
    });
  }, [id]);

  const send = useCallback(async () => {
    const body = draft.trim();
    if (body.length === 0 || !id || !me.data) return;

    const optimistic: ChatMessage = {
      id: `pending-${Date.now()}`,
      thread_id: "",
      author_id: me.data.id,
      author_name: me.data.display_name,
      avatar_url: me.data.avatar_url,
      body,
      kind: "text",
      meta: {},
      reactions: [],
      created_at: new Date().toISOString(),
    };

    setDraft("");
    setPending((p) => [...p, optimistic]);
    setSending(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);

    try {
      const saved = await chat.send(id, body);
      setMessages((m) => [...(m ?? []), saved]);
      setPending((p) => p.filter((x) => x.id !== optimistic.id));
      setError(null);
    } catch (e) {
      setPending((p) => p.filter((x) => x.id !== optimistic.id));
      setDraft(body);
      setError(e instanceof Error ? e.message : "Could not send that");
    } finally {
      setSending(false);
    }
  }, [draft, id, me.data]);

  if (!messages || !me.data) return <Screen><Loading /></Screen>;

  const all = [...messages, ...pending];
  const rows: Row[] = groupMessages(all).map((r) => ({
    ...r,
    pending: pending.some((p) => p.id === r.message.id),
  }));

  return (
    <Screen>
      {/* The group is the title, and tapping it goes back to the group — the
          convention every chat app already taught people. */}
      <Stack.Screen
        options={{
          headerTitle: () => (
            <Pressable
              onPress={() => router.push(`/groups/${id}`)}
              style={styles.headerTitle}
            >
              <Avatar name={group.data?.name ?? "Group"} url={group.data?.avatar_url} size={32} />
              <View>
                <Text style={styles.headerName} numberOfLines={1}>
                  {group.data?.name ?? ""}
                </Text>
                <Text style={styles.headerMeta}>
                  {group.data?.member_count ?? 0} members
                </Text>
              </View>
            </Pressable>
          ),
        }}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={92}
      >
        <FlatList
          ref={listRef}
          data={rows}
          keyExtractor={(r) => r.message.id}
          contentContainerStyle={styles.list}
          onContentSizeChange={() =>
            !loadingOlder && listRef.current?.scrollToEnd({ animated: false })}
          onScroll={(e) => {
            if (e.nativeEvent.contentOffset.y < 60) void loadOlder();
          }}
          scrollEventThrottle={64}
          ListHeaderComponent={
            <View style={styles.intro}>
              {loadingOlder && <ActivityIndicator color={t.dim} style={{ marginBottom: space.md }} />}
              <Avatar name={group.data?.name ?? "Group"} size={56} />
              <Text style={styles.introTitle}>{group.data?.name ?? ""}</Text>
              <Text style={styles.introBody}>
                This is the start of the group. Decide what you want to do — if it needs
                booking, say so and it goes in the queue.
              </Text>
            </View>
          }
          ListEmptyComponent={
            <Empty
              emoji="👋"
              title="Nobody has said anything yet"
              body="Someone has to go first. It may as well be you."
            />
          }
          renderItem={({ item }) => (
            <>
              {item.dayBreak && <DayDivider label={dayLabel(item.message.created_at)} />}
              {item.message.kind === "system"
                ? <SystemNote body={item.message.body} />
                : (
                  <Bubble
                    row={item}
                    mine={item.message.author_id === me.data!.id}
                    onLongPress={() => setReacting(item.message)}
                    onToggleReaction={(emoji) => toggleReaction(item.message, emoji)}
                  />
                )}
            </>
          )}
        />

        {error && (
          <Pressable onPress={() => setError(null)} style={styles.errorBar}>
            <Text style={styles.errorText}>{error}</Text>
          </Pressable>
        )}

        <ReactionPicker
          visible={reacting !== null}
          onClose={() => setReacting(null)}
          onPick={(emoji) => {
            if (reacting) void toggleReaction(reacting, emoji);
            setReacting(null);
          }}
        />

        <View style={styles.composer}>
          <Pressable
            style={styles.plan}
            onPress={() => router.push(`/groups/${id}/plan`)}
            hitSlop={6}
          >
            <Ionicons name="add" size={22} color={t.muted} />
          </Pressable>

          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Message"
            placeholderTextColor={t.dim}
            style={styles.input}
            multiline
            maxLength={4000}
          />

          <Pressable
            onPress={send}
            disabled={draft.trim().length === 0 || sending}
            style={[styles.send, draft.trim().length === 0 && { opacity: 0.35 }]}
            hitSlop={6}
          >
            {sending
              ? <ActivityIndicator size="small" color={t.onBrand} />
              : <Ionicons name="arrow-up" size={20} color="#fff" />}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerTitle: { flexDirection: "row", alignItems: "center", gap: space.sm },
  headerName: { ...type.bodyMed, color: t.text, maxWidth: 190 },
  headerMeta: { fontSize: 11, color: t.dim, marginTop: 1 },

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
  bubble: { borderRadius: radius.lg, paddingHorizontal: 13, paddingVertical: 9 },
  body: { ...type.body, color: t.text, lineHeight: 21 },
  bodyMine: { ...type.body, color: t.onBrand, lineHeight: 21 },
  metaRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end",
             gap: 4, marginTop: 3 },
  time: { fontSize: 10, color: t.dim },

  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 5 },
  reaction: {
    flexDirection: "row", alignItems: "center", gap: 3,
    backgroundColor: t.surfaceAlt, borderRadius: radius.pill,
    paddingHorizontal: 7, paddingVertical: 3,
  },
  reactionMine: { backgroundColor: t.brandSoft },
  reactionEmoji: { fontSize: 13 },
  reactionCount: { ...type.micro, color: t.muted },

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
    width: 38, height: 38, borderRadius: 19, backgroundColor: t.surfaceAlt,
    alignItems: "center", justifyContent: "center",
  },
  input: {
    flex: 1, minHeight: 38, maxHeight: 130,
    backgroundColor: t.surfaceAlt, borderRadius: radius.lg,
    paddingHorizontal: 14, paddingTop: 9, paddingBottom: 9,
    ...type.body, color: t.text,
  },
  send: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: t.brand,
    alignItems: "center", justifyContent: "center",
  },
});
