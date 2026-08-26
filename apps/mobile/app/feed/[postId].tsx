import { useState } from "react";
import {
  Alert, Image, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { relative, sgDate } from "@/lib/format";
import { Avatar, Button, Card, ErrorNotice, Loading, Screen } from "@/components/ui";
import { radius, space, t } from "@/components/theme";

export default function PostScreen() {
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const { data, error, loading, reload } = useApi(() => api.getPost(postId!), [postId]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const p = data!;
  const isEvent = p.kind === "open_event";
  const joined = p.interests.filter((i) => i.status === "joined").length;
  const spotsLeft = p.capacity !== null ? Math.max(0, p.capacity - joined) : null;

  async function send() {
    if (comment.trim().length === 0) return;
    setBusy(true);
    try {
      await api.comment(postId!, comment.trim());
      setComment("");
      await reload();
    } catch (e) {
      Alert.alert("Could not post that", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    try {
      await api.setInterest(postId!, "joined");
      await reload();
    } catch (e) {
      Alert.alert("Could not join", e instanceof Error ? e.message : "Try again");
    }
  }

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.muted} />
        }
      >
        <View style={styles.head}>
          <Avatar name={p.author_name} size={40} />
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

        {isEvent && (
          <Card style={{ gap: space.md }}>
            <Text style={styles.cardTitle}>
              {spotsLeft === 0 ? "This one is full" : `${spotsLeft} left`}
            </Text>
            <Text style={styles.blurb}>
              {joined} {joined === 1 ? "person has" : "people have"} joined. When it fills it
              becomes a group with its own chat.
            </Text>
            {spotsLeft !== 0 && <Button label="I'm in" onPress={join} />}
          </Card>
        )}

        <View style={{ gap: space.md }}>
          <Text style={styles.sectionLabel}>
            {p.comments.length} {p.comments.length === 1 ? "comment" : "comments"}
          </Text>
          {p.comments.map((cm) => (
            <View key={cm.id} style={styles.comment}>
              <Text style={styles.commentName}>{cm.display_name}</Text>
              <Text style={styles.commentBody}>{cm.body}</Text>
            </View>
          ))}
          <View style={styles.composer}>
            <TextInput
              value={comment} onChangeText={setComment}
              placeholder="Say something" placeholderTextColor={t.dim}
              style={styles.input} maxLength={2000}
            />
            <Button label={busy ? "…" : "Post"} onPress={send}
                    disabled={busy || comment.trim().length === 0} />
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  author: { color: t.text, fontSize: 16, fontWeight: "600" },
  meta: { color: t.dim, fontSize: 12, marginTop: 2 },
  image: { width: "100%", aspectRatio: 4 / 3, borderRadius: radius.lg, backgroundColor: "#0B0B0D" },
  caption: { color: t.text, fontSize: 15, lineHeight: 22 },
  cardTitle: { color: t.text, fontSize: 15, fontWeight: "600" },
  blurb: { color: t.muted, fontSize: 14, lineHeight: 20 },
  sectionLabel: { color: t.dim, fontSize: 12, textTransform: "uppercase", letterSpacing: 1 },
  comment: { gap: 2 },
  commentName: { color: t.text, fontSize: 14, fontWeight: "600" },
  commentBody: { color: t.muted, fontSize: 14, lineHeight: 20 },
  composer: { flexDirection: "row", gap: space.sm, alignItems: "center" },
  input: {
    flex: 1, backgroundColor: "#0B0B0D", borderWidth: 1, borderColor: t.border,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12,
    color: t.text, fontSize: 14,
  },
});
