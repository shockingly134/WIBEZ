import { isActivePlan } from "@wibez/core";
import { RefreshControl, ScrollView, Share, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { inviteLink } from "@/lib/invite-link";
import { notify } from "@/lib/dialog";
import { REQUEST_STATUS_COPY, sgDate } from "@/lib/format";
import {
  Avatar,
  AvatarStack,
  Button,
  Card,
  ErrorNotice,
  FadeIn,
  Loading,
  Pill,
  Screen,
  Touchable,
} from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";

export default function GroupProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTheme();
  const s = useStyles();
  const group = useApi(() => api.getGroup(id!), [id]);
  const members = useApi(() => api.listMembers(id!), [id]);
  const requests = useApi(() => api.listRequests(id!), [id]);
  if (!group.data && group.loading)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (group.error || !group.data)
    return (
      <Screen>
        <ErrorNotice
          message={group.error ?? "Group unavailable"}
          onRetry={group.reload}
        />
      </Screen>
    );
  const g = group.data;
  // Still being organised (plan policy): Proposed, Review, Quote, or paid but not yet booked.
  const active = (requests.data ?? []).filter((p) => isActivePlan(p));
  const history = (requests.data ?? []).filter((p) => !active.includes(p));
  const canEdit =
    (g.my_role === "owner" || g.my_role === "admin") && !g.archived_at;
  async function invite() {
    try {
      const link = await api.createInvite(id!, {});
      await Share.share({
        message: `Join ${g.name} on WIBEZ: ${inviteLink(link.token)}`,
      });
    } catch (e) {
      notify(
        "Could not create invite",
        e instanceof Error ? e.message : "Try again",
      );
    }
  }
  const refresh = () => {
    void group.reload();
    void members.reload();
    void requests.reload();
  };
  const action = (
    icon: keyof typeof Ionicons.glyphMap,
    label: string,
    onPress: () => void,
  ) => (
    <View style={{ flex: 1 }}>
      <Touchable onPress={onPress} style={s.action}>
        <Ionicons name={icon} size={23} color={t.violet} />
        <Text style={s.actionLabel}>{label}</Text>
      </Touchable>
    </View>
  );
  return (
    <Screen>
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={
          <RefreshControl
            refreshing={group.loading}
            onRefresh={refresh}
            tintColor={t.violet}
          />
        }
      >
        <FadeIn>
          <LinearGradient colors={[t.violetSoft, t.bg]} style={s.hero}>
            <Avatar name={g.name} url={g.avatar_url} size={90} />
            <Text style={s.name}>{g.name}</Text>
            <Text style={s.meta}>
              {g.member_count} {g.member_count === 1 ? "member" : "members"}
              {g.neighbourhood ? ` · ${g.neighbourhood}` : ""}
              {g.archived_at ? " · Archived" : ""}
            </Text>
            <Pill
              label={`You’re ${g.my_role === "owner" ? "the owner" : g.my_role === "admin" ? "a group admin" : "a member"}`}
            />
            <Touchable
              accessibilityLabel="View group members"
              onPress={() => router.push(`/groups/${id}/members`)}
              style={{ padding: 8 }}
            >
              <AvatarStack
                people={(members.data ?? []).map((m) => ({
                  id: m.user_id,
                  display_name: m.display_name,
                  avatar_url: m.avatar_url,
                }))}
              />
            </Touchable>
          </LinearGradient>
        </FadeIn>
        <View style={s.actions}>
          {action("chatbubble-ellipses-outline", "Chat", () => {
            if (router.canGoBack()) router.back();
            else router.replace(`/groups/${id}/chat`);
          })}
          {action("wallet-outline", "Money", () =>
            router.push(`/groups/${id}/money`),
          )}
          {canEdit
            ? action("link-outline", "Invite", invite)
            : action("people-outline", "Members", () =>
                router.push(`/groups/${id}/members`),
              )}
          {action("options-outline", "Settings", () =>
            router.push(`/groups/${id}/settings`),
          )}
        </View>
        <View style={s.heading}>
          <Text style={s.sectionTitle}>Plans in motion</Text>
          {!g.archived_at && (
            <Touchable
              onPress={() => router.push(`/groups/${id}/plan`)}
              style={s.newPlan}
            >
              <Ionicons name="add" size={18} color={t.violet} />
              <Text style={s.link}>New plan</Text>
            </Touchable>
          )}
        </View>
        {requests.error ? (
          <ErrorNotice message={requests.error} onRetry={requests.reload} />
        ) : requests.loading && !requests.data ? (
          <Loading />
        ) : active.length === 0 ? (
          <Card style={{ gap: 12 }}>
            <Text style={s.rowTitle}>One chat. Endless possibilities.</Text>
            <Text style={s.body}>
              Plan dinner, a game, or a weekend out. Every plan keeps its own
              votes and details.
            </Text>
            {!g.archived_at && (
              <Button
                label="Start a plan"
                variant="secondary"
                onPress={() => router.push(`/groups/${id}/plan`)}
              />
            )}
          </Card>
        ) : (
          active.map((plan, index) => (
            <FadeIn key={plan.id} delay={index * 35}>
              <Touchable
                onPress={() => router.push(`/requests/${plan.id}`)}
                style={s.plan}
              >
                <View style={s.planIcon}>
                  <Ionicons
                    name="calendar-outline"
                    size={23}
                    color={t.violet}
                  />
                </View>
                <View style={{ flex: 1, gap: 7 }}>
                  <Text style={s.rowTitle}>{plan.title}</Text>
                  <Text style={s.meta}>
                    {plan.preferred_windows[plan.selected_window_index ?? 0]
                      ? sgDate(plan.preferred_windows[plan.selected_window_index ?? 0].start)
                      : "Time to be decided"}{" "}
                    · {plan.headcount_confirmed} confirmed
                  </Text>
                  <Pill
                    label={REQUEST_STATUS_COPY[plan.status] ?? plan.status}
                    tone="brand"
                  />
                </View>
                <Ionicons name="chevron-forward" size={18} color={t.muted} />
              </Touchable>
            </FadeIn>
          ))
        )}
        {history.length > 0 && (
          <>
            <Text style={s.sectionTitle}>Plan history</Text>
            {history.map((plan) => (
              <Touchable
                key={plan.id}
                onPress={() => router.push(`/requests/${plan.id}`)}
                style={s.plan}
              >
                <View style={{ flex: 1, gap: 5 }}>
                  <Text style={s.rowTitle}>{plan.title}</Text>
                  <Text style={s.meta}>
                    {sgDate(plan.resolved_at ?? plan.created_at)}
                  </Text>
                </View>
                <Pill
                  label={REQUEST_STATUS_COPY[plan.status] ?? plan.status}
                  tone={plan.status === "booked" ? "good" : "neutral"}
                />
              </Touchable>
            ))}
          </>
        )}
        {members.error && (
          <ErrorNotice message={members.error} onRetry={members.reload} />
        )}
      </ScrollView>
    </Screen>
  );
}
const useStyles = makeStyles((t) => ({
  content: {
    padding: 20,
    gap: 20,
    paddingBottom: 40,
    maxWidth: 760,
    width: "100%",
    alignSelf: "center",
  },
  hero: { alignItems: "center", padding: 22, borderRadius: 28, gap: 12 },
  name: { ...type.display, color: t.text, textAlign: "center" },
  meta: { ...type.small, color: t.muted, lineHeight: 21 },
  actions: { flexDirection: "row", gap: 8 },
  action: {
    minHeight: 80,
    backgroundColor: t.surface,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  actionLabel: { ...type.micro, color: t.text },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  sectionTitle: { ...type.title, color: t.text },
  newPlan: {
    minHeight: 44,
    paddingHorizontal: 12,
    backgroundColor: t.violetSoft,
    borderRadius: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  link: { ...type.smallMed, color: t.violet },
  plan: {
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    padding: 18,
    borderRadius: 22,
    backgroundColor: t.surface,
  },
  planIcon: {
    backgroundColor: t.violetSoft,
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: { ...type.heading, color: t.text },
  body: { ...type.small, color: t.muted, lineHeight: 22 },
}));
