import { useState } from "react";
import {
  Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl,
  ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { relative, sgDate } from "@/lib/format";
import {
  Avatar, Button, Card, ErrorNotice, Loading, Screen, SectionLabel,
} from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

export default function PostScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const { data, error, loading, reload } = useApi(() => api.getPost(postId!), [postId]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const p = data!;
  const isEvent = p.kind === "open_event";
  const joined = p.interests.filter((i) => i.status === "joined").length;
  const spotsLeft = p.capacity !== null ? Math.max(0, p.capacity - joined - 1) : null;

  async function send() {
    if (comment.trim().length === 0) return;
    setBusy(true);
    try {
      await api.comment(postId!, comment.trim());
      setComment("");
      await reload();
    } catch (e) {
      notify("Couldn't post that", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      await api.setInterest(postId!, "joined");
      await reload();
    } catch (e) {
      notify("Couldn't join", e instanceof Error ? e.message : "Try again");
    }
  }

  async function toggleLike() {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      if (p.liked_by_me) await api.unlikePost(postId!);
      else await api.likePost(postId!);
      await reload();
    } catch { /* the refresh below will show the truth either way */ }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={92}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.dim} />
          }
        >
          <View style={styles.head}>
            <Avatar name={p.author_name} url={p.author_avatar} size={42} />
            <View style={{ flex: 1 }}>
              <Text style={styles.author}>{p.author_name}</Text>
              <Text style={styles.meta}>
                {isEvent && p.event_at ? sgDate(p.event_at) : relative(p.created_at)}
                {p.group_name ? ` · ${p.group_name}` : ""}
              </Text>
            </View>
          </View>

          {p.media.map((m, i) => (
            <Image key={i} source={{ uri: m.url }} style={styles.image} />
          ))}

          {p.caption ? <Text style={styles.caption}>{p.caption}</Text> : null}

          <View style={styles.actions}>
            <Pressable onPress={toggleLike} hitSlop={8} style={styles.actionButton}>
              <Ionicons
                name={p.liked_by_me ? "heart" : "heart-outline"}
                size={22} color={p.liked_by_me ? t.brand : t.muted}
              />
              <Text style={[styles.actionText, p.liked_by_me && { color: t.brand }]}>
                {p.like_count}
              </Text>
            </Pressable>
            <View style={styles.actionButton}>
              <Ionicons name="chatbubble-outline" size={20} color={t.muted} />
              <Text style={styles.actionText}>{p.comments.length}</Text>
            </View>
          </View>

          {isEvent && (
            <Card style={{ gap: space.md }}>
              <View style={styles.spotsRow}>
                <Text style={styles.spots}>
                  {spotsLeft === 0 ? "Full" : spotsLeft}
                </Text>
                {spotsLeft !== 0 && (
                  <Text style={styles.spotsLabel}>
                    {spotsLeft === 1 ? "spot left" : "spots left"}
                  </Text>
                )}
              </View>
              <Text style={styles.blurb}>
                {joined} {joined === 1 ? "person has" : "people have"} joined. The host decides when to create a group with its own chat.
              </Text>
              {spotsLeft !== 0 && <Button label="I'm in" onPress={join} />}
            </Card>
          )}

          <View style={{ gap: space.md }}>
            <SectionLabel>
              {p.comments.length} {p.comments.length === 1 ? "comment" : "comments"}
            </SectionLabel>
            {p.comments.map((cm) => (
              <View key={cm.id} style={styles.comment}>
                <Avatar name={cm.display_name} size={30} />
                <View style={styles.commentBubble}>
                  <Text style={styles.commentName}>{cm.display_name}</Text>
                  <Text style={styles.commentBody}>{cm.body}</Text>
                </View>
              </View>
            ))}
            {p.comments.length === 0 && (
              <Text style={styles.quiet}>Nothing said yet.</Text>
            )}
          </View>
        </ScrollView>

        <View style={styles.composer}>
          <TextInput
            value={comment} onChangeText={setComment}
            placeholder="Say something" placeholderTextColor={t.dim}
            style={styles.input} maxLength={2000} multiline
          />
          <Pressable
            onPress={send}
            disabled={busy || comment.trim().length === 0}
            style={[styles.send, comment.trim().length === 0 && { opacity: 0.35 }]}
            hitSlop={6}
          >
            <Ionicons name="arrow-up" size={19} color={t.onBrand} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  author: { ...type.bodyMed, color: t.text },
  meta: { ...type.micro, color: t.dim, marginTop: 2 },
  image: { width: "100%", aspectRatio: 4 / 3, borderRadius: radius.lg,
           backgroundColor: t.surfaceAlt },
  caption: { ...type.body, color: t.text, lineHeight: 22 },
  actions: { flexDirection: "row", gap: space.xl },
  actionButton: { flexDirection: "row", alignItems: "center", gap: 7 },
  actionText: { ...type.small, color: t.muted },

  spotsRow: { flexDirection: "row", alignItems: "baseline", gap: 7 },
  spots: { ...type.display, color: t.text },
  spotsLabel: { ...type.small, color: t.muted },
  blurb: { ...type.small, color: t.muted, lineHeight: 20 },

  comment: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  commentBubble: { flex: 1, backgroundColor: t.surface, borderRadius: radius.md,
                   paddingHorizontal: 13, paddingVertical: 10, gap: 2 },
  commentName: { ...type.micro, color: t.muted },
  commentBody: { ...type.small, color: t.text, lineHeight: 20 },
  quiet: { ...type.small, color: t.dim },

  composer: {
    flexDirection: "row", alignItems: "flex-end", gap: space.sm,
    paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border,
  },
  input: {
    flex: 1, minHeight: 38, maxHeight: 120, backgroundColor: t.surfaceAlt,
    borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 9,
    ...type.body, color: t.text,
  },
  send: { width: 38, height: 38, borderRadius: 19, backgroundColor: t.brand,
          alignItems: "center", justifyContent: "center" },
}));
