import { useState } from "react";
import {
  FlatList,
  Image,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  View,
} from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import type { FeedPost } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { relative } from "@/lib/format";
import {
  Avatar,
  Button,
  ErrorNotice,
  FadeIn,
  Loading,
  Screen,
  Touchable,
} from "@/components/ui";
import { CreateMenu, PersonCard, StoryRail } from "@/components/social";
import { makeStyles, type, useTheme } from "@/components/theme";
function PhotoPost({ post, reload }: { post: FeedPost; reload: () => void }) {
  const { t } = useTheme();
  const s = styles();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [failed, setFailed] = useState(false);
  const photo = post.media[0]?.url;
  async function like() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (post.liked_by_me) await api.unlikePost(post.id);
      else await api.likePost(post.id);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update like");
    } finally {
      setBusy(false);
    }
  }
  return (
    <FadeIn>
      <View style={s.post}>
        <Touchable
          accessibilityLabel={`Open post: ${post.caption ?? "Photo by " + post.author_name}`}
          onPress={() => router.push(`/feed/${post.id}`)}
          style={s.art}
        >
          {photo && !failed ? (
            <Image
              accessible={false}
              onError={() => setFailed(true)}
              source={{ uri: photo }}
              resizeMode="cover"
              style={s.photo}
            />
          ) : (
            <LinearGradient colors={[t.violet, t.warmDeep]} style={s.photo}>
              <View style={s.fallback}>
                <Ionicons
                  name="images-outline"
                  size={64}
                  color="rgba(255,255,255,0.4)"
                />
                <Text style={s.fallbackType}>
                  {post.activity_type ?? "A little memory"}
                </Text>
              </View>
            </LinearGradient>
          )}
          <LinearGradient
            colors={["transparent", "rgba(0,0,0,0.15)", "rgba(0,0,0,0.88)"]}
            style={s.photo}
          />
          <View style={s.top}>
            <View style={s.tag}>
              <Text style={s.whiteSmall}>
                {post.kind === "open_event" ? "OPEN EVENT" : "MOMENTS"}
              </Text>
            </View>
            {post.media.length > 1 && (
              <View style={s.tag}>
                <Text style={s.whiteSmall}>
                  +{post.media.length - 1} photos
                </Text>
              </View>
            )}
          </View>
          <View style={s.caption}>
            <Text numberOfLines={3} style={s.captionText}>
              {post.caption ?? "Good times, good people."}
            </Text>
            <Text style={s.whiteSmall}>
              {post.neighbourhood ?? post.group_name ?? "Wibez community"}
            </Text>
          </View>
        </Touchable>
        <View style={s.postFooter}>
          <Touchable
            accessibilityLabel={`View ${post.author_name}'s profile`}
            onPress={() => router.push(`/users/${post.author_id}`)}
            style={s.author}
          >
            <Avatar
              name={post.author_name}
              url={post.author_avatar}
              size={36}
            />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={s.name}>
                {post.author_name}
              </Text>
              <Text style={s.meta}>{relative(post.created_at)}</Text>
            </View>
          </Touchable>
          <Touchable
            accessibilityLabel={`${post.liked_by_me ? "Unlike" : "Like"} post, ${post.like_count} likes`}
            disabled={busy}
            onPress={() => void like()}
            style={s.action}
          >
            <Ionicons
              name={post.liked_by_me ? "heart" : "heart-outline"}
              size={23}
              color={post.liked_by_me ? t.red : t.text}
            />
            <Text style={s.meta}>{post.like_count}</Text>
          </Touchable>
          <Touchable
            accessibilityLabel={`${post.comment_count} comments. Open post`}
            onPress={() => router.push(`/feed/${post.id}`)}
            style={s.action}
          >
            <Ionicons name="chatbubble-outline" size={21} color={t.text} />
            <Text style={s.meta}>{post.comment_count}</Text>
          </Touchable>
          <Touchable
            accessibilityLabel="Share post"
            onPress={() =>
              void Share.share({
                message: `${post.author_name}: ${post.caption ?? "A Wibez moment"}`,
                url: `wibez://feed/${post.id}`,
              }).catch(() => setError("Sharing unavailable on this device."))
            }
            style={s.action}
          >
            <Ionicons name="share-outline" size={23} color={t.text} />
          </Touchable>
        </View>
        {!!error && (
          <Text
            accessibilityRole="alert"
            style={{ ...type.small, color: t.red, padding: 14 }}
          >
            {error}
          </Text>
        )}
      </View>
    </FadeIn>
  );
}
export default function FeedScreen() {
  const { t } = useTheme();
  const s = styles();
  const posts = useApi(() => api.feed({ limit: 50 })),
    stories = useApi(() => api.stories()),
    people = useApi(() => api.people()),
    me = useApi(() => api.myProfile());
  const reload = () => {
    void posts.reload();
    void stories.reload();
    void people.reload();
    void me.reload();
  };
  return (
    <Screen>
      <View style={s.header}>
        <View>
          <Text style={s.eyebrow}>LIFE WITH YOUR PEOPLE</Text>
          <Text style={s.title}>The good stuff.</Text>
        </View>
        <CreateMenu />
      </View>
      <FlatList
        data={posts.data ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl
            refreshing={posts.loading}
            onRefresh={reload}
            tintColor={t.violet}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 20 }}>
            <StoryRail stories={stories.data ?? []} />
            {stories.error && (
              <ErrorNotice message={stories.error} onRetry={stories.reload} />
            )}
            {(people.data ?? []).length > 0 && (
              <View style={{ gap: 12 }}>
                <View style={s.row}>
                  <Text style={s.section}>People you might know</Text>
                  <Touchable
                    onPress={() => router.push("/people")}
                    style={s.action}
                  >
                    <Text style={s.link}>See all</Text>
                  </Touchable>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 12 }}
                >
                  {people.data!.slice(0, 6).map((person) => (
                    <PersonCard
                      key={person.id}
                      person={person}
                      onChange={() => void people.reload()}
                    />
                  ))}
                </ScrollView>
              </View>
            )}
            <View style={s.row}>
              <Text style={s.section}>Out making memories</Text>
              <Text style={s.meta}>
                {me.data?.neighbourhood ?? "Singapore"}
              </Text>
            </View>
            {posts.error && (
              <ErrorNotice message={posts.error} onRetry={posts.reload} />
            )}
          </View>
        }
        renderItem={({ item }) => (
          <PhotoPost post={item} reload={() => void posts.reload()} />
        )}
        ListEmptyComponent={
          posts.loading ? (
            <Loading />
          ) : (
            <View style={{ padding: 20, gap: 15 }}>
              <Text style={s.name}>Your feed starts with a moment.</Text>
              <Text style={s.meta}>
                Share a photo, add a story, or invite people to an activity.
              </Text>
              <Button
                label="Share a photo"
                onPress={() => router.push("/feed/new")}
              />
            </View>
          )
        }
      />
    </Screen>
  );
}
const styles = makeStyles((t) => ({
  header: {
    padding: 20,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  eyebrow: { ...type.micro, fontSize: 10, letterSpacing: 1.5, color: t.muted },
  title: { ...type.display, color: t.text, fontSize: 30, marginTop: 4 },
  content: {
    paddingHorizontal: 20,
    paddingBottom: 28,
    gap: 20,
    maxWidth: 680,
    width: "100%",
    alignSelf: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  section: { ...type.title, color: t.text, fontSize: 19 },
  link: { ...type.smallMed, color: t.violet },
  name: { ...type.smallMed, color: t.text },
  meta: { ...type.micro, color: t.muted, letterSpacing: 0 },
  post: {
    backgroundColor: t.surface,
    borderRadius: 30,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: t.border,
  },
  art: { height: 365, overflow: "hidden", borderRadius: 28 },
  photo: { position: "absolute", width: "100%", height: "100%" },
  fallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    paddingBottom: 40,
  },
  fallbackType: {
    ...type.title,
    fontSize: 28,
    color: "rgba(255,255,255,0.6)",
    textTransform: "capitalize",
  },
  top: { padding: 18, flexDirection: "row", justifyContent: "space-between" },
  tag: {
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
  },
  whiteSmall: { ...type.micro, color: "#fff", letterSpacing: 0 },
  caption: { position: "absolute", bottom: 24, left: 22, right: 22, gap: 12 },
  captionText: {
    ...type.title,
    color: "#fff",
    fontSize: 25,
    lineHeight: 30,
    letterSpacing: -0.5,
  },
  postFooter: {
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  author: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  action: {
    minHeight: 44,
    minWidth: 44,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
}));
