import { Alert, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { FeedPost } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { relative, sgDate } from "@/lib/format";
import { Avatar, Button, Card, Empty, ErrorNotice, Loading, Pill, Screen } from "@/components/ui";
import { radius, space, t } from "@/components/theme";

function PostCard({ post, onLike }: { post: FeedPost; onLike: () => void }) {
  const isEvent = post.kind === "open_event";
  const spotsLeft = isEvent && post.capacity !== null
    ? Math.max(0, post.capacity - post.interest_count)
    : null;

  return (
    <Pressable onPress={() => router.push(`/feed/${post.id}`)}>
      <Card style={{ gap: space.md, padding: 0, overflow: "hidden" }}>
        <View style={styles.head}>
          <Avatar name={post.author_name} size={36} />
          <View style={{ flex: 1 }}>
            <Text style={styles.author} numberOfLines={1}>
              {post.author_name}
              {post.group_name ? <Text style={styles.group}> · {post.group_name}</Text> : null}
            </Text>
            <Text style={styles.meta}>
              {isEvent && post.event_at
                ? `${post.activity_type ?? "Activity"} · ${sgDate(post.event_at)}`
                : `${post.activity_type ?? "Activity"} · ${relative(post.created_at)}`}
            </Text>
          </View>
          {isEvent && (
            <Pill
              label={spotsLeft === 0 ? "Full" : `${spotsLeft} left`}
              tone={spotsLeft === 0 ? "neutral" : "warn"}
            />
          )}
        </View>

        {post.media[0] ? (
          <Image source={{ uri: post.media[0].url }} style={styles.image} />
        ) : null}

        {post.caption ? (
          <Text style={styles.caption}>{post.caption}</Text>
        ) : null}

        <View style={styles.actions}>
          <Pressable onPress={onLike} hitSlop={8}>
            <Text style={[styles.action, post.liked_by_me && { color: t.brand }]}>
              {post.like_count} {post.like_count === 1 ? "like" : "likes"}
            </Text>
          </Pressable>
          <Text style={styles.action}>
            {post.comment_count} {post.comment_count === 1 ? "comment" : "comments"}
          </Text>
        </View>
      </Card>
    </Pressable>
  );
}

export default function FeedScreen() {
  const { data, error, loading, reload } = useApi(() => api.feed({ limit: 30 }));

  async function toggleLike(post: FeedPost) {
    try {
      if (post.liked_by_me) await api.unlikePost(post.id);
      else await api.likePost(post.id);
      await reload();
    } catch (e) {
      Alert.alert("Could not do that", e instanceof Error ? e.message : "Try again");
    }
  }

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  return (
    <Screen>
      <FlatList
        data={data ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.muted} />
        }
        renderItem={({ item }) => <PostCard post={item} onLike={() => toggleLike(item)} />}
        ListEmptyComponent={
          <Empty
            title="Nothing here yet"
            body="Recaps from groups that went and did something show up here, along with events you can join."
            action={<Button label="Post a recap" onPress={() => router.push("/feed/new")} />}
          />
        }
        ListFooterComponent={
          (data ?? []).length > 0 ? (
            <View style={{ marginTop: space.lg }}>
              <Button label="Post something" variant="secondary"
                      onPress={() => router.push("/feed/new")} />
            </View>
          ) : null
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: space.lg, gap: space.md, flexGrow: 1 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg, paddingBottom: 0 },
  author: { color: t.text, fontSize: 15, fontWeight: "600" },
  group: { color: t.muted, fontWeight: "400" },
  meta: { color: t.dim, fontSize: 12, marginTop: 2 },
  image: { width: "100%", aspectRatio: 4 / 3, backgroundColor: "#0B0B0D" },
  caption: { color: t.text, fontSize: 14, lineHeight: 20, paddingHorizontal: space.lg },
  actions: { flexDirection: "row", gap: space.lg, padding: space.lg, paddingTop: 0 },
  action: { color: t.muted, fontSize: 13 },
});
