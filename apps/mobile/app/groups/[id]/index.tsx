import { Alert, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY, money, sgDate } from "@/lib/format";
import { Avatar, Button, Card, ErrorNotice, Loading, Pill, Screen } from "@/components/ui";
import { radius, space, t } from "@/components/theme";

/**
 * What the group is told about each status. Deliberately plain: the host never
 * promises a booking before one exists (ARCHITECTURE §5 rule 2), so neither
 * does this screen.
 */
const STATUS_BLURB: Record<string, string> = {
  voting:       "Waiting on everyone to say if they are in.",
  queued:       "In the queue. We will come back with a price or an honest no.",
  under_review: "Someone is looking at this now.",
  info_needed:  "We need a bit more from you before we can price it.",
  quoted:       "There is a price on the table. One of you accepts and pays.",
  accepted:     "Booking it now. You will get a receipt when it is confirmed.",
  booked:       "Booked. Details and the receipt are in the thread.",
  declined:     "We could not book this one.",
  expired:      "This one timed out.",
  self_serve:   "No booking needed — go and enjoy it.",
  held:         "On hold while something gets sorted out.",
  cancelled:    "Cancelled.",
  draft:        "Not sent yet.",
};

export default function GroupDetailScreen() {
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

  async function shareInvite() {
    try {
      const invite = await api.createInvite(id!, {});
      await Share.share({
        message: `Join ${g.name} on WIBEZ: https://wibez.app/join/${invite.token}`,
      });
    } catch (e) {
      Alert.alert("Could not make a link", e instanceof Error ? e.message : "Try again");
    }
  }

  const reloadAll = () => {
    void group.reload(); void members.reload(); void requests.reload();
  };

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={requests.loading} onRefresh={reloadAll} tintColor={t.muted} />
        }
      >
        <Text style={styles.title}>{g.name}</Text>
        <Text style={styles.sub}>
          {g.member_count} {g.member_count === 1 ? "member" : "members"}
          {g.neighbourhood ? ` · ${g.neighbourhood}` : ""}
        </Text>

        <Pressable onPress={() => router.push(`/groups/${id}/members`)} style={styles.strip}>
          {(members.data ?? []).slice(0, 6).map((m) => (
            <View key={m.user_id} style={styles.stripItem}>
              <Avatar name={m.display_name} size={34} />
            </View>
          ))}
          {(members.data ?? []).length > 6 && (
            <Text style={styles.stripMore}>+{(members.data ?? []).length - 6}</Text>
          )}
        </Pressable>

        {live ? (
          <Card style={{ gap: space.md }}>
            <View style={styles.cardHead}>
              <Text style={styles.cardTitle}>{live.title}</Text>
              <Pill label={REQUEST_STATUS_COPY[live.status] ?? live.status} tone="brand" />
            </View>
            <Text style={styles.blurb}>{STATUS_BLURB[live.status] ?? ""}</Text>

            <View style={styles.factRow}>
              <Text style={styles.factLabel}>Who is in</Text>
              <Text style={styles.factValue}>
                {live.headcount_confirmed} of {live.headcount_requested}
              </Text>
            </View>
            {live.budget_per_head_cents !== null && (
              <View style={styles.factRow}>
                <Text style={styles.factLabel}>Budget</Text>
                <Text style={styles.factValue}>
                  up to {money(live.budget_per_head_cents)} each
                </Text>
              </View>
            )}
            {live.preferred_windows.length > 0 && (
              <View style={styles.factRow}>
                <Text style={styles.factLabel}>When</Text>
                <Text style={styles.factValue}>{sgDate(live.preferred_windows[0]!.start)}</Text>
              </View>
            )}

            <Button
              label="Open"
              variant="secondary"
              onPress={() => router.push(`/requests/${live.id}`)}
            />
          </Card>
        ) : (
          <Card style={{ gap: space.md }}>
            <Text style={styles.cardTitle}>Nothing planned</Text>
            <Text style={styles.blurb}>
              Start something. If it needs booking we will handle it; if it does not,
              we will help you settle a time and get out of the way.
            </Text>
            <Button label="Plan something" onPress={() => router.push(`/groups/${id}/plan`)} />
          </Card>
        )}

        {past.length > 0 && (
          <View style={{ gap: space.sm }}>
            <Text style={styles.sectionLabel}>Earlier</Text>
            {past.slice(0, 10).map((r) => (
              <Pressable key={r.id} onPress={() => router.push(`/requests/${r.id}`)}>
                <Card style={styles.pastRow}>
                  <Text style={styles.pastTitle} numberOfLines={1}>{r.title}</Text>
                  <Pill
                    label={REQUEST_STATUS_COPY[r.status] ?? r.status}
                    tone={r.status === "booked" ? "good" : "neutral"}
                  />
                </Card>
              </Pressable>
            ))}
          </View>
        )}

        <View style={{ gap: space.sm, marginTop: space.md }}>
          {live ? (
            <Button label="Plan something else" variant="secondary"
                    onPress={() => router.push(`/groups/${id}/plan`)} />
          ) : null}
          <Button label="Invite someone" variant="secondary" onPress={shareInvite} />
          <Button label="Group settings" variant="ghost"
                  onPress={() => router.push(`/groups/${id}/settings`)} />
        </View>

        <Text style={styles.note}>
          Chat lands here next — it needs the Firebase project wiring up first.
        </Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  title: { color: t.text, fontSize: 26, fontWeight: "700" },
  sub: { color: t.muted, fontSize: 14, marginTop: -space.md },
  strip: { flexDirection: "row", alignItems: "center", gap: -8 },
  stripItem: { marginRight: -8, borderWidth: 2, borderColor: t.bg, borderRadius: 999 },
  stripMore: { color: t.muted, fontSize: 13, marginLeft: space.lg },
  cardHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  cardTitle: { color: t.text, fontSize: 16, fontWeight: "600", flex: 1 },
  blurb: { color: t.muted, fontSize: 14, lineHeight: 20 },
  factRow: { flexDirection: "row", justifyContent: "space-between" },
  factLabel: { color: t.dim, fontSize: 13 },
  factValue: { color: t.text, fontSize: 13 },
  sectionLabel: { color: t.dim, fontSize: 12, textTransform: "uppercase", letterSpacing: 1 },
  pastRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm, paddingVertical: space.md },
  pastTitle: { color: t.muted, fontSize: 14, flex: 1 },
  note: { color: t.dim, fontSize: 12, textAlign: "center", marginTop: space.lg },
});
