import { Alert, RefreshControl, ScrollView, Share, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { notify } from "@/lib/dialog";
import { inviteLink } from "@/lib/invite-link";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY, money, sgDate } from "@/lib/format";
import {
  Avatar, AvatarStack, Button, Card, ErrorNotice, Loading, Pill, Screen,
  SectionLabel, Touchable,
} from "@/components/ui";
import { avatarGradient, makeStyles, space, type, useTheme } from "@/components/theme";

/**
 * What the group is told about each status. Deliberately plain: the host never
 * promises a booking before one exists (ARCHITECTURE §5 rule 2), so neither
 * does this screen.
 */
const STATUS_BLURB: Record<string, string> = {
  draft:        "Not sent yet.",
  voting:       "Waiting on everyone to say if they're in.",
  queued:       "In the queue. We'll come back with a price or an honest no.",
  under_review: "Someone's looking at this now.",
  info_needed:  "We need a bit more before we can price it.",
  quoted:       "There's a price on the table. One of you accepts and pays.",
  accepted:     "Booking it now. You'll get a receipt once it's confirmed.",
  booked:       "Booked. Details and the receipt are in the thread.",
  declined:     "We couldn't book this one.",
  expired:      "This one timed out.",
  self_serve:   "No booking needed — go and enjoy it.",
  held:         "On hold while something gets sorted out.",
  cancelled:    "Cancelled.",
};

function statusTone(s: string): "brand" | "good" | "warn" | "neutral" {
  if (s === "booked" || s === "accepted") return "good";
  if (s === "quoted" || s === "info_needed") return "warn";
  if (s === "queued" || s === "under_review") return "brand";
  return "neutral";
}

function Action({ icon, label, onPress }: {
  icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void;
}) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  return (
    <Touchable onPress={onPress} style={styles.action}>
      <View style={styles.actionIcon}>
        <Ionicons name={icon} size={19} color={t.text} />
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Touchable>
  );
}

