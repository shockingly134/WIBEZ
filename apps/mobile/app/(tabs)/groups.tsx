import { useMemo, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { GroupSummary } from "@wibez/core";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { REQUEST_STATUS_COPY, relative } from "@/lib/format";
import { activityLabel } from "@/lib/plan-activities";
import {
  Avatar, Button, Empty, ErrorNotice, FadeIn, ListSkeleton, Screen, Touchable,
} from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { Lottie } from "@/components/lottie";
import { inviteAnimation } from "@/animations";
import { useAdaptiveLayout } from "@/lib/adaptive-layout";
import { PlanChevron, PlanPeek } from "@/components/plan-peek";
import { WaitingInChat } from "@/components/needs-you";
import { useNeedsYou } from "@/lib/use-needs-you";
import { waitingInGroup, waitingLabel } from "@/lib/needs-you";
import { UpcomingPlans } from "@/components/upcoming-plans";
import { CreateSheet, focusBack, type Anchor } from "@/components/create-sheet";

/** What a member sees. Nothing here exposes the queue's internals. */
function statusTone(status: string): "brand" | "good" | "warn" | "bad" | "neutral" {
  if (status === "held" || status === "declined" || status === "cancelled") return "bad";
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
      {/* Unread rings in the accent; read ones stay a quiet hairline. */}
      <View style={[styles.ring, { borderColor: unread ? t.brand : t.border }]}>
        <Avatar name={group.name} url={group.avatar_url} size={52} />
      </View>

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
  const activity = group.live_request?.activity_type;
  const chips = [activity ? activityLabel(activity) : null, group.neighbourhood]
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
function GroupRow({ group, index, needs }: { group: GroupSummary; index: number; needs: ReturnType<typeof useNeedsYou> }) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const waiting = waitingInGroup(needs.state, group.id);
  // The latest plan line would repeat a plan that is already waiting for your answer below.
  const live = group.live_request && !needs.state.rows[group.live_request.id] ? group.live_request : null;
  const last = group.last_message;
  const unread = group.unread_count > 0;
  const [expandedPlan, setExpandedPlan] = useState<string | null>(null);
  // Waiting plans stay folded under one line until opened, so the list stays a list of chats.
  const [waitingOpen, setWaitingOpen] = useState(false);
  const waitingCount = waiting.shown.length + waiting.more;
  const expanded = !!live && expandedPlan === live.id;

  const preview = last
    ? `${last.mine ? "You: " : last.kind === "host" ? "" : `${last.author_name.split(" ")[0]}: `}${last.body}`
    : `${group.member_count} ${group.member_count === 1 ? "member" : "members"}`;

  const toneColour = (tone: ReturnType<typeof statusTone>) =>
    tone === "good" ? t.green : tone === "warn" ? t.amber : tone === "bad" ? t.red : tone === "brand" ? t.blue : t.dim;

  return (
    <FadeIn delay={Math.min(index, 6) * 40}>
      <Touchable surfaceFeedback accessibilityLabel={`Open chat: ${group.name}`} onPress={() => router.push(`/groups/${group.id}/chat`)}>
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

            {!live && <MetaChips group={group} />}
          </View>
        </View>
      </Touchable>
      {live && <Touchable
        surfaceFeedback expanded={expanded}
        accessibilityLabel={`${expanded ? "Close" : "Preview"} latest plan for ${group.name}`}
        onPress={() => setExpandedPlan(expanded ? null : live.id)}
        style={{ marginLeft: 76, marginTop: -8, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 6, paddingRight: 8 }}
      >
        <View style={[styles.liveDot, { backgroundColor: toneColour(statusTone(live.status)) }]} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={styles.liveTitle} numberOfLines={1}>{live.title}</Text>
          <Text style={[styles.liveStatus, { color: toneColour(statusTone(live.status)) }]}>{REQUEST_STATUS_COPY[live.status] ?? live.status}</Text>
        </View>
        <PlanChevron expanded={expanded} />
      </Touchable>}
      {live && expanded && <PlanPeek key={live.id} planId={live.id} />}
      {waitingCount > 0 && <Touchable
        surfaceFeedback expanded={waitingOpen}
        accessibilityLabel={`${waitingOpen ? "Hide" : "Show"} ${waitingLabel(waitingCount)} in ${group.name}`}
        onPress={() => setWaitingOpen(!waitingOpen)}
        style={styles.waitingLine}
      >
        <View style={[styles.liveDot, { backgroundColor: t.brand }]} />
        <Text style={styles.waitingText} numberOfLines={1}>{waitingLabel(waitingCount)}</Text>
        <PlanChevron expanded={waitingOpen} />
      </Touchable>}
      {waitingCount > 0 && waitingOpen && <WaitingInChat groupId={group.id} needs={needs} />}
    </FadeIn>
  );
}

export default function GroupsScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { data, error, loading, reload } = useApi(() => api.listGroups(true));
  const { split, gutter } = useAdaptiveLayout();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  // Bumped by pull-to-refresh so the waiting plans under each chat read again with the list.
  const [refreshKey, setRefreshKey] = useState(0);
  const needs = useNeedsYou(refreshKey);
  const [createOpen, setCreateOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const fab = useRef<View>(null);

  const openCreate = () => {
    fab.current?.measureInWindow((x, y, width, height) => {
      setAnchor({ x, y, width, height });
      setCreateOpen(true);
    });
  };
  const closeCreate = () => {
    setCreateOpen(false);
    setTimeout(() => focusBack(fab.current), 60);
  };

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


  if (loading && !data) return <Screen><ListSkeleton rows={5} /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  return (
    <Screen>
      <View style={{ flex: 1, flexDirection: "row" }}>
      <FlatList
        style={{ flex: 1 }}
        data={groups}
        keyExtractor={(g) => g.id}
        contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => { reload(); setRefreshKey((k) => k + 1); }} tintColor={t.dim} />
        }
        ListHeaderComponent={
          (
            <View style={styles.headerBlock}>
              <View style={styles.header}>
                <View style={styles.titleRow}>
                  <Text style={styles.title}>Chats</Text>
                </View>

              </View>
              <Text style={styles.subtitle}>{counts.all} {counts.all === 1 ? "group" : "groups"} · {counts.plans} with plans</Text>

              <UpcomingPlans refreshKey={refreshKey} />

              <View style={styles.searchBox}>
                <Ionicons name="search" size={16} color={t.dim} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  accessibilityLabel="Search chats"
                  placeholder="Search chats"
                  placeholderTextColor={t.dim}
                  style={styles.searchInput}
                  returnKeyType="search"
                />
                {query.length > 0 && (
                  <Pressable accessibilityRole="button" accessibilityLabel="Clear chat search" onPress={() => setQuery("")} hitSlop={12}>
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
                    <Touchable selected={active} onPress={() => setFilter(item.id)} haptic="light">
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
          )
        }
        renderItem={({ item, index }) => <GroupRow group={item} index={index} needs={needs} />}
        // Rows read the waiting plans, so they re-render when an answer is sent.
        extraData={needs.state}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={
          query.length > 0 || filter !== "all" ? (
            <Empty
              art={<Ionicons name="search-outline" size={32} color={t.violet} />}
              title="Nothing here"
              body={query.length > 0
                ? `No chat matching "${query.trim()}".`
                : "No chats under that filter yet."}
            />
          ) : (
            <Empty
              art={<Lottie source={inviteAnimation} size={150} loop />}
              title="No groups yet"
              body="Start one and send the link to your friends. Got an invite link? Open it to join."
              action={<Button label="New group" onPress={() => router.push("/groups/new")} />}
            />
          )
        }
      />
      {split && <ScrollView style={styles.aside} contentContainerStyle={{ padding: 28, gap: 18 }}>
        <Ionicons name="calendar-outline" size={32} color={t.violet} />
        <Text style={styles.asideTitle}>In the works</Text>
        <Text style={styles.asideBody}>Plans from your groups</Text>
        {all.filter(g => !g.archived_at && g.live_request).slice(0, 5).map(g => <Touchable surfaceFeedback key={g.id} onPress={() => router.push(`/requests/${g.live_request!.id}`)} style={styles.asidePlan}>
          <Text style={styles.groupName}>{g.live_request!.title}</Text>
          <Text style={styles.asideBody}>{g.name}</Text>
          <Text style={{ ...type.smallMed, color: statusTone(g.live_request!.status) === "good" ? t.green : statusTone(g.live_request!.status) === "warn" ? t.amber : statusTone(g.live_request!.status) === "bad" ? t.red : t.muted }}>{REQUEST_STATUS_COPY[g.live_request!.status] ?? g.live_request!.status}</Text>
        </Touchable>)}
        {!counts.plans && <Text style={styles.asideBody}>Group plans appear here when you start one.</Text>}
        <Button label="Explore events" variant="secondary" onPress={() => router.push("/feed")} />
      </ScrollView>}
      </View>

      {all.length > 0 && (
        <View ref={fab} collapsable={false} style={[styles.fab, split && { right: 324 + space.lg }]}>
          <Touchable accessibilityLabel="Create" accessibilityHint="Plan something or start a new group" onPress={openCreate} haptic="medium">
            <View style={styles.fabInner}>
              <Ionicons name="add" size={26} color={t.onBrand} />
            </View>
          </Touchable>
        </View>
      )}
      <CreateSheet
        visible={createOpen}
        anchor={anchor}
        groups={all}
        onClose={closeCreate}
        onNewGroup={() => { setCreateOpen(false); router.push("/groups/new"); }}
        onPlan={(groupId) => { setCreateOpen(false); router.push(`/groups/${groupId}/plan`); }}
      />
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  list: { padding: space.lg, paddingBottom: 96, flexGrow: 1 },
  headerBlock: { gap: 16, marginBottom: 18, paddingTop: 12 },
  subtitle: { ...type.small, color: t.muted, marginTop: -8 },
  aside: { width: 324, flexGrow: 0, backgroundColor: t.surface, borderLeftWidth: 1, borderColor: t.border },
  asideBody: { ...type.small, color: t.muted, lineHeight: 21 },
  asideTitle: { ...type.title, color: t.text, fontSize: 28 },
  asidePlan: { gap: 8, paddingVertical: 18, borderBottomWidth: 1, borderColor: t.border },

  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  title: { ...type.display, color: t.text },

  searchBox: {
    flexDirection: "row", alignItems: "center", gap: space.sm,
    backgroundColor: t.surfaceAlt, borderRadius: 12, minHeight: 48,
    paddingHorizontal: space.md, paddingVertical: 12,
  },
  searchInput: { flex: 1, ...type.body, color: t.text, padding: 0 },

  filterRow: { gap: space.xs, paddingRight: space.lg },
  filter: {
    flexDirection: "row", alignItems: "center", gap: 6,
    paddingHorizontal: 16, paddingVertical: 12, minHeight: 44,
    borderRadius: 10, borderWidth: 1, borderColor: t.border,
  },
  filterOn: { borderColor: t.violet, backgroundColor: t.violet },
  filterText: { ...type.smallMed, color: t.muted },
  filterTextOn: { color: t.onViolet },
  filterCount: {
    minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5,
    backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center",
  },
  filterCountOn: { backgroundColor: t.surface },
  // On the inactive pill the badge is surfaceAlt, so white text vanishes into
  // it on the light palette. The text follows the badge, not the brand.
  filterCountText: { ...type.micro, color: t.muted, letterSpacing: 0 },
  filterCountTextOn: { color: t.violet },

  row: { flexDirection: "row", alignItems: "center", gap: 16, paddingVertical: 18 },
  rowBody: { flex: 1, gap: 4 },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: t.border, marginLeft: 76 },

  ring: {
    width: 60, height: 60, borderRadius: 30, borderWidth: 2,
    alignItems: "center", justifyContent: "center",
  },
  kindDot: {
    position: "absolute", right: -1, bottom: -1,
    width: 19, height: 19, borderRadius: 10, backgroundColor: t.brand,
    alignItems: "center", justifyContent: "center",
    borderWidth: 2, borderColor: t.bg,
  },

  rowTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  groupName: { ...type.heading, fontSize: 18, color: t.text, flexShrink: 1 },
  when: { ...type.micro, color: t.dim, letterSpacing: 0, maxWidth: "35%" },
  whenUnread: { color: t.brandText },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: space.sm },
  preview: { ...type.small, color: t.muted, flex: 1 },
  previewUnread: { color: t.text, fontWeight: "600" },
  badge: {
    minWidth: 21, height: 21, borderRadius: 11, paddingHorizontal: 6,
    backgroundColor: t.brandDeep, alignItems: "center", justifyContent: "center",
  },
  badgeText: { ...type.micro, color: t.onBrand, letterSpacing: 0 },

  live: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 4 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  // Lines up with the chat's name; 44pt tall so the fold is easy to tap.
  waitingLine: { marginLeft: 76, marginTop: -8, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingRight: 8 },
  waitingText: { ...type.smallMed, color: t.brandText, flex: 1 },
  liveTitle: { ...type.micro, color: t.muted, letterSpacing: 0, flexShrink: 1 },
  liveStatus: { ...type.micro, color: t.muted, letterSpacing: 0, flexShrink: 1 },

  chips: { flexDirection: "row", gap: 6 },
  chip: {
    backgroundColor: t.surfaceAlt, borderRadius: 6,
    paddingHorizontal: 7, paddingVertical: 3,
  },
  chipText: { ...type.micro, color: t.muted, letterSpacing: 0 },

  fab: { position: "absolute", right: space.lg, bottom: space.lg },
  fabInner: {
    width: 56, height: 56, borderRadius: 16, backgroundColor: t.brand,
    alignItems: "center", justifyContent: "center",
    shadowColor: t.shadow, shadowOpacity: 0.12, shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 }, elevation: 4,
  },
}));
