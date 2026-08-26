import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { GroupSummary } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY } from "@/lib/format";
import {
  Avatar, Button, Card, Empty, ErrorNotice, FadeIn, ListSkeleton, Pill, Screen, Touchable,
} from "@/components/ui";
import { radius, space, t, type } from "@/components/theme";

/** What a member sees. Nothing here exposes the queue's internals. */
function statusTone(status: string): "brand" | "good" | "warn" | "neutral" {
  if (status === "booked" || status === "accepted") return "good";
  if (status === "quoted" || status === "info_needed") return "warn";
  if (status === "queued" || status === "under_review") return "brand";
  return "neutral";
}

function GroupRow({ group, index }: { group: GroupSummary; index: number }) {
  const live = group.live_request;

  return (
    <FadeIn delay={index * 45}>
      <Touchable onPress={() => router.push(`/groups/${group.id}`)}>
        <Card style={styles.row}>
          <View style={styles.rowTop}>
            <Avatar name={group.name} url={group.avatar_url} size={50} />
            <View style={styles.rowText}>
              <Text style={styles.groupName} numberOfLines={1}>{group.name}</Text>
              <Text style={styles.groupMeta} numberOfLines={1}>
                {group.member_count} {group.member_count === 1 ? "member" : "members"}
                {group.neighbourhood ? ` · ${group.neighbourhood}` : ""}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={t.dim} />
          </View>

          {live ? (
            <View style={styles.live}>
              <View style={{ flex: 1 }}>
                <Text style={styles.liveTitle} numberOfLines={1}>{live.title}</Text>
              </View>
              <Pill
                label={REQUEST_STATUS_COPY[live.status] ?? live.status}
                tone={statusTone(live.status)}
              />
            </View>
          ) : (
            <View style={styles.live}>
              <Text style={styles.quiet}>Nothing planned yet</Text>
            </View>
          )}
        </Card>
      </Touchable>
    </FadeIn>
  );
}

export default function GroupsScreen() {
  const { data, error, loading, reload } = useApi(() => api.listGroups());

  if (loading && !data) return <Screen><ListSkeleton rows={4} /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const groups = data ?? [];

  return (
    <Screen>
      <FlatList
        data={groups}
        keyExtractor={(g) => g.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.dim} />
        }
        ListHeaderComponent={
          groups.length > 0 ? (
            <View style={styles.header}>
              <Text style={styles.hello}>Your groups</Text>
              <Touchable onPress={() => router.push("/groups/new")} style={styles.newButton}>
                <Ionicons name="add" size={20} color={t.text} />
              </Touchable>
            </View>
          ) : null
        }
        renderItem={({ item, index }) => <GroupRow group={item} index={index} />}
        ListEmptyComponent={
          <Empty
            emoji="👥"
            title="No groups yet"
            body="Start one and send the link to your friends. They don't need an account to see what they're joining."
            action={<Button label="Create a group" onPress={() => router.push("/groups/new")} />}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  row: { gap: 0, padding: space.md },
  rowTop: { flexDirection: "row", alignItems: "center", gap: space.md },
  rowText: { flex: 1 },
  groupName: { ...type.heading, color: t.text },
  groupMeta: { ...type.small, color: t.dim, marginTop: 3 },
  live: {
    flexDirection: "row", alignItems: "center", gap: space.sm,
    marginTop: space.md, paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.border,
  },
  liveTitle: { ...type.small, color: t.muted },
  quiet: { ...type.small, color: t.dim },
});
