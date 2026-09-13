import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { GroupSummary } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY, relative } from "@/lib/format";
import {
  Avatar, Button, Empty, ErrorNotice, FadeIn, ListSkeleton, Pill, Screen, Touchable,
} from "@/components/ui";
import { radius, space, t, type } from "@/components/theme";
import { Lottie } from "@/components/lottie";
import { inviteAnimation } from "@/animations";

/** What a member sees. Nothing here exposes the queue's internals. */
function statusTone(status: string): "brand" | "good" | "warn" | "neutral" {
  if (status === "booked" || status === "accepted") return "good";
  if (status === "quoted" || status === "info_needed") return "warn";
  if (status === "queued" || status === "under_review") return "brand";
  return "neutral";
}

/**
 * One row, read the way a chat list is read: name, what was last said, when, and
 * whether there is anything new. The live request rides underneath, because a
 * plan in flight is the one thing more important than the last message.
 */
function GroupRow({ group, index }: { group: GroupSummary; index: number }) {
  const live = group.live_request;
  const last = group.last_message;
  const unread = group.unread_count > 0;

  const preview = last
    ? `${last.mine ? "You: " : last.kind === "host" ? "" : `${last.author_name.split(" ")[0]}: `}${last.body}`
    : `${group.member_count} ${group.member_count === 1 ? "member" : "members"}`
      + (group.neighbourhood ? ` · ${group.neighbourhood}` : "");

  return (
    <FadeIn delay={Math.min(index, 6) * 40}>
      <Touchable onPress={() => router.push(`/groups/${group.id}`)}>
        <View style={styles.row}>
          <Avatar name={group.name} url={group.avatar_url} size={52} />

          <View style={{ flex: 1, gap: 3 }}>
            <View style={styles.rowTop}>
              <Text style={styles.groupName} numberOfLines={1}>{group.name}</Text>
              {last && (
                <Text style={[styles.when, unread && { color: t.brand }]}>
                  {relative(last.created_at)}
                </Text>
              )}
            </View>

            <View style={styles.rowBottom}>
              <Text
                style={[styles.preview, unread && styles.previewUnread]}
                numberOfLines={1}
              >
                {preview}
              </Text>
              {unread && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>
                    {group.unread_count > 99 ? "99+" : group.unread_count}
                  </Text>
                </View>
              )}
            </View>

            {live && (
              <View style={styles.live}>
                <Ionicons name="sparkles" size={11} color={t.dim} />
                <Text style={styles.liveTitle} numberOfLines={1}>{live.title}</Text>
                <Pill
                  label={REQUEST_STATUS_COPY[live.status] ?? live.status}
                  tone={statusTone(live.status)}
                />
              </View>
            )}
          </View>
        </View>
      </Touchable>
    </FadeIn>
  );
}

export default function GroupsScreen() {
  const { data, error, loading, reload } = useApi(() => api.listGroups());
  const [query, setQuery] = useState("");

  /** Filtering what is already loaded is instant; the search tab covers the rest. */
  const groups = useMemo(() => {
    const all = data ?? [];
    const q = query.trim().toLowerCase();
    if (q.length === 0) return all;
    return all.filter((g) =>
      g.name.toLowerCase().includes(q)
      || (g.neighbourhood ?? "").toLowerCase().includes(q)
      || (g.last_message?.body ?? "").toLowerCase().includes(q));
  }, [data, query]);

  const totalUnread = (data ?? []).reduce((n, g) => n + g.unread_count, 0);

  if (loading && !data) return <Screen><ListSkeleton rows={5} /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  return (
    <Screen>
      <FlatList
        data={groups}
        keyExtractor={(g) => g.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.dim} />
        }
        ListHeaderComponent={
          (data ?? []).length > 0 ? (
            <View style={{ gap: space.md, marginBottom: space.xs }}>
              <View style={styles.header}>
                <View>
                  <Text style={styles.hello}>Groups</Text>
                  {totalUnread > 0 && (
                    <Text style={styles.unreadSummary}>
                      {totalUnread} unread
                    </Text>
                  )}
                </View>
                <Touchable onPress={() => router.push("/groups/new")} style={styles.newButton}>
                  <Ionicons name="add" size={20} color={t.onBrand} />
                </Touchable>
              </View>

              <View style={styles.searchBox}>
                <Ionicons name="search" size={16} color={t.dim} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search your groups"
                  placeholderTextColor={t.dim}
                  style={styles.searchInput}
                  returnKeyType="search"
                />
                {query.length > 0 && (
                  <Pressable onPress={() => setQuery("")} hitSlop={8}>
                    <Ionicons name="close-circle" size={16} color={t.dim} />
                  </Pressable>
                )}
              </View>
            </View>
          ) : null
        }
        renderItem={({ item, index }) => <GroupRow group={item} index={index} />}
        ListEmptyComponent={
          query.length > 0 ? (
            <Empty
              emoji="🔍"
              title="Nothing matches"
              body={`No group here called "${query.trim()}". Try Discover to find something open.`}
            />
          ) : (
            <Empty
              art={<Lottie source={inviteAnimation} size={150} loop />}
              title="No groups yet"
              body="Start one and send the link to your friends. They don't need an account to see what they're joining."
              action={<Button label="Create a group" onPress={() => router.push("/groups/new")} />}
            />
          )
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: space.lg, gap: space.xs, flexGrow: 1 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  hello: { ...type.display, color: t.text },
  unreadSummary: { ...type.micro, color: t.brand, marginTop: 2, letterSpacing: 0 },
  newButton: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: t.brand,
    alignItems: "center", justifyContent: "center",
  },

  searchBox: {
    flexDirection: "row", alignItems: "center", gap: space.sm,
    backgroundColor: t.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: space.md, paddingVertical: 10,
  },
  searchInput: { flex: 1, ...type.body, color: t.text, padding: 0 },

  row: {
    flexDirection: "row", alignItems: "center", gap: space.md,
    paddingVertical: space.md, paddingHorizontal: space.xs,
  },
  rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  groupName: { ...type.heading, color: t.text, flex: 1 },
  when: { ...type.micro, color: t.dim, letterSpacing: 0 },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: space.sm },
  preview: { ...type.small, color: t.muted, flex: 1 },
  previewUnread: { color: t.text, fontWeight: "600" },
  badge: {
    minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6,
    backgroundColor: t.brand, alignItems: "center", justifyContent: "center",
  },
  badgeText: { ...type.micro, color: t.onBrand, letterSpacing: 0 },
  live: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  liveTitle: { ...type.micro, color: t.dim, letterSpacing: 0, flexShrink: 1 },
});
