import { useEffect, useState } from "react";
import { Image, ScrollView, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import {
  Avatar,
  Button,
  ErrorNotice,
  Loading,
  Screen,
  Touchable,
} from "@/components/ui";
import { type, useTheme } from "@/components/theme";
export default function StoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTheme();
  const stories = useApi(() => api.stories()),
    me = useApi(() => api.myProfile());
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const story = stories.data?.find((s) => s.id === id);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (!story) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Date.parse(story.expires_at) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [story]);
  if (stories.loading && !stories.data)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (stories.error)
    return (
      <Screen>
        <ErrorNotice message={stories.error} onRetry={stories.reload} />
      </Screen>
    );
  if (!story || Date.parse(story.expires_at) <= now)
    return (
      <Screen>
        <View style={{ padding: 24, gap: 20 }}>
          <Text style={{ ...type.title, color: t.text }}>
            This story has expired or was removed.
          </Text>
          <Button
            label="Back to feed"
            onPress={() => router.replace("/feed")}
          />
        </View>
      </Screen>
    );
  const list = stories
    .data!.filter((s) => s.author_id === story.author_id)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const index = list.findIndex((s) => s.id === id);
  return (
    <Screen>
      <ScrollView
        contentContainerStyle={{
          padding: 16,
          gap: 18,
          maxWidth: 600,
          width: "100%",
          alignSelf: "center",
        }}
      >
        <View style={{ flexDirection: "row", gap: 6 }}>
          {list.map((item) => (
            <View
              key={item.id}
              style={{
                height: 3,
                flex: 1,
                backgroundColor: item.id === id ? t.violet : t.border,
              }}
            />
          ))}
        </View>
        <Touchable
          accessibilityLabel="View author profile"
          onPress={() => router.push(`/users/${story.author_id}`)}
          style={{ flexDirection: "row", gap: 12, alignItems: "center" }}
        >
          <Avatar name={story.display_name} url={story.avatar_url} size={40} />
          <View>
            <Text style={{ ...type.bodyMed, color: t.text }}>
              {story.display_name}
            </Text>
            <Text style={{ ...type.small, color: t.muted }}>
              Expires{" "}
              {new Date(story.expires_at).toLocaleTimeString("en-SG", {
                timeZone: "Asia/Singapore",
                hour: "numeric",
                minute: "2-digit",
              })}{" "}
              SGT
            </Text>
          </View>
        </Touchable>
        {failed ? (
          <Text style={{ color: t.muted }}>Photo unavailable.</Text>
        ) : (
          <Image
            source={{ uri: story.image_url }}
            onError={() => setFailed(true)}
            style={{ width: "100%", aspectRatio: 9 / 13, borderRadius: 28 }}
            resizeMode="contain"
          />
        )}
        <Text style={{ ...type.body, color: t.text }}>{story.caption}</Text>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Button
            full={false}
            label="Previous"
            disabled={index === 0}
            variant="secondary"
            onPress={() => {
              setFailed(false);
              router.replace(`/stories/${list[index - 1]!.id}`);
            }}
          />
          <Button
            full={false}
            label={index === list.length - 1 ? "Done" : "Next"}
            onPress={() => {
              setFailed(false);
              if (index === list.length - 1) router.back();
              else router.replace(`/stories/${list[index + 1]!.id}`);
            }}
          />
        </View>
        {story.author_id === me.data?.id && (
          <Button
            label={busy ? "Removing…" : "Remove story"}
            variant="danger"
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              try {
                await api.deleteStory(story.id);
                router.replace("/feed");
              } catch (e) {
                setError(e instanceof Error ? e.message : "Could not remove");
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: t.red }}>
            {error}
          </Text>
        )}
      </ScrollView>
    </Screen>
  );
}