export default function GroupDetailScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { id } = useLocalSearchParams<{ id: string }>();
  const group = useApi(() => api.getGroup(id!), [id]);
  const members = useApi(() => api.listMembers(id!), [id]);
  const requests = useApi(() => api.listRequests(id!), [id]);

  if (group.loading && !group.data) return <Screen><Loading /></Screen>;
  if (group.error) {
    return <Screen><ErrorNotice message={group.error} onRetry={group.reload} /></Screen>;
  }

  const g = group.data!;
  const live = (requests.data ?? []).find(
    (r) => !["declined", "expired", "cancelled", "booked", "self_serve"].includes(r.status),
  );
  const past = (requests.data ?? []).filter((r) => r !== live);
  const people = (members.data ?? []).map((m) => ({
    id: m.user_id, display_name: m.display_name, avatar_url: m.avatar_url,
  }));

  async function shareInvite() {
    try {
      const invite = await api.createInvite(id!, {});
      await Share.share({
        message: `Join ${g.name} on WIBEZ: ${inviteLink(invite.token)}`,
      });
    } catch (e) {
      notify("Couldn't make a link", e instanceof Error ? e.message : "Try again");
    }
  }

  const reloadAll = () => {
    void group.reload(); void members.reload(); void requests.reload();
  };

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={{ paddingBottom: space.xxl }}
        refreshControl={
          <RefreshControl refreshing={requests.loading} onRefresh={reloadAll} tintColor={t.dim} />
        }
      >
        {/* A group deserves a face. The gradient is derived from its name, so it
            is the same one you saw in the list a second ago. */}
        <LinearGradient
          colors={[`${avatarGradient(g.name)[0]}22`, t.bg]}
          style={styles.hero}
        >
          <Avatar name={g.name} url={g.avatar_url} size={72} />
          <Text style={styles.title}>{g.name}</Text>
          <Text style={styles.sub}>
            {g.member_count} {g.member_count === 1 ? "member" : "members"}
            {g.neighbourhood ? ` · ${g.neighbourhood}` : ""}
          </Text>

          <Touchable onPress={() => router.push(`/groups/${id}/members`)}
                     style={{ marginTop: space.md }}>
            <AvatarStack people={people} size={30} />
          </Touchable>

          <View style={styles.actions}>
            <Action icon="chatbubble-ellipses" label="Chat"
                    onPress={() => router.push(`/groups/${id}/chat`)} />
            {!g.archived_at && <Action icon="sparkles" label="Plan"
                    onPress={() => router.push(`/groups/${id}/plan`)} />}
            <Action icon="wallet" label="Money"
                    onPress={() => router.push(`/groups/${id}/money`)} />
            {!g.archived_at && (g.my_role === "owner" || g.my_role === "admin") && <Action icon="person-add" label="Invite" onPress={shareInvite} />}
            <Action icon="options" label="Settings"
                    onPress={() => router.push(`/groups/${id}/settings`)} />
          </View>
        </LinearGradient>

        <View style={styles.body}>
          {live ? (
            <Touchable onPress={() => router.push(`/requests/${live.id}`)}>
              <Card style={{ gap: space.md }}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTitle} numberOfLines={1}>{live.title}</Text>
                  <Pill
                    label={REQUEST_STATUS_COPY[live.status] ?? live.status}
                    tone={statusTone(live.status)}
                  />
                </View>
                <Text style={styles.blurb}>{STATUS_BLURB[live.status] ?? ""}</Text>

                {/* Commitment, shown as a bar. A fraction alone does not land. */}
                <View>
                  <View style={styles.barTrack}>
                    <View style={[styles.barFill, {
                      width: `${Math.min(100, Math.round(
                        (live.headcount_confirmed / Math.max(1, live.headcount_requested)) * 100,
                      ))}%`,
                    }]} />
                  </View>
                  <View style={styles.barMeta}>
                    <Text style={styles.factLabel}>
                      {live.headcount_confirmed} of {live.headcount_requested} in
                    </Text>
                    {live.preferred_windows[0] && (
                      <Text style={styles.factLabel}>
                        {sgDate(live.preferred_windows[0].start)}
                      </Text>
                    )}
                  </View>
                </View>

                {live.budget_per_head_cents !== null && (
                  <Text style={styles.budget}>
                    Up to {money(live.budget_per_head_cents)} each
                  </Text>
                )}
              </Card>
            </Touchable>
          ) : (
            <Card style={{ gap: space.md }}>
              <Text style={styles.cardTitle}>Nothing planned</Text>
              <Text style={styles.blurb}>
                Start something. If it needs booking we&apos;ll handle it; if it doesn&apos;t,
                we&apos;ll help you settle a time and get out of the way.
              </Text>
              {!g.archived_at && <Button label="Plan something" onPress={() => router.push(`/groups/${id}/plan`)} />}
            </Card>
          )}

          {past.length > 0 && (
            <View style={{ gap: space.sm, marginTop: space.xl }}>
              <SectionLabel>Earlier</SectionLabel>
              {past.slice(0, 10).map((r) => (
                <Touchable key={r.id} onPress={() => router.push(`/requests/${r.id}`)}>
                  <Card style={styles.pastRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pastTitle} numberOfLines={1}>{r.title}</Text>
                      <Text style={styles.pastMeta}>
                        {r.resolved_at ? sgDate(r.resolved_at) : sgDate(r.created_at)}
                      </Text>
                    </View>
                    <Pill
                      label={REQUEST_STATUS_COPY[r.status] ?? r.status}
                      tone={r.status === "booked" ? "good" : "neutral"}
                    />
                  </Card>
                </Touchable>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  hero: { alignItems: "center", paddingTop: space.md, paddingBottom: space.xl },
  title: { ...type.display, color: t.text, marginTop: space.md },
  sub: { ...type.small, color: t.dim, marginTop: 4 },

  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: space.lg, marginTop: space.xl },
  action: { alignItems: "center", gap: 6 },
  actionIcon: {
    width: 46, height: 46, borderRadius: 23, backgroundColor: t.surface,
    alignItems: "center", justifyContent: "center",
  },
  actionLabel: { ...type.micro, color: t.muted },

  body: { paddingHorizontal: space.lg },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between",
              gap: space.sm },
  cardTitle: { ...type.heading, color: t.text, flex: 1 },
  blurb: { ...type.small, color: t.muted, lineHeight: 19 },

  barTrack: { height: 5, borderRadius: 999, backgroundColor: t.surfaceAlt, overflow: "hidden" },
  barFill: { height: "100%", backgroundColor: t.brand, borderRadius: 999 },
  barMeta: { flexDirection: "row", justifyContent: "space-between", marginTop: 7 },
  factLabel: { ...type.micro, color: t.dim },
  budget: { ...type.small, color: t.muted },

  pastRow: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md },
  pastTitle: { ...type.small, color: t.text },
  pastMeta: { ...type.micro, color: t.dim, marginTop: 2 },
}));
