import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { GroupSummary } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY } from "@/lib/format";
import { Avatar, Button, Card, Empty, ErrorNotice, Loading, Pill, Screen } from "@/components/ui";
import { radius, space, t } from "@/components/theme";

/** The status colours a member sees. Nothing here reveals the queue's internals. */
function statusTone(status: string): "brand" | "good" | "warn" | "neutral" {
  if (status === "booked" || status === "accepted") return "good";
  if (status === "quoted" || status === "info_needed") return "warn";
  if (status === "queued" || status === "under_review") return "brand";
  return "neutral";
}

function GroupRow({ group }: { group: GroupSummary }) {
  const live = group.live_request;
  return (
    <Pressable onPress={() => router.push(`/groups/${group.id}`)}>
      <Card style={styles.row}>
        <View style={styles.rowTop}>
          <Avatar name={group.name} />
          <View style={styles.rowText}>
            <Text style={styles.groupName}>{group.name}</Text>
            <Text style={styles.groupMeta}>
              {group.member_count} {group.member_count === 1 ? "member" : "members"}
              {group.neighbourhood ? ` · ${group.neighbourhood}` : ""}
            </Text>
          </View>
        </View>

        {live ? (
          <View style={styles.liveRequest}>
            <Text style={styles.liveTitle} numberOfLines={1}>{live.title}</Text>
            <Pill
              label={REQUEST_STATUS_COPY[live.status] ?? live.status}
              tone={statusTone(live.status)}
            />
          </View>
        ) : (
          <Text style={styles.quiet}>Nothing planned yet</Text>
        )}
      </Card>
    </Pressable>
  );
}

export default function GroupsScreen() {
  const { data, error, loading, reload } = useApi(() => api.listGroups());

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  return (
    <Screen>
      <FlatList
        data={data ?? []}
        keyExtractor={(g) => g.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.muted} />
        }
        renderItem={({ item }) => <GroupRow group={item} />}
        ListEmptyComponent={
          <Empty
            title="No groups yet"
            body="Start one and send the link to your friends. They do not need an account to see what they are joining."
            action={
              <Button label="Create a group" onPress={() => router.push("/groups/new")} />
            }
          />
        }
        ListFooterComponent={
          (data ?? []).length > 0 ? (
            <View style={{ marginTop: space.lg }}>
              <Button
                label="Create another group"
                variant="secondary"
                onPress={() => router.push("/groups/new")}
              />
            </View>
          ) : null
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: space.lg, gap: space.md, flexGrow: 1 },
  row: { gap: space.md },
  rowTop: { flexDirection: "row", alignItems: "center", gap: space.md },
  rowText: { flex: 1 },
  groupName: { color: t.text, fontSize: 16, fontWeight: "600" },
  groupMeta: { color: t.muted, fontSize: 13, marginTop: 2 },
  liveRequest: {
    borderTopWidth: 1, borderTopColor: t.border, paddingTop: space.md,
    gap: space.sm,
  },
  liveTitle: { color: t.text, fontSize: 14 },
  quiet: {
    color: t.dim, fontSize: 13, borderTopWidth: 1, borderTopColor: t.border,
    paddingTop: space.md,
  },
});
