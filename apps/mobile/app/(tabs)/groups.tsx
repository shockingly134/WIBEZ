import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import type { GroupSummary } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY, relative } from "@/lib/format";
import {
  Avatar, Button, Empty, ErrorNotice, FadeIn, ListSkeleton, Screen, Touchable,
} from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { Logo } from "@/components/logo";
import { Lottie } from "@/components/lottie";
import { inviteAnimation } from "@/animations";

/** What a member sees. Nothing here exposes the queue's internals. */
function statusTone(status: string): "brand" | "good" | "warn" | "neutral" {
  if (status === "booked" || status === "accepted") return "good";
  if (status === "quoted" || status === "info_needed") return "warn";
  if (status === "queued" || status === "under_review") return "brand";
  return "neutral";
}

type Filter = "all" | "unread" | "plans" | "matched" | "archived";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all",     label: "All" },
  { id: "unread",  label: "Unread" },
  { id: "plans",   label: "Plans" },
  { id: "matched", label: "Matched" },
  { id: "archived", label: "Archived" },
];

/**
 * A ring drawn *around* the avatar rather than a border on it.
 *
 * A border would eat into the image and leave every face cropped a little
 * tighter. Two nested views cost nothing and keep the photo whole.
 */
function RingedAvatar({ group, unread }: { group: GroupSummary; unread: boolean }) {
  const { t } = useTheme();
  const styles = useStylesSheet();

  return (
    <View>
      <LinearGradient
        // Unread rings in the brand colour; read ones stay quiet, so the ring
        // carries information rather than decorating every row identically.
        colors={unread ? [t.brand, t.brandDeep] : [t.surfaceAlt, t.border]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={styles.ring}
      >
        <View style={styles.ringInner}>
          <Avatar name={group.name} url={group.avatar_url} size={48} />
        </View>
      </LinearGradient>

      {group.kind === "matched" && (
        <View style={styles.kindDot}>
          <Ionicons name="globe" size={10} color={t.onBrand} />
        </View>
      )}
    </View>
  );
}

/** Activity type and neighbourhood — the two facts that tell groups apart. */
function MetaChips({ group }: { group: GroupSummary }) {
  const styles = useStylesSheet();
  const chips = [group.live_request?.activity_type, group.neighbourhood]
    .filter(Boolean) as string[];

  if (chips.length === 0) return null;
  return (
    <View style={styles.chips}>
      {chips.slice(0, 2).map((chip) => (
        <View key={chip} style={styles.chip}>
          <Text style={styles.chipText} numberOfLines={1}>{chip}</Text>
        </View>
      ))}
    </View>
  );
}

/**
 * One row, read the way a chat list is read: name, what was last said, when,
 * and whether there is anything new. The live plan rides underneath, because a
 * plan in flight is the one thing more important than the last message.
 */
function GroupRow({ group, index }: { group: GroupSummary; index: number }) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const live = group.live_request;
  const last = group.last_message;
  const unread = group.unread_count > 0;

  const preview = last
    ? `${last.mine ? "You: " : last.kind === "host" ? "" : `${last.author_name.split(" ")[0]}: `}${last.body}`
    : `${group.member_count} ${group.member_count === 1 ? "member" : "members"}`;

  const toneColour = (tone: ReturnType<typeof statusTone>) =>
    tone === "good" ? t.green : tone === "warn" ? t.amber : tone === "brand" ? t.brand : t.dim;

  return (
    <FadeIn delay={Math.min(index, 6) * 40}>
      <Touchable onPress={() => router.push(`/groups/${group.id}`)}>
        <View style={styles.row}>
          <RingedAvatar group={group} unread={unread} />

          <View style={styles.rowBody}>
            <View style={styles.rowTop}>
              <Text style={styles.groupName} numberOfLines={1}>{group.name}</Text>
              {last && (
                <Text style={[styles.when, unread && styles.whenUnread]}>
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
              {/* Muted is about notifications, not about reading — so the bell
                  sits beside the count rather than replacing it. */}
              {group.notifications_muted && (
                <Ionicons name="notifications-off" size={14} color={t.dim} />
              )}
              {unread && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>
                    {group.unread_count > 99 ? "99+" : group.unread_count}
                  </Text>
                </View>
              )}
            </View>

            {live ? (
              <View style={styles.live}>
                <View style={[styles.liveDot, { backgroundColor: toneColour(statusTone(live.status)) }]} />
                <Text style={styles.liveTitle} numberOfLines={1}>{live.title}</Text>
                <Text style={styles.liveStatus} numberOfLines={1}>
                  {REQUEST_STATUS_COPY[live.status] ?? live.status}
                </Text>
              </View>
            ) : (
              <MetaChips group={group} />
            )}
          </View>
        </View>
      </Touchable>
    </FadeIn>
  );
}

export default function GroupsScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { data, error, loading, reload } = useApi(() => api.listGroups(true));
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const all = useMemo(() => data ?? [], [data]);

  const counts = useMemo(() => ({
    all: all.filter(g => !g.archived_at).length,
    archived: all.filter(g => !!g.archived_at).length,
    unread: all.filter((g) => !g.archived_at && g.unread_count > 0).length,
    plans: all.filter((g) => !g.archived_at && g.live_request !== null).length,
    matched: all.filter((g) => !g.archived_at && g.kind === "matched").length,
  }), [all]);

  /** Filtering what is already loaded is instant; the search tab covers the rest. */
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((g) => {
      if (filter === "archived" ? !g.archived_at : Boolean(g.archived_at)) return false;
      if (filter === "unread" && g.unread_count === 0) return false;
      if (filter === "plans" && !g.live_request) return false;
      if (filter === "matched" && g.kind !== "matched") return false;
      if (q.length === 0) return true;
      return g.name.toLowerCase().includes(q)
        || (g.neighbourhood ?? "").toLowerCase().includes(q)
        || (g.last_message?.body ?? "").toLowerCase().includes(q);
    });
  }, [all, query, filter]);

  const totalUnread = all.reduce((n, g) => n + g.unread_count, 0);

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
          all.length > 0 ? (
            <View style={styles.headerBlock}>
              <View style={styles.header}>
                <View style={styles.titleRow}>
                  <Logo size={30} />
                  <Text style={styles.title}>Chats</Text>
                </View>

                <View style={styles.actions}>
                  <Touchable accessibilityLabel="Discover groups and activities" onPress={() => router.push("/discover")} style={styles.action}>
                    <Ionicons name="compass-outline" size={19} color={t.text} />
                  </Touchable>
                  <Touchable accessibilityLabel="Create a group" onPress={() => router.push("/groups/new")} style={styles.action}>
                    <Ionicons name="create-outline" size={19} color={t.text} />
                    {totalUnread > 0 && <View style={styles.actionDot} />}
                  </Touchable>
                </View>
              </View>

              <View style={styles.searchBox}>
                <Ionicons name="search" size={16} color={t.dim} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search chats…"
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

              <FlatList
                horizontal
                showsHorizontalScrollIndicator={false}
                data={FILTERS}
                keyExtractor={(f) => f.id}
                contentContainerStyle={styles.filterRow}
                renderItem={({ item }) => {
                  const active = filter === item.id;
                  const count = counts[item.id];
                  return (
                    <Touchable onPress={() => setFilter(item.id)} haptic="light">
                      <View style={[styles.filter, active && styles.filterOn]}>
                        <Text style={[styles.filterText, active && styles.filterTextOn]}>
                          {item.label}
                        </Text>
                        {/* A count earns its space only when it is not the
                            whole list and not zero. */}
                        {item.id !== "all" && count > 0 && (
                          <View style={[styles.filterCount, active && styles.filterCountOn]}>
                            <Text
                              style={[styles.filterCountText, active && styles.filterCountTextOn]}
                            >
                              {count}
                            </Text>
                          </View>
                        )}
                      </View>
                    </Touchable>
                  );
                }}
              />
            </View>
          ) : null
        }
        renderItem={({ item, index }) => <GroupRow group={item} index={index} />}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          query.length > 0 || filter !== "all" ? (
            <Empty
              emoji="🔍"
              title="Nothing here"
              body={query.length > 0
                ? `No chat matching "${query.trim()}".`
                : "No chats under that filter yet."}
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

      {all.length > 0 && (
        <Touchable accessibilityLabel="Create a group" onPress={() => router.push("/groups/new")} style={styles.fab} haptic="medium">
          <LinearGradient
            colors={[t.brand, t.brandDeep]}
            start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
            style={styles.fabInner}
          >
            <Ionicons name="add" size={26} color={t.onBrand} />
          </LinearGradient>
        </Touchable>
      )}
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  list: { padding: space.lg, paddingBottom: 96, flexGrow: 1 },
  headerBlock: { gap: space.md, marginBottom: space.sm },

  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { ...type.display, color: t.text },
  actions: { flexDirection: "row", gap: space.sm },
  action: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: t.surfaceAlt,
    alignItems: "center", justifyContent: "center",
  },
  actionDot: {
    position: "absolute", top: 8, right: 8,
    width: 7, height: 7, borderRadius: 4, backgroundColor: t.brand,
  },

  searchBox: {
    flexDirection: "row", alignItems: "center", gap: space.sm,
    backgroundColor: t.surfaceAlt, borderRadius: radius.pill,
    paddingHorizontal: space.md, paddingVertical: 11,
  },
  searchInput: { flex: 1, ...type.body, color: t.text, padding: 0 },

  filterRow: { gap: space.xs, paddingRight: space.lg },
  filter: {
    flexDirection: "row", alignItems: "center", gap: 6,
    paddingHorizontal: space.md, paddingVertical: 7,
    borderRadius: radius.pill, borderWidth: 1, borderColor: t.border,
  },
  filterOn: { borderColor: t.brand, backgroundColor: t.brandSoft },
  filterText: { ...type.smallMed, color: t.muted },
  filterTextOn: { color: t.brand },
  filterCount: {
    minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5,
    backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center",
  },
  filterCountOn: { backgroundColor: t.brand },
  // On the inactive pill the badge is surfaceAlt, so white text vanishes into
  // it on the light palette. The text follows the badge, not the brand.
  filterCountText: { ...type.micro, color: t.muted, letterSpacing: 0, fontSize: 10 },
  filterCountTextOn: { color: t.onBrand },

  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.md },
  rowBody: { flex: 1, gap: 4 },
  separator: { height: 1, backgroundColor: t.border, marginLeft: 68 },

  ring: {
    width: 56, height: 56, borderRadius: 28,
    alignItems: "center", justifyContent: "center",
  },
  ringInner: {
    width: 50, height: 50, borderRadius: 25, backgroundColor: t.bg,
    alignItems: "center", justifyContent: "center",
  },
  kindDot: {
    position: "absolute", right: -1, bottom: -1,
    width: 19, height: 19, borderRadius: 10, backgroundColor: t.brand,
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: t.bg,
  },

  rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  groupName: { ...type.heading, color: t.text, flex: 1 },
  when: { ...type.micro, color: t.dim, letterSpacing: 0 },
  whenUnread: { color: t.brand },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: space.sm },
  preview: { ...type.small, color: t.muted, flex: 1 },
  previewUnread: { color: t.text, fontWeight: "600" },
  badge: {
    minWidth: 21, height: 21, borderRadius: 11, paddingHorizontal: 6,
    backgroundColor: t.brand, alignItems: "center", justifyContent: "center",
  },
  badgeText: { ...type.micro, color: t.onBrand, letterSpacing: 0 },

  live: { flexDirection: "row", alignItems: "center", gap: 6 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  liveTitle: { ...type.micro, color: t.muted, letterSpacing: 0, flexShrink: 1 },
  liveStatus: { ...type.micro, color: t.dim, letterSpacing: 0 },

  chips: { flexDirection: "row", gap: 6 },
  chip: {
    backgroundColor: t.surfaceAlt, borderRadius: 6,
    paddingHorizontal: 7, paddingVertical: 3,
  },
  chipText: { ...type.micro, color: t.muted, letterSpacing: 0, fontSize: 10 },

  fab: { position: "absolute", right: space.lg, bottom: space.lg },
  fabInner: {
    width: 56, height: 56, borderRadius: 28,
    alignItems: "center", justifyContent: "center",
    shadowColor: t.brand, shadowOpacity: 0.35, shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 }, elevation: 6,
  },
}));
