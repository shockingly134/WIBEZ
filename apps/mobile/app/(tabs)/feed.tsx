import { useRef } from "react";
import {
  Alert, Animated, Easing, FlatList, Image, Pressable, RefreshControl,
  StyleSheet, Text, View,
} from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import type { FeedPost } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { relative, sgDate } from "@/lib/format";
import {
  Avatar, Button, Card, Empty, ErrorNotice, FadeIn, ListSkeleton, Pill, Screen, Touchable,
} from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

function PostCard({ post, onLike, index }: {
  post: FeedPost; onLike: () => void; index: number;
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const isEvent = post.kind === "open_event";
  const burst = useRef(new Animated.Value(0)).current;
  const lastTap = useRef(0);

  /** The heart that blooms and fades. Purely feedback — the like is optimistic. */
  function playBurst() {
    burst.setValue(0);
    Animated.sequence([
      Animated.timing(burst, { toValue: 1, duration: 260, useNativeDriver: true,
                               easing: Easing.out(Easing.back(2)) }),
      Animated.timing(burst, { toValue: 0, duration: 240, delay: 200,
                               useNativeDriver: true, easing: Easing.in(Easing.quad) }),
    ]).start();
  }

  /** Double tap likes; a single tap still opens the post. */
  function onImageTap() {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      lastTap.current = 0;
      if (!post.liked_by_me) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
        onLike();
      }
      playBurst();
      return;
    }
    lastTap.current = now;
    setTimeout(() => {
      if (lastTap.current !== 0 && Date.now() - lastTap.current >= 300) {
        lastTap.current = 0;
        router.push(`/feed/${post.id}`);
      }
    }, 310);
  }
  const spotsLeft = isEvent && post.capacity !== null
    ? Math.max(0, post.capacity - post.interest_count)
    : null;

  return (
    <FadeIn delay={Math.min(index, 6) * 45}>
      <Card style={styles.card}>
        <Touchable onPress={() => router.push(`/feed/${post.id}`)} haptic="none">
          <View style={styles.head}>
            <Avatar name={post.author_name} url={post.author_avatar} size={38} />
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
            <Pressable onPress={onImageTap}>
              <Image source={{ uri: post.media[0].url }} style={styles.image} />
              <Animated.View pointerEvents="none" style={[styles.burst, {
                opacity: burst,
                transform: [{ scale: burst.interpolate({
                  inputRange: [0, 1], outputRange: [0.4, 1],
                }) }],
              }]}>
                <Ionicons name="heart" size={86} color="rgba(255,255,255,0.94)" />
              </Animated.View>
            </Pressable>
          ) : null}

          {post.caption ? <Text style={styles.caption}>{post.caption}</Text> : null}
        </Touchable>

        <View style={styles.actions}>
          <Pressable
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
              onLike();
            }}
            hitSlop={8}
            style={styles.actionButton}
          >
            <Ionicons
              name={post.liked_by_me ? "heart" : "heart-outline"}
              size={20}
              color={post.liked_by_me ? t.brand : t.muted}
            />
            <Text style={[styles.actionText, post.liked_by_me && { color: t.brand }]}>
              {post.like_count}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push(`/feed/${post.id}`)}
            hitSlop={8}
            style={styles.actionButton}
          >
            <Ionicons name="chatbubble-outline" size={19} color={t.muted} />
            <Text style={styles.actionText}>{post.comment_count}</Text>
          </Pressable>

          {post.neighbourhood ? (
            <Text style={[styles.actionText, { marginLeft: "auto" }]}>{post.neighbourhood}</Text>
          ) : null}
        </View>
      </Card>
    </FadeIn>
  );
}

export default function FeedScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { data, error, loading, reload } = useApi(() => api.feed({ limit: 30 }));

  async function toggleLike(post: FeedPost) {
    try {
      if (post.liked_by_me) await api.unlikePost(post.id);
      else await api.likePost(post.id);
      await reload();
    } catch (e) {
      Alert.alert("Couldn't do that", e instanceof Error ? e.message : "Try again");
    }
  }

  if (loading && !data) return <Screen><ListSkeleton rows={3} /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const posts = data ?? [];

  return (
    <Screen>
      <FlatList
        data={posts}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.dim} />
        }
        ListHeaderComponent={
          posts.length > 0 ? (
            <View style={styles.header}>
              <Text style={styles.hello}>Feed</Text>
              <Touchable onPress={() => router.push("/feed/new")} style={styles.newButton}>
                <Ionicons name="add" size={20} color={t.text} />
              </Touchable>
            </View>
          ) : null
        }
        renderItem={({ item, index }) => (
          <PostCard post={item} index={index} onLike={() => toggleLike(item)} />
        )}
        ListEmptyComponent={
          <Empty
            emoji="📷"
            title="Nothing here yet"
            body="Recaps from groups that went and did something show up here, along with events you can join."
            action={<Button label="Post a recap" onPress={() => router.push("/feed/new")} />}
          />
        }
      />
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  list: { padding: space.lg, gap: space.md, flexGrow: 1 },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    marginBottom: space.xs,
  },
  hello: { ...type.display, color: t.text },
  newButton: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: t.surface,
    alignItems: "center", justifyContent: "center",
  },
  card: { padding: 0, overflow: "hidden" },
  head: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md },
  author: { ...type.bodyMed, color: t.text },
  group: { color: t.muted, fontWeight: "400" },
  meta: { ...type.micro, color: t.dim, marginTop: 2 },
  image: { width: "100%", aspectRatio: 4 / 3, backgroundColor: t.surfaceAlt },
  burst: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" },
  caption: { ...type.body, color: t.text, lineHeight: 21, paddingHorizontal: space.md,
             paddingTop: space.md },
  actions: { flexDirection: "row", alignItems: "center", gap: space.lg, padding: space.md },
  actionButton: { flexDirection: "row", alignItems: "center", gap: 6 },
  actionText: { ...type.small, color: t.muted },
}));
