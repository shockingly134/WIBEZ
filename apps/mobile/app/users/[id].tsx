import { useState } from "react";
import { Image, RefreshControl, ScrollView, Text, View } from "react-native";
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
import { WibezMeter } from "@/components/social";
import { makeStyles, type, useTheme } from "@/components/theme";
export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = styles();
  const { t } = useTheme();
  const person = useApi(() => api.publicProfile(id!), [id]),
    social = useApi(() => api.socialProfile(id!), [id]),
    me = useApi(() => api.myProfile()),
    connections = useApi(() => api.connections());
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const reload = () => {
    void person.reload();
    void social.reload();
    void connections.reload();
  };
  const connection = connections.data?.find((c) => c.id === id);
  async function follow() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (social.data?.following) await api.unfollow(id!);
      else await api.follow(id!);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not follow");
    } finally {
      setBusy(false);
    }
  }
  async function connect() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (connection?.status === "pending" && connection.incoming)
        await api.acceptConnection(id!);
      else if (connection) await api.removeConnection(id!);
      else await api.requestConnection(id!);
      reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update request");
    } finally {
      setBusy(false);
    }
  }
  if (person.loading && !person.data)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (person.error)
    return (
      <Screen>
        <ErrorNotice message={person.error} onRetry={person.reload} />
      </Screen>
    );
  const p = person.data!;
  const self = p.id === me.data?.id;
  return (
    <Screen>
      <WibezMeter score={p.wibez_score} band={p.wibez_band} />
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl
            refreshing={person.loading}
            onRefresh={reload}
            tintColor={t.violet}
          />
        }
      >
        <View style={s.hero}>
          <View style={s.ring}>
            <Avatar name={p.display_name} url={p.avatar_url} size={100} />
          </View>
          <Text style={s.title}>{p.display_name}</Text>
          <Text style={s.body}>{p.neighbourhood ?? "Singapore"}</Text>
          {!!p.bio && (
            <Text style={[s.body, { textAlign: "center" }]}>{p.bio}</Text>
          )}
          <View style={s.stats}>
            {[
              [social.data?.post_count ?? "—", "Moments"],
              [social.data?.followers ?? "—", "Followers"],
              [social.data?.following_count ?? "—", "Following"],
            ].map(([value, label]) => (
              <View
                key={label}
                style={{ alignItems: "center", flex: 1, gap: 5 }}
              >
                <Text style={s.number}>{value}</Text>
                <Text style={s.body}>{label}</Text>
              </View>
            ))}
          </View>
          {social.data?.follows_you && <Text style={s.body}>Follows you</Text>}
          {self ? (
            <Button
              label="Edit your profile"
              onPress={() => router.push("/profile/edit")}
            />
          ) : (
            <View style={{ gap: 12, alignSelf: "stretch" }}>
              <Button
                label={
                  busy
                    ? "Updating…"
                    : social.data?.following
                      ? "Following"
                      : "Follow"
                }
                variant={social.data?.following ? "secondary" : "primary"}
                disabled={busy || !social.data}
                onPress={() => void follow()}
              />
              <Button
                label={
                  connection?.status === "accepted"
                    ? "Remove connection"
                    : connection?.incoming
                      ? "Accept connection request"
                      : connection
                        ? "Cancel request"
                        : "Request to connect"
                }
                variant="secondary"
                disabled={busy || connections.loading || !!connections.error}
                onPress={() => void connect()}
              />
            </View>
          )}
        </View>
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: t.red }}>
            {error}
          </Text>
        )}
        {social.error && (
          <ErrorNotice message={social.error} onRetry={social.reload} />
        )}
        <Text style={s.section}>Moments</Text>
        <View style={s.grid}>
          {(social.data?.posts ?? []).map((post) => (
            <View key={post.id} style={{ width: "48%" }}>
              <Touchable
                accessibilityLabel={`View ${post.caption ?? "moment"}`}
                onPress={() => router.push(`/feed/${post.id}`)}
                style={s.tile}
              >
                {post.image_url ? (
                  <Image source={{ uri: post.image_url }} style={s.image} />
                ) : (
                  <View
                    style={[s.image, { padding: 16, justifyContent: "center" }]}
                  >
                    <Text style={s.body}>A Wibez moment</Text>
                  </View>
                )}
                <Text
                  numberOfLines={2}
                  style={{ ...type.smallMed, color: t.text }}
                >
                  {post.caption ?? "Good company."}
                </Text>
              </Touchable>
            </View>
          ))}
        </View>
        {!social.loading && !social.data?.posts.length && (
          <Text style={s.body}>No public moments yet.</Text>
        )}
        <Text style={s.body}>
          Connections are separate from following. Both people approve a
          connection.
        </Text>
      </ScrollView>
    </Screen>
  );
}
const styles = makeStyles((t) => ({
  content: {
    padding: 20,
    gap: 20,
    maxWidth: 700,
    width: "100%",
    alignSelf: "center",
  },
  hero: {
    padding: 24,
    borderRadius: 30,
    backgroundColor: t.surface,
    alignItems: "center",
    gap: 14,
  },
  ring: { padding: 5, borderRadius: 60, borderWidth: 2, borderColor: t.violet },
  title: { ...type.display, color: t.text, textAlign: "center" },
  body: { ...type.small, color: t.muted, lineHeight: 21 },
  stats: { flexDirection: "row", alignSelf: "stretch", paddingVertical: 14 },
  number: { ...type.title, color: t.text },
  section: { ...type.title, color: t.text },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  tile: { width: "100%", gap: 10, marginBottom: 10 },
  image: {
    width: "100%",
    aspectRatio: 0.82,
    borderRadius: 24,
    backgroundColor: t.violetSoft,
  },
}));
