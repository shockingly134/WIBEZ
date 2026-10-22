import { useState } from "react";
import { Image, RefreshControl, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { sgDate } from "@/lib/format";
import {
  Avatar,
  Button,
  ErrorNotice,
  Loading,
  Screen,
  Touchable,
} from "@/components/ui";
import { CreateMenu, PersonCard, WibezMeter } from "@/components/social";
import { makeStyles, type, useTheme } from "@/components/theme";
export default function ProfileScreen() {
  const { t } = useTheme();
  const s = styles();
  const [tab, setTab] = useState<"moments" | "history">("moments");
  const profile = useApi(() => api.myProfile()),
    social = useApi(async () => api.socialProfile((await api.me()).id)),
    suggestions = useApi(() => api.people()),
    connections = useApi(() => api.connections());
  const reload = () => {
    void profile.reload();
    void social.reload();
    void suggestions.reload();
    void connections.reload();
  };
  if (profile.loading && !profile.data)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (profile.error)
    return (
      <Screen>
        <ErrorNotice message={profile.error} onRetry={profile.reload} />
      </Screen>
    );
  const p = profile.data!;
  return (
    <Screen>
      <WibezMeter score={p.wibez_score} band={p.wibez_band} />
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl
            refreshing={profile.loading}
            onRefresh={reload}
            tintColor={t.violet}
          />
        }
      >
        <LinearGradient colors={[t.violetSoft, t.bg]} style={s.hero}>
          <View style={s.heroTop}>
            <Touchable
              accessibilityLabel="Profile settings"
              onPress={() => router.push("/profile/settings")}
              style={s.icon}
            >
              <Ionicons name="options-outline" size={23} color={t.text} />
            </Touchable>
            <CreateMenu />
          </View>
          <View style={s.avatarRing}>
            <Avatar name={p.display_name} url={p.avatar_url} size={94} />
          </View>
          <Text style={s.title}>{p.display_name}</Text>
          <Text style={s.body}>
            {p.neighbourhood ?? "Singapore"} · Here for good company
          </Text>
          {!!p.bio && (
            <Text style={[s.body, { textAlign: "center" }]}>{p.bio}</Text>
          )}
          <View style={s.stats}>
            <View style={s.stat}>
              <Text style={s.number}>{social.data?.post_count ?? "—"}</Text>
              <Text style={s.meta}>Moments</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Touchable
                accessibilityLabel="View your followers"
                onPress={() => router.push("/people?mode=followers")}
                style={s.stat}
              >
                <Text style={s.number}>{social.data?.followers ?? "—"}</Text>
                <Text style={s.meta}>Followers</Text>
              </Touchable>
            </View>
            <View style={{ flex: 1 }}>
              <Touchable
                accessibilityLabel="View people you follow"
                onPress={() => router.push("/people?mode=following")}
                style={s.stat}
              >
                <Text style={s.number}>
                  {social.data?.following_count ?? "—"}
                </Text>
                <Text style={s.meta}>Following</Text>
              </Touchable>
            </View>
          </View>
          <View style={s.actions}>
            <Button
              full={false}
              label="Edit profile"
              variant="secondary"
              onPress={() => router.push("/profile/edit")}
            />
            <Button
              full={false}
              label="Add friends"
              onPress={() => router.push("/people")}
            />
          </View>
        </LinearGradient>
        {social.error && (
          <ErrorNotice message={social.error} onRetry={social.reload} />
        )}
        {!!connections.data?.some(
          (c) => c.status === "pending" && c.incoming,
        ) && (
          <Touchable
            onPress={() => router.push("/people?mode=requests")}
            style={s.notice}
          >
            <Ionicons name="person-add-outline" size={24} color={t.violet} />
            <Text style={s.name}>
              {
                connections.data.filter(
                  (c) => c.status === "pending" && c.incoming,
                ).length
              }{" "}
              connection requests
            </Text>
            <Ionicons name="chevron-forward" size={20} color={t.violet} />
          </Touchable>
        )}
        <View style={s.stats}>
          {[
            [p.attended_count, "Turned up"],
            [p.current_streak, "Current streak"],
            [p.best_streak, "Best streak"],
          ].map(([count, label]) => (
            <View key={label} style={s.stat}>
              <Text style={s.number}>{count}</Text>
              <Text style={s.meta}>{label}</Text>
            </View>
          ))}
        </View>
        <Touchable
          accessibilityLabel="Open your wallet"
          onPress={() => router.push("/wallet")}
          style={s.notice}
        >
          <Ionicons name="wallet-outline" size={25} color={t.violet} />
          <View style={{ flex: 1 }}>
            <Text style={s.name}>Your wallet</Text>
            <Text style={s.meta}>Group balances, PayNow QR & activity</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={t.violet} />
        </Touchable>
        {!!p.interests.length && (
          <View style={s.wrap}>
            {p.interests.map((interest) => (
              <View key={interest} style={s.chip}>
                <Text style={s.chipText}>{interest}</Text>
              </View>
            ))}
          </View>
        )}
        <View style={s.tabs}>
          {(["moments", "history"] as const).map((value) => (
            <View key={value} style={{ flex: 1 }}>
              <Touchable
                selected={tab === value}
                accessibilityRole="tab"
                onPress={() => setTab(value)}
                style={[
                  s.tab,
                  tab === value && { borderBottomColor: t.violet },
                ]}
              >
                <Ionicons
                  name={
                    value === "moments" ? "grid-outline" : "calendar-outline"
                  }
                  size={20}
                  color={tab === value ? t.violet : t.muted}
                />
                <Text
                  style={[
                    s.name,
                    { color: tab === value ? t.violet : t.muted },
                  ]}
                >
                  {value === "moments" ? "Moments" : "Been there"}
                </Text>
              </Touchable>
            </View>
          ))}
        </View>
        {tab === "moments" ? (
          <View style={s.wrap}>
            {(social.data?.posts ?? []).map((post) => (
              <View key={post.id} style={{ width: "48%" }}>
                <Touchable
                  accessibilityLabel={`View ${post.caption ?? "your moment"}`}
                  onPress={() => router.push(`/feed/${post.id}`)}
                  style={s.tile}
                >
                  {post.image_url ? (
                    <Image
                      source={{ uri: post.image_url }}
                      style={s.tileImage}
                      resizeMode="cover"
                    />
                  ) : (
                    <LinearGradient
                      colors={[t.violet, t.warmDeep]}
                      style={s.tileImage}
                    >
                      <Ionicons
                        name="images-outline"
                        size={38}
                        color="rgba(255,255,255,0.5)"
                      />
                    </LinearGradient>
                  )}
                  <Text numberOfLines={2} style={s.tileCaption}>
                    {post.caption ?? "A good time"}
                  </Text>
                </Touchable>
              </View>
            ))}
            {!social.loading && !social.data?.posts.length && (
              <View style={{ gap: 15, paddingVertical: 15 }}>
                <Text style={s.body}>Your photos and memories live here.</Text>
                <Button
                  label="Share your first moment"
                  onPress={() => router.push("/feed/new")}
                />
              </View>
            )}
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            {p.history.map((h) => (
              <View key={`${h.id}-${h.recorded_at}`} style={s.history}>
                <Ionicons
                  name={
                    h.outcome === "attended"
                      ? "checkmark-circle-outline"
                      : "calendar-outline"
                  }
                  size={24}
                  color={t.violet}
                />
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={s.name}>{h.title}</Text>
                  <Text style={s.meta}>
                    {h.group_name} · {sgDate(h.recorded_at)} ·{" "}
                    {h.outcome.replace("_", " ")}
                  </Text>
                </View>
              </View>
            ))}
            {!p.history.length && (
              <Text style={s.body}>
                Your activity history starts when you go to an event.
              </Text>
            )}
          </View>
        )}
        {(suggestions.data ?? []).length > 0 && (
          <View style={{ gap: 14 }}>
            <View style={s.row}>
              <Text style={s.section}>Find your kind of people</Text>
              <Touchable onPress={() => router.push("/people")} style={s.icon}>
                <Ionicons name="arrow-forward" size={22} color={t.violet} />
              </Touchable>
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 12 }}
            >
              {suggestions.data!.slice(0, 5).map((person) => (
                <PersonCard key={person.id} person={person} onChange={reload} />
              ))}
            </ScrollView>
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}
const styles = makeStyles((t) => ({
  content: {
    padding: 20,
    paddingBottom: 32,
    gap: 22,
    maxWidth: 700,
    width: "100%",
    alignSelf: "center",
  },
  hero: {
    borderRadius: 30,
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 22,
  },
  heroTop: {
    alignSelf: "stretch",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingTop: 14,
  },
  icon: {
    height: 44,
    width: 44,
    borderRadius: 22,
    backgroundColor: t.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarRing: {
    padding: 5,
    borderRadius: 60,
    borderWidth: 2,
    borderColor: t.violet,
  },
  title: { ...type.display, color: t.text, fontSize: 29, textAlign: "center" },
  body: { ...type.small, color: t.muted, lineHeight: 21 },
  meta: { ...type.micro, color: t.muted, letterSpacing: 0 },
  stats: {
    flexDirection: "row",
    alignSelf: "stretch",
    paddingVertical: 10,
    backgroundColor: t.surface,
    borderRadius: 22,
  },
  stat: {
    flex: 1,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  number: { ...type.title, color: t.text },
  actions: {
    flexDirection: "row",
    gap: 12,
    flexWrap: "wrap",
    justifyContent: "center",
  },
  notice: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    padding: 18,
    borderRadius: 24,
    backgroundColor: t.violetSoft,
  },
  name: { ...type.bodyMed, color: t.text },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  chip: {
    backgroundColor: t.surface,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 22,
  },
  chipText: { ...type.small, color: t.muted },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderColor: t.border },
  tab: {
    flex: 1,
    flexDirection: "row",
    gap: 8,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  tile: { width: "100%", gap: 8, marginBottom: 8 },
  tileImage: {
    width: "100%",
    aspectRatio: 0.82,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: t.surfaceAlt,
  },
  tileCaption: { ...type.smallMed, color: t.text },
  history: {
    padding: 16,
    borderRadius: 22,
    backgroundColor: t.surface,
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  section: { ...type.title, color: t.text, fontSize: 20 },
}));
