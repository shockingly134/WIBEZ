import { useMemo, useState, type ComponentProps } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  Image,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import {
  eventDay,
  eventMatch,
  exploreEvents,
  type ExploreFilter,
} from "@/lib/explore";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { sgDate } from "@/lib/format";
import {
  Avatar,
  Button,
  Card,
  ErrorNotice,
  FadeIn,
  Screen,
  Touchable,
} from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";
import { useAdaptiveLayout } from "@/lib/adaptive-layout";

const categories = ["All", "Sports", "Food", "Outdoors", "Creative"];
const types: Record<string, string[]> = {
  Sports: [
    "badminton",
    "bowling",
    "futsal",
    "bouldering",
    "football",
    "tennis",
    "basketball",
  ],
  Food: ["dining", "food", "coffee"],
  Outdoors: ["hiking", "cycling", "running", "kayaking"],
  Creative: [
    "photography",
    "music",
    "karaoke",
    "art",
    "films",
    "board games",
    "gaming",
  ],
};
export default function ExploreScreen() {
  const { t } = useTheme();
  const s = useStyles();
  const { columns, gutter } = useAdaptiveLayout();
  const me = useApi(() => api.myProfile());
  const groups = useApi(() => api.listGroups());
  const events = useApi(async () => {
    const collected: Awaited<ReturnType<typeof api.feed>> = [];
    let before: string | undefined;
    let beforeId: string | undefined;
    // Read every page so joined history is not lost behind a latest-post limit.
    while (true) {
      const page = await api.feed({
        scope: "explore",
        limit: 100,
        before,
        before_id: beforeId,
      });
      const seen = new Set(collected.map((event) => event.id));
      collected.push(...page.filter((event) => !seen.has(event.id)));
      if (page.length < 100) break;
      const next = page[page.length - 1]?.created_at;
      const nextId = page[page.length - 1]?.id;
      if (!next || (next === before && nextId === beforeId)) break;
      before = next;
      beforeId = nextId;
    }
    return collected;
  });
  const community = useApi(() => api.feed({ kind: "open_event", limit: 30 }));
  const [query, setQuery] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const [category, setCategory] = useState("All");
  const [filter, setFilter] = useState<ExploreFilter>("all");
  const [showFilters, setShowFilters] = useState(false);
  const [week, setWeek] = useState(0);
  const today = eventDay(new Date());
  const days = useMemo(
    () =>
      Array.from(
        { length: 7 },
        (_, i) =>
          new Date(
            new Date(`${today}T12:00:00+08:00`).getTime() +
              (i + week * 7) * 86400000,
          ),
      ),
    [today, week],
  );
  const visible = exploreEvents(events.data ?? [], {
    filter,
    day,
    activities: category === "All" ? undefined : types[category],
    profile: me.data,
    query,
  });
  const pastCommunity =
    filter === "all" && visible.length === 0
      ? exploreEvents(
          (community.data ?? []).filter(
            (event) =>
              eventMatch(event).completed &&
              !event.viewer_joined &&
              !event.viewer_host,
          ),
          {
            filter: "all",
            day,
            activities: category === "All" ? undefined : types[category],
            query,
            includeCommunityPast: true,
          },
        )
      : [];
  const cards = visible.length ? visible : pastCommunity;
  const reload = () => {
    void events.reload();
    void community.reload();
    void groups.reload();
    void me.reload();
  };
  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[s.content, { paddingHorizontal: gutter }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={events.loading}
            onRefresh={reload}
            tintColor={t.violet}
          />
        }
      >
        <View style={s.header}>
          <View style={s.locationIcon}>
            <Ionicons name="navigate" size={20} color={t.violet} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.greeting}>Explore</Text>
            <Text style={s.body}>Singapore</Text>
          </View>
          <Touchable
            accessibilityLabel="Create an open event"
            onPress={() => router.push("/feed/new?kind=open_event")}
            style={[s.iconButton, { backgroundColor: t.brand }]}
          >
            <Ionicons name="add" size={25} color={t.onBrand} />
          </Touchable>
          <Touchable
            accessibilityLabel="Open your profile"
            onPress={() => router.push("/profile")}
          >
            <Avatar
              name={me.data?.display_name ?? "You"}
              url={me.data?.avatar_url}
              size={44}
            />
          </Touchable>
        </View>
        <View style={s.search}>
          <Ionicons name="search-outline" size={21} color={t.muted} />
          <TextInput
            accessibilityLabel="Search events"
            value={query}
            onChangeText={setQuery}
            placeholder="Search events"
            placeholderTextColor={t.dim}
            style={s.searchInput}
            autoCorrect={false}
            returnKeyType="search"
          />
          <Touchable
            accessibilityLabel="Filter events"
            selected={showFilters}
            onPress={() => setShowFilters(!showFilters)}
            style={s.clear}
          >
            <Ionicons name="options-outline" size={22} color={t.violet} />
          </Touchable>
          {query.length > 0 && (
            <Touchable
              accessibilityLabel="Clear search"
              onPress={() => setQuery("")}
              style={s.clear}
            >
              <Ionicons name="close" size={20} color={t.muted} />
            </Touchable>
          )}
        </View>
        {showFilters && (
          <View style={{ gap: 12 }}>
            <Text style={s.rowTitle}>Show events</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {(
                [
                  ["all", "All events"],
                  ["joined", "Joined / hosting"],
                  ["upcoming", "Upcoming"],
                  ["completed", "Completed"],
                  ["suggested", "For you"],
                  ["nearby", "My area"],
                ] as const
              ).map(([value, label]) => (
                <Touchable
                  key={value}
                  selected={filter === value}
                  onPress={() => {
                    setFilter(value);
                    setShowFilters(false);
                  }}
                  style={[s.category, filter === value && s.categoryActive]}
                >
                  <Text
                    style={[
                      s.categoryText,
                      filter === value && { color: t.violet },
                    ]}
                  >
                    {label}
                  </Text>
                </Touchable>
              ))}
            </View>
            <Text style={s.body}>
              Suggestions match your saved interests and neighbourhood.{" "}
              {me.data?.neighbourhood
                ? `Your area: ${me.data.neighbourhood}.`
                : "Set your neighbourhood in profile settings to filter by area."}
            </Text>
            <Touchable
              onPress={() => router.push("/profile/settings")}
              style={s.clear}
            >
              <Text style={s.link}>Edit your interests & area</Text>
            </Touchable>
          </View>
        )}
        <View style={s.sectionHead}>
          <Text style={s.meta}>
            {days[0].toLocaleDateString("en-SG", {
              month: "long",
              year: "numeric",
              timeZone: "Asia/Singapore",
            })}{" "}
            · SG time
          </Text>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Touchable
              accessibilityLabel="Previous week"
              onPress={() => {
                setWeek((value) => value - 1);
                setDay(null);
              }}
              style={s.clear}
            >
              <Ionicons name="chevron-back" size={19} color={t.text} />
            </Touchable>
            <Touchable
              accessibilityLabel="Show this week"
              onPress={() => {
                setWeek(0);
                setDay(null);
              }}
              style={s.clear}
            >
              <Text style={s.link}>Today</Text>
            </Touchable>
            <Touchable
              accessibilityLabel="Next week"
              onPress={() => {
                setWeek((value) => value + 1);
                setDay(null);
              }}
              style={s.clear}
            >
              <Ionicons name="chevron-forward" size={19} color={t.text} />
            </Touchable>
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          <Touchable
            selected={!day}
            accessibilityLabel="Show all dates"
            onPress={() => setDay(null)}
            style={[s.day, !day && s.dayActive]}
          >
            <Text style={[s.dayName, !day && s.onActive]}>Any</Text>
            <Ionicons
              name="calendar-outline"
              size={23}
              color={!day ? t.onViolet : t.text}
            />
          </Touchable>
          {days.map((date) => {
            const key = eventDay(date);
            const active = key === day;
            return (
              <Touchable
                key={key}
                selected={active}
                accessibilityLabel={`Show events on ${sgDate(date.toISOString())}`}
                onPress={() => setDay(key)}
                style={[s.day, active && s.dayActive]}
              >
                <Text style={[s.dayName, active && s.onActive]}>
                  {date.toLocaleDateString("en-SG", {
                    weekday: "short",
                    timeZone: "Asia/Singapore",
                  })}
                </Text>
                <Text style={[s.dayNumber, active && s.onActive]}>
                  {date.toLocaleDateString("en-SG", {
                    day: "numeric",
                    timeZone: "Asia/Singapore",
                  })}
                </Text>
              </Touchable>
            );
          })}
        </ScrollView>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {categories.map((c) => (
            <Touchable
              key={c}
              selected={c === category}
              accessibilityRole="tab"
              onPress={() => setCategory(c)}
              style={[s.category, c === category && s.categoryActive]}
            >
              <Text
                style={[s.categoryText, c === category && { color: t.violet }]}
              >
                {c}
              </Text>
            </Touchable>
          ))}
        </ScrollView>
        {(filter !== "all" || day || category !== "All" || query.trim()) && (
          <View style={s.sectionHead}>
            <Text style={s.meta}>
              {visible.length} {visible.length === 1 ? "event" : "events"} ·{" "}
              {filter === "all"
                ? "All events"
                : filter === "joined"
                  ? "Joined / hosting"
                  : filter === "suggested"
                    ? "For you"
                    : filter === "nearby"
                      ? "My area"
                      : filter === "completed"
                        ? "Completed"
                        : "Upcoming"}
            </Text>
            <Touchable
              accessibilityLabel="Reset event filters"
              onPress={() => {
                setFilter("all");
                setCategory("All");
                setDay(null);
                setQuery("");
              }}
              style={s.clear}
            >
              <Text style={s.link}>Reset filters</Text>
            </Touchable>
          </View>
        )}
        {pastCommunity.length > 0 && (
          <View style={{ gap: 4 }}>
            <Text style={s.rowTitle}>Past community events</Text>
            <Text style={s.meta}>
              A look at what people have been up to. Joining is closed.
            </Text>
          </View>
        )}
        {events.error ? (
          <ErrorNotice message={events.error} onRetry={events.reload} />
        ) : (events.loading && !events.data) ||
          (community.loading && !community.data && !visible.length) ? (
          <ActivityIndicator color={t.violet} />
        ) : cards.length === 0 ? (
          <Card style={{ gap: 12 }}>
            <Ionicons
              name="calendar-clear-outline"
              size={32}
              color={t.violet}
            />
            <Text style={s.rowTitle}>No events match just yet.</Text>
            <Text style={s.body}>
              Your joined events appear here, including completed ones. Try
              another filter or date, or post an upcoming event.
            </Text>
            <Button
              label="Post an open event"
              variant="secondary"
              onPress={() => router.push("/feed/new?kind=open_event")}
            />
          </Card>
        ) : (
          <View style={s.eventGrid}>{cards.map((event, index) => (
            <FadeIn key={event.id} delay={Math.min(index, 4) * 40} style={{ width: columns === 2 ? "48.8%" : "100%" }}>
              <EventCard event={event} past={eventMatch(event).completed} />
            </FadeIn>
          ))}</View>
        )}
        {community.error && !visible.length && (
          <ErrorNotice message={community.error} onRetry={community.reload} />
        )}
        <View style={s.sectionHead}>
          <Text style={s.sectionTitle}>Your crews</Text>
          <Touchable onPress={() => router.push("/groups")} style={s.clear}>
            <Text style={s.link}>See all</Text>
          </Touchable>
        </View>
        {groups.error ? (
          <ErrorNotice message={groups.error} onRetry={groups.reload} />
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 12 }}
          >
            {(groups.data ?? []).map((group) => (
              <Touchable
                key={group.id}
                onPress={() => router.push(`/groups/${group.id}/chat`)}
                style={s.crew}
              >
                <Avatar name={group.name} url={group.avatar_url} size={46} />
                <Text numberOfLines={1} style={s.rowTitle}>
                  {group.name}
                </Text>
                <Text style={s.meta}>
                  {group.member_count}{" "}
                  {group.member_count === 1 ? "member" : "members"}
                </Text>
              </Touchable>
            ))}
            <Touchable
              onPress={() => router.push("/groups/new")}
              style={s.crew}
            >
              <View style={s.createIcon}>
                <Ionicons name="add" size={26} color={t.violet} />
              </View>
              <Text style={s.rowTitle}>Your next crew</Text>
              <Text style={s.meta}>Create a group</Text>
            </Touchable>
          </ScrollView>
        )}
        <Touchable
          onPress={() => router.push("/matching/pool")}
          style={s.result}
        >
          <Ionicons name="people-outline" size={25} color={t.violet} />
          <View style={{ flex: 1 }}>
            <Text style={s.rowTitle}>Meet new people</Text>
            <Text style={s.meta}>Check matchmaking availability</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={t.muted} />
        </Touchable>
      </ScrollView>
    </Screen>
  );
}
const activityIcons: Record<string, ComponentProps<typeof Ionicons>["name"]> = {
  bowling: "bowling-ball-outline",
  cycling: "bicycle-outline",
  basketball: "basketball-outline",
  futsal: "football-outline",
  football: "football-outline",
  dining: "restaurant-outline",
  food: "restaurant-outline",
  coffee: "cafe-outline",
  hiking: "trail-sign-outline",
  running: "walk-outline",
  badminton: "fitness-outline",
  tennis: "tennisball-outline",
  music: "musical-notes-outline",
  karaoke: "mic-outline",
  photography: "camera-outline",
  art: "color-palette-outline",
};
type Event = Awaited<ReturnType<typeof api.feed>>[number];
function EventCard({ event, past }: { event: Event; past: boolean }) {
  const s = useStyles();
  const { t } = useTheme();
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const photo = event.media[0]?.url;
  const joined = event.viewer_joined || event.viewer_host;
  return (
    <Touchable
      surfaceFeedback
      accessibilityLabel={`View ${past ? "past " : ""}event: ${event.caption ?? event.activity_type ?? "Open event"}`}
      onPress={() => router.push(`/feed/${event.id}`)}
    >
      <View style={s.event}>
        <View style={s.eventArt}>
          {photo && photo !== failedPhoto ? (
            <Image
              source={{ uri: photo }}
              resizeMode="cover"
              onError={() => setFailedPhoto(photo)}
              style={s.eventPhoto}
            />
          ) : (
            <LinearGradient
              colors={["#51318A", "#251637"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={s.eventPhoto}
            >
              <View style={s.artCircle}>
                <Ionicons
                  name={
                    activityIcons[(event.activity_type ?? "").toLowerCase()] ??
                    "people-outline"
                  }
                  size={76}
                  color="rgba(241,231,255,0.6)"
                />
              </View>
            </LinearGradient>
          )}
          <LinearGradient
            colors={[
              "rgba(0,0,0,0.02)",
              "rgba(0,0,0,0.35)",
              "rgba(0,0,0,0.85)",
            ]}
            style={s.eventOverlay}
          />
          <View style={s.artTop}>
            <View style={s.datePill}>
              <Text style={s.datePillText}>
                {past ? "Past · " : joined ? "Joined · " : "Upcoming · "}
                {event.event_at ? sgDate(event.event_at) : "Date to be decided"}
              </Text>
            </View>
            <Avatar
              name={event.author_name}
              url={event.author_avatar}
              size={34}
            />
          </View>
          <View style={s.artBottom}>
            <Text style={s.artCategory}>
              {event.activity_type ?? "GET TOGETHER"}
            </Text>
            <Text numberOfLines={3} style={s.eventTitle}>
              {event.caption ?? event.activity_type ?? "Meet your next crew"}
            </Text>
            <Text style={s.artMeta}>
              {event.interest_count + 1}
              {event.capacity ? ` / ${event.capacity}` : ""} going · Hosted by{" "}
              {event.author_name.split(" ")[0]}
            </Text>
          </View>
        </View>
        <View style={s.eventFooter}>
          <Ionicons name="location-outline" size={20} color={t.violet} />
          <Text numberOfLines={2} style={[s.body, { flex: 1 }]}>
            {event.venue_name ??
              event.neighbourhood ??
              "Location to be confirmed"}
          </Text>
          <View style={s.eventButton}>
            <Text style={s.eventButtonText}>View event</Text>
            <Ionicons name="arrow-forward" size={16} color={t.text} />
          </View>
        </View>
      </View>
    </Touchable>
  );
}
const useStyles = makeStyles((t) => ({
  content: {
    padding: 20,
    paddingBottom: 28,
    gap: 16,
    width: "100%",
    maxWidth: 1180,
    alignSelf: "center",
  },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  greeting: { ...type.display, color: t.text },
  eventGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 24 },
  locationIcon: {
    height: 44,
    width: 44,
    borderRadius: 22,
    backgroundColor: t.violetSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  periodRow: { flexDirection: "row", gap: 8 },
  period: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 22,
    justifyContent: "center",
    backgroundColor: t.surface,
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: t.violetSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  search: {
    backgroundColor: t.surfaceAlt,
    borderRadius: 18,
    minHeight: 56,
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    paddingHorizontal: 16,
  },
  searchInput: { ...type.body, color: t.text, flex: 1, minWidth: 0 },
  clear: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    flexWrap: "wrap",
  },
  sectionTitle: {
    ...type.title,
    fontSize: 22,
    letterSpacing: -0.6,
    color: t.text,
  },
  day: {
    minWidth: 54,
    minHeight: 76,
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderRadius: 18,
    alignItems: "center",
    gap: 6,
    backgroundColor: t.surface,
  },
  dayActive: { backgroundColor: t.violet },
  dayName: { ...type.small, color: t.muted },
  dayNumber: { ...type.title, fontSize: 21, color: t.text },
  onActive: { color: t.onViolet },
  category: {
    minHeight: 46,
    borderRadius: 24,
    paddingHorizontal: 18,
    justifyContent: "center",
    backgroundColor: t.surface,
  },
  categoryActive: { backgroundColor: t.violetSoft },
  categoryText: { ...type.smallMed, color: t.muted },
  event: {
    backgroundColor: t.surface,
    borderRadius: 16,
    padding: 0,
    overflow: "hidden",
  },
  eventArt: {
    minHeight: 264,
    justifyContent: "space-between",
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: t.violetSoft,
  },
  eventPhoto: { position: "absolute", width: "100%", height: "100%" },
  eventOverlay: { position: "absolute", width: "100%", height: "100%" },
  artCircle: {
    position: "absolute",
    right: 12,
    top: 20,
    width: 132,
    height: 132,
    borderRadius: 66,
    alignItems: "center",
    justifyContent: "center",
    transform: [{ rotate: "-18deg" }],
  },
  artTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    gap: 8,
  },
  datePill: {
    backgroundColor: "rgba(0,0,0,0.58)",
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexShrink: 1,
  },
  datePillText: { ...type.micro, color: "#fff", letterSpacing: 0 },
  artBottom: { paddingHorizontal: 20, paddingBottom: 22, paddingTop: 32, gap: 9 },
  artCategory: {
    ...type.micro,
    color: "#F1D9FF",
    textTransform: "uppercase",
    letterSpacing: 1.8,
  },
  eventTitle: {
    ...type.title,
    fontSize: 23,
    lineHeight: 29,
    letterSpacing: -0.6,
    color: "#fff",
  },
  artMeta: { ...type.small, color: "#F5F0FA" },
  eventFooter: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: "center",
  },
  detail: { flexDirection: "row", gap: 7, alignItems: "center", flexShrink: 1 },
  body: { ...type.small, color: t.muted, lineHeight: 21, flexShrink: 1 },
  meta: { ...type.micro, color: t.muted, letterSpacing: 0, lineHeight: 18 },
  eventButton: {
    minHeight: 44,
    borderRadius: 22,
    backgroundColor: t.violetSoft,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
  },
  eventButtonText: { ...type.smallMed, color: t.violet },
  rowTitle: { ...type.bodyMed, color: t.text },
  crew: {
    width: 160,
    backgroundColor: t.surface,
    borderRadius: 24,
    padding: 18,
    gap: 10,
  },
  createIcon: {
    height: 46,
    width: 46,
    backgroundColor: t.violetSoft,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  link: { ...type.smallMed, color: t.violet },
  result: {
    backgroundColor: t.surface,
    padding: 16,
    borderRadius: 20,
    flexDirection: "row",
    gap: 12,
    alignItems: "center",
    minHeight: 76,
  },
}));
