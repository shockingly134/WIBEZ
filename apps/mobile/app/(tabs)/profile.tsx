import { RefreshControl, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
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
import { useAdaptiveLayout } from "@/lib/adaptive-layout";
import { planningLimitsEnabled } from "@/lib/planning-limits";
export default function ProfileScreen() {
  const { t } = useTheme();
  const s = styles();
  const { split, gutter } = useAdaptiveLayout();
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
  if (!profile.data && !profile.error)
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
  const p = profile.data;
  if (!p) return null;
  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[s.content, { paddingHorizontal: gutter }]}
        refreshControl={
          <RefreshControl
            refreshing={profile.loading}
            onRefresh={reload}
            tintColor={t.violet}
          />
        }
      >
        <View style={[s.profileLayout, split && { flexDirection: "row", alignItems: "flex-start" }]}>
        <View style={[s.hero, { width: split ? 352 : "100%" }]}>
          <View style={s.heroTop}>
            <Touchable
              accessibilityLabel="Profile settings"
              surfaceFeedback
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
              <Text style={s.number}>{p.history.length}</Text>
              <Text style={s.meta}>Activities</Text>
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
              variant="secondary"
              onPress={() => router.push("/people")}
            />
          </View>
        </View>
        <View style={[s.profileBody, split && { flex: 1 }]}>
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
            <Ionicons name="person-add-outline" size={24} color={t.muted} />
            <Text style={s.name}>
              {
                connections.data.filter(
                  (c) => c.status === "pending" && c.incoming,
                ).length
              }{" "}
              connection requests
            </Text>
            <Ionicons name="chevron-forward" size={20} color={t.dim} />
          </Touchable>
        )}
        {/* The meter lives here only: it is about you, not about the chats or the wallet. */}
        <WibezMeter score={p.wibez_score} band={p.wibez_band} card />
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
          <Ionicons name="wallet-outline" size={24} color={t.muted} />
          <View style={{ flex: 1 }}>
            <Text style={s.name}>Your wallet</Text>
            <Text style={s.meta}>Group balances, PayNow QR & activity</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={t.dim} />
        </Touchable>
        {planningLimitsEnabled() && (
          <Touchable
            accessibilityLabel="Edit your planning profile"
            onPress={() => router.push("/onboarding?from=profile")}
            style={s.notice}
          >
            <Ionicons name="compass-outline" size={24} color={t.muted} />
            <View style={{ flex: 1 }}>
              <Text style={s.name}>Your planning profile</Text>
              <Text style={s.meta}>Home base, travel, budget and what matters. Only you see it</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={t.dim} />
          </Touchable>
        )}
        <Touchable
          accessibilityLabel="See what left your device"
          onPress={() => router.push("/settings/privacy")}
          style={s.notice}
        >
          <Ionicons name="shield-checkmark-outline" size={24} color={t.muted} />
          <View style={{ flex: 1 }}>
            <Text style={s.name}>What left your device</Text>
            <Text style={s.meta}>Every AI action, where it ran and what was sent</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={t.dim} />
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
        <View style={{ gap: 14 }}>
          <Text style={s.section}>Activity history</Text>
          {p.history.map((h) => (
            <View key={`${h.id}-${h.recorded_at}`} style={s.history}>
              <Ionicons name={h.outcome === "attended" ? "checkmark-circle-outline" : "calendar-outline"} size={24} color={t.muted} />
              <View style={{ flex: 1, gap: 3 }}><Text style={s.name}>{h.title}</Text><Text style={s.meta}>{h.group_name} · {sgDate(h.recorded_at)} · {h.outcome.replace("_", " ")}</Text></View>
            </View>
          ))}
          {!p.history.length && <Text style={s.body}>Events you attend appear here.</Text>}
        </View>
        {(suggestions.data ?? []).length > 0 && (
          <View style={{ gap: 14 }}>
            <View style={s.row}>
              <Text style={s.section}>Suggested people</Text>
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
        </View>
        </View>
      </ScrollView>
    </Screen>
  );
}
const styles = makeStyles((t) => ({
  content: {
    padding: 20,
    paddingBottom: 32,
    gap: 22,
    maxWidth: 1180,
    width: "100%",
    alignSelf: "center",
  },
  profileLayout: { gap: 32 },
  profileBody: { minWidth: 0, gap: 22 },
  hero: {
    borderRadius: 16,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.border,
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 24,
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
    borderRadius: 12,
    backgroundColor: t.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarRing: {
    padding: 5,
    borderRadius: 60,
    borderWidth: 1,
    borderColor: t.border,
  },
  title: { ...type.title, color: t.text, fontSize: 28, textAlign: "center" },
  body: { ...type.small, color: t.muted, lineHeight: 21 },
  meta: { ...type.micro, color: t.muted, letterSpacing: 0 },
  stats: {
    flexDirection: "row",
    alignSelf: "stretch",
    paddingVertical: 8,
    backgroundColor: t.surfaceAlt,
    borderRadius: 12,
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
    padding: 16,
    minHeight: 64,
    borderRadius: 14,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.border,
  },
  name: { ...type.bodyMed, color: t.text },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  chip: {
    backgroundColor: t.surface,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.border,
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
    borderRadius: 14,
    backgroundColor: t.surface,
    borderWidth: 1,
    borderColor: t.border,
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
  section: { ...type.heading, color: t.text, fontSize: 20 },
}));
