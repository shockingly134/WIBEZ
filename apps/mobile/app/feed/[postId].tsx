import { useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { notify } from "@/lib/dialog";
import { api } from "@/lib/session";
import { eventAttendance } from "@/lib/events";
import { useApi } from "@/lib/use-api";
import { relative, sgDate, sgTime } from "@/lib/format";
import {
  Avatar,
  Button,
  Card,
  ErrorNotice,
  Loading,
  Screen,
  SectionLabel,
  Touchable,
} from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

export default function PostScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const { data, error, loading, reload } = useApi(
    () => api.getPost(postId!),
    [postId],
  );
  const me = useApi(() => api.myProfile());
  const [eventBusy, setEventBusy] = useState(false);
  const [eventError, setEventError] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading && !data)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  if (error)
    return (
      <Screen>
        <ErrorNotice message={error} onRetry={reload} />
      </Screen>
    );

  const p = data!;
  const isEvent = p.kind === "open_event";
  const attendees = p.interests.filter(
    (i) => i.status === "joined" && i.user_id !== p.author_id,
  );
  const attendance = eventAttendance(p, p.interests, me.data?.id);
  const {
    host: isHost,
    joined: joinedByMe,
    past,
    spots: spotsLeft,
  } = attendance;
  const joined = attendance.going - 1;
  const location = p.venue_name ?? p.neighbourhood;

  async function send() {
    if (comment.trim().length === 0) return;
    setBusy(true);
    try {
      await api.comment(postId!, comment.trim());
      setComment("");
      await reload();
    } catch (e) {
      notify(
        "Couldn't post that",
        e instanceof Error ? e.message : "Try again",
      );
    } finally {
      setBusy(false);
    }
  }

  async function join() {
    if (eventBusy || !attendance.canAct) return;
    setEventBusy(true);
    setEventError(null);
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
        () => undefined,
      );
      if (isHost) {
        const result = await api.convertEvent(postId!);
        router.push(`/groups/${result.group.id}/chat`);
      } else if (joinedByMe) await api.clearInterest(postId!);
      else await api.setInterest(postId!, "joined");
      await reload();
    } catch (e) {
      setEventError(
        e instanceof Error
          ? e.message
          : "Couldn't update attendance. Try again.",
      );
    } finally {
      setEventBusy(false);
    }
  }

  async function toggleLike() {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
        () => undefined,
      );
      if (p.liked_by_me) await api.unlikePost(postId!);
      else await api.likePost(postId!);
      await reload();
    } catch {
      /* the refresh below will show the truth either way */
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={92}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={() => {
                void reload();
                void me.reload();
              }}
              tintColor={t.dim}
            />
          }
        >
          {isEvent && (
            <View style={styles.eventHeading}>
              <View style={styles.activityBadge}>
                <Ionicons name="sparkles-outline" size={30} color={t.violet} />
              </View>
              <View style={{ flex: 1, gap: 5 }}>
                <Text style={styles.eventKicker}>
                  {p.activity_type ?? "Open event"}
                </Text>
                <Text style={styles.eventTitle}>
                  {p.caption?.split("\n")[0] ?? "Get together"}
                </Text>
              </View>
            </View>
          )}
          {!isEvent && (
            <View style={styles.head}>
              <Avatar name={p.author_name} url={p.author_avatar} size={42} />
              <View style={{ flex: 1 }}>
                <Text style={styles.author}>{p.author_name}</Text>
                <Text style={styles.meta}>
                  {isEvent && p.event_at
                    ? sgDate(p.event_at)
                    : relative(p.created_at)}
                  {p.group_name ? ` · ${p.group_name}` : ""}
                </Text>
              </View>
            </View>
          )}

          {p.media.map((m, i) => (
            <Image key={i} source={{ uri: m.url }} style={styles.image} />
          ))}

          {!isEvent && p.caption ? (
            <Text style={styles.caption}>{p.caption}</Text>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              onPress={toggleLike}
              hitSlop={8}
              style={styles.actionButton}
            >
              <Ionicons
                name={p.liked_by_me ? "heart" : "heart-outline"}
                size={22}
                color={p.liked_by_me ? t.brand : t.muted}
              />
              <Text
                style={[styles.actionText, p.liked_by_me && { color: t.brandText }]}
              >
                {p.like_count}
              </Text>
            </Pressable>
            <View style={styles.actionButton}>
              <Ionicons name="chatbubble-outline" size={20} color={t.muted} />
              <Text style={styles.actionText}>{p.comments.length}</Text>
            </View>
          </View>

          {isEvent && (
            <View style={{ gap: 16 }}>
              <View style={styles.dateRow}>
                <View style={styles.calendarTile}>
                  <Text style={styles.calendarMonth}>
                    {p.event_at
                      ? new Date(p.event_at).toLocaleDateString("en-SG", {
                          month: "short",
                          timeZone: "Asia/Singapore",
                        })
                      : "DATE"}
                  </Text>
                  <Text style={styles.calendarDay}>
                    {p.event_at
                      ? new Date(p.event_at).toLocaleDateString("en-SG", {
                          day: "numeric",
                          timeZone: "Asia/Singapore",
                        })
                      : "?"}
                  </Text>
                </View>
                <View style={{ flex: 1, gap: 5 }}>
                  <Text style={styles.author}>
                    {p.event_at ? sgDate(p.event_at) : "Date to be decided"}
                  </Text>
                  <Text style={styles.blurb}>
                    {p.event_at
                      ? `${sgTime(p.event_at, { day: undefined, month: undefined })} · Singapore time`
                      : "Check back with the host"}
                  </Text>
                </View>
              </View>
              <LinearGradient
                colors={[t.violetSoft, t.surface]}
                style={styles.locationCard}
              >
                <View style={styles.locationPin}>
                  <Ionicons name="location" size={28} color={t.violet} />
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.author}>
                    {location ?? "Location to be confirmed"}
                  </Text>
                  <Text style={styles.blurb}>Singapore</Text>
                </View>
                {location && (
                  <Touchable
                    accessibilityLabel="Find event location on map"
                    style={styles.mapButton}
                    onPress={() =>
                      void Linking.openURL(
                        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location}, Singapore`)}`,
                      ).catch(() =>
                        setEventError("Couldn't open maps. Try again."),
                      )
                    }
                  >
                    <Ionicons
                      name="navigate-outline"
                      size={22}
                      color={t.text}
                    />
                  </Touchable>
                )}
              </LinearGradient>
              <Card style={{ gap: 16 }}>
                <View style={styles.infoRow}>
                  <Text style={styles.blurb}>Hosted by</Text>
                  <View style={styles.host}>
                    <Avatar
                      name={p.author_name}
                      url={p.author_avatar}
                      size={30}
                    />
                    <Text style={styles.author}>{p.author_name}</Text>
                  </View>
                </View>
                <View style={styles.infoRow}>
                  <View style={{ gap: 3 }}>
                    <Text style={styles.author}>{joined + 1} going</Text>
                    <Text style={styles.blurb}>
                      {p.capacity === null
                        ? "No capacity set"
                        : `${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left`}{" "}
                      · Includes host
                    </Text>
                  </View>
                  <View style={styles.attendees}>
                    {[
                      { user_id: p.author_id, display_name: p.author_name },
                      ...attendees,
                    ]
                      .slice(0, 4)
                      .map((person) => (
                        <View key={person.user_id} style={{ marginLeft: -8 }}>
                          <Avatar name={person.display_name} size={32} />
                        </View>
                      ))}
                  </View>
                </View>
              </Card>
              <Text style={styles.eventSection}>About the event</Text>
              <Text style={styles.caption}>
                {p.caption ?? "Ask the host for more details."}
              </Text>
              <Text style={styles.blurb}>
                {past
                  ? "This event is in the past. Attendance is closed."
                  : p.group_id
                    ? "The host has created this event's group."
                    : "Join to let the host know you're coming. The host creates the group chat when ready."}
              </Text>
            </View>
          )}

          <View style={{ gap: space.md }}>
            <SectionLabel>
              {p.comments.length}{" "}
              {p.comments.length === 1 ? "comment" : "comments"}
            </SectionLabel>
            {p.comments.map((cm) => (
              <View key={cm.id} style={styles.comment}>
                <Avatar name={cm.display_name} size={30} />
                <View style={styles.commentBubble}>
                  <Text style={styles.commentName}>{cm.display_name}</Text>
                  <Text style={styles.commentBody}>{cm.body}</Text>
                </View>
              </View>
            ))}
            {p.comments.length === 0 && (
              <Text style={styles.quiet}>Nothing said yet.</Text>
            )}
          </View>
        </ScrollView>

        {isEvent && (
          <View style={styles.eventCta}>
            {eventError && (
              <Text
                accessibilityRole="alert"
                style={{ ...type.small, color: t.red }}
              >
                {eventError}
              </Text>
            )}
            {me.error && (
              <Text
                accessibilityRole="alert"
                style={{ ...type.small, color: t.red }}
              >
                Could not check your account. Pull to refresh or reopen this
                event.
              </Text>
            )}
            <Button
              label={
                eventBusy
                  ? "Updating…"
                  : past
                    ? "Event ended"
                    : p.group_id
                      ? "Event group created"
                      : isHost
                        ? "Create event group"
                        : joinedByMe
                          ? "Leave event"
                          : spotsLeft === 0
                            ? "Event full"
                            : "Join the event"
              }
              disabled={eventBusy || !attendance.canAct}
              variant={joinedByMe ? "secondary" : "primary"}
              onPress={join}
            />
          </View>
        )}
        <View style={styles.composer}>
          <TextInput
            value={comment}
            onChangeText={setComment}
            accessibilityLabel="Write a comment"
            placeholder="Say something"
            placeholderTextColor={t.dim}
            style={styles.input}
            maxLength={2000}
            multiline
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send comment"
            onPress={send}
            disabled={busy || comment.trim().length === 0}
            style={[
              styles.send,
              comment.trim().length === 0 && { opacity: 0.35 },
            ]}
            hitSlop={6}
          >
            <Ionicons name="arrow-up" size={19} color={t.onBrand} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: {
    padding: space.lg,
    gap: space.lg,
    paddingBottom: space.xxl,
    width: "100%",
    maxWidth: 760,
    alignSelf: "center",
  },
  eventHeading: { flexDirection: "row", alignItems: "center", gap: 14 },
  activityBadge: {
    height: 70,
    width: 70,
    borderRadius: 24,
    backgroundColor: t.violetSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  eventKicker: {
    ...type.micro,
    color: t.violet,
    textTransform: "uppercase",
    letterSpacing: 1.5,
  },
  eventTitle: {
    ...type.title,
    fontSize: 27,
    lineHeight: 32,
    color: t.text,
    letterSpacing: -0.7,
  },
  dateRow: { flexDirection: "row", gap: 14, alignItems: "center" },
  calendarTile: {
    height: 72,
    width: 62,
    borderRadius: 18,
    backgroundColor: t.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  calendarMonth: { ...type.micro, color: t.muted, textTransform: "uppercase" },
  calendarDay: { ...type.title, fontSize: 28, color: t.text },
  locationCard: {
    borderRadius: 24,
    padding: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  locationPin: {
    height: 52,
    width: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  mapButton: {
    height: 44,
    width: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: t.surface,
  },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    alignItems: "center",
    flexWrap: "wrap",
  },
  host: { flexDirection: "row", gap: 8, alignItems: "center", flexShrink: 1 },
  attendees: { flexDirection: "row", paddingLeft: 8 },
  eventSection: { ...type.title, fontSize: 19, color: t.text, marginTop: 4 },
  eventCta: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: t.border,
  },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  author: { ...type.bodyMed, color: t.text },
  meta: { ...type.micro, color: t.dim, marginTop: 2 },
  image: {
    width: "100%",
    aspectRatio: 4 / 3,
    borderRadius: radius.lg,
    backgroundColor: t.surfaceAlt,
  },
  caption: { ...type.body, color: t.text, lineHeight: 22 },
  actions: { flexDirection: "row", gap: space.xl },
  actionButton: { flexDirection: "row", alignItems: "center", gap: 7 },
  actionText: { ...type.small, color: t.muted },

  spotsRow: { flexDirection: "row", alignItems: "baseline", gap: 7 },
  spots: { ...type.display, color: t.text },
  spotsLabel: { ...type.small, color: t.muted },
  blurb: { ...type.small, color: t.muted, lineHeight: 20 },

  comment: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  commentBubble: {
    flex: 1,
    backgroundColor: t.surface,
    borderRadius: radius.md,
    paddingHorizontal: 13,
    paddingVertical: 10,
    gap: 2,
  },
  commentName: { ...type.micro, color: t.muted },
  commentBody: { ...type.small, color: t.text, lineHeight: 20 },
  quiet: { ...type.small, color: t.dim },

  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 120,
    backgroundColor: t.surfaceAlt,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 9,
    ...type.body,
    color: t.text,
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: t.brand,
    alignItems: "center",
    justifyContent: "center",
  },
}));
