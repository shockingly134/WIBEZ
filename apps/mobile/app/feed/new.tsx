import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { PhotoPicker, type PickedPhoto } from "@/components/photo-picker";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, Card, Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

const ACTIVITIES = [
  "badminton",
  "bowling",
  "karaoke",
  "dining",
  "bouldering",
  "futsal",
];
const defaultEventDay = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + 7 * 86_400_000));

/** Compose a community photo post or open event. */
export default function NewPostScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const groups = useApi(() => api.listGroups());
  const params = useLocalSearchParams<{ kind?: string }>();
  const [kind, setKind] = useState<"recap" | "open_event">(
    params.kind === "open_event" ? "open_event" : "recap",
  );
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [error, setError] = useState("");
  const [caption, setCaption] = useState("");
  const [activity, setActivity] = useState(ACTIVITIES[0]!);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [capacity, setCapacity] = useState("8");
  const [eventDay, setEventDay] = useState(defaultEventDay);
  const [eventTime, setEventTime] = useState("19:00");
  const [mediaUrl, setMediaUrl] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    let eventAt: string | undefined;
    if (kind === "open_event") {
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(eventDay) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(eventTime)
      ) {
        setError("Choose a future date and time in Singapore (YYYY-MM-DD, HH:mm).");
        return;
      }
      const raw = `${eventDay}T${eventTime}:00+08:00`;
      const parsed = new Date(raw);
      if (Number.isNaN(parsed.getTime())) {
        setError("Choose a valid event date and time.");
        return;
      }
      const day = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Singapore",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(parsed);
      if (
        day !== eventDay ||
        parsed.getTime() <= Date.now()
      ) {
        setError("Choose a future date and time in Singapore (YYYY-MM-DD, HH:mm).");
        return;
      }
      eventAt = parsed.toISOString();
      if (!Number.isInteger(Number(capacity)) || Number(capacity) < 1) {
        setError("Enter how many people can join, including you.");
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const uploaded = photo
        ? await api.uploadPhoto(photo.mime, photo.base64)
        : null;
      const post = await api.createPost({
        kind,
        caption: caption.trim() || undefined,
        activity_type: activity,
        group_id: groupId ?? undefined,
        event_at: eventAt,
        capacity: kind === "open_event" ? Number(capacity) : undefined,
        media: uploaded
          ? [{ url: uploaded.url }]
          : mediaUrl.trim()
            ? [{ url: mediaUrl.trim() }]
            : [],
      });
      router.replace(`/feed/${post.id}`);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not post that. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Post something</Text>

        <View style={styles.tabs}>
          {(["recap", "open_event"] as const).map((k) => (
            <Pressable
              key={k}
              onPress={() => setKind(k)}
              style={[styles.tab, kind === k && styles.tabOn]}
            >
              <Text style={[styles.tabText, kind === k && styles.tabTextOn]}>
                {k === "recap" ? "Recap" : "Open event"}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.hint}>
          {kind === "recap"
            ? "Share a photo or memory with the Wibez community."
            : "Invite people to an activity. You choose when to create its group chat."}
        </Text>

        <PhotoPicker
          photo={photo}
          onChange={(value) => {
            setPhoto(value);
            if (value) setMediaUrl("");
          }}
        />
        <Card style={{ gap: space.lg, marginTop: 16 }}>
          <View>
            <Text style={styles.label}>What</Text>
            <View style={styles.chips}>
              {ACTIVITIES.map((a) => (
                <Pressable
                  key={a}
                  onPress={() => setActivity(a)}
                  style={[styles.chip, activity === a && styles.chipOn]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      activity === a && styles.chipTextOn,
                    ]}
                  >
                    {a}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View>
            <Text style={styles.label}>Say something</Text>
            <TextInput
              value={caption}
              onChangeText={setCaption}
              multiline
              placeholder={
                kind === "recap"
                  ? "Good turnout, same time next week."
                  : "Two spots left, come along if you are free."
              }
              placeholderTextColor={t.dim}
              style={[styles.input, styles.multiline]}
              maxLength={2000}
            />
          </View>

          <View>
            <Text style={styles.label}>Or use a photo link (optional)</Text>
            <TextInput
              accessibilityLabel="Photo link"
              value={mediaUrl}
              onChangeText={(value) => {
                setMediaUrl(value);
                if (value) setPhoto(null);
              }}
              placeholder="https://…"
              placeholderTextColor={t.dim}
              autoCapitalize="none"
              style={styles.input}
            />
          </View>

          {kind === "recap" && (groups.data ?? []).length > 0 && (
            <View>
              <Text style={styles.label}>Which group</Text>
              <View style={styles.chips}>
                {(groups.data ?? []).map((g) => (
                  <Pressable
                    key={g.id}
                    onPress={() => setGroupId(groupId === g.id ? null : g.id)}
                    style={[styles.chip, groupId === g.id && styles.chipOn]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        groupId === g.id && styles.chipTextOn,
                      ]}
                    >
                      {g.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.hint}>Tagged group posts appear in the community feed.</Text>
            </View>
          )}

          {kind === "open_event" && (
            <View style={{ gap: space.md }}>
              <View>
                <Text style={styles.label}>How many can come</Text>
                <TextInput
                  accessibilityLabel="Event capacity including you"
                  value={capacity}
                  onChangeText={setCapacity}
                  keyboardType="number-pad"
                  style={styles.input}
                  maxLength={2}
                />
              </View>
              <View style={styles.inline}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Date (SGT)</Text>
                  <TextInput
                    accessibilityLabel="Event date in Singapore, year month day"
                    value={eventDay}
                    onChangeText={setEventDay}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={t.dim}
                    keyboardType="numbers-and-punctuation"
                    maxLength={10}
                    style={styles.input}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Time (SGT)</Text>
                  <TextInput
                    accessibilityLabel="Event time in Singapore, 24 hour clock"
                    value={eventTime}
                    onChangeText={setEventTime}
                    placeholder="HH:mm"
                    placeholderTextColor={t.dim}
                    keyboardType="numbers-and-punctuation"
                    maxLength={5}
                    style={styles.input}
                  />
                </View>
              </View>
            </View>
          )}
        </Card>

        <View style={{ gap: space.sm, marginTop: space.lg }}>
          {!!error && (
            <Text
              accessibilityRole="alert"
              style={{ ...type.small, color: t.red }}
            >
              {error}
            </Text>
          )}
          <Button
            label={busy ? "Posting…" : "Post"}
            onPress={submit}
            disabled={busy}
          />
          <Button
            label="Cancel"
            variant="ghost"
            onPress={() => router.back()}
          />
        </View>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg },
  heading: { ...type.display, color: t.text, marginBottom: space.lg },
  tabs: { flexDirection: "row", gap: space.sm },
  tab: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: t.surfaceAlt,
    alignItems: "center",
  },
  tabOn: { backgroundColor: t.brand },
  tabText: { ...type.smallMed, color: t.muted },
  tabTextOn: { color: t.onBrand },
  hint: {
    ...type.micro,
    color: t.dim,
    letterSpacing: 0,
    marginTop: space.sm,
    marginBottom: space.lg,
    lineHeight: 17,
  },
  label: {
    ...type.micro,
    color: t.dim,
    marginBottom: 8,
    textTransform: "uppercase",
  },
  input: {
    backgroundColor: t.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: 13,
    ...type.body,
    color: t.text,
  },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: t.surfaceAlt,
  },
  chipOn: { backgroundColor: t.brand },
  chipText: { ...type.smallMed, color: t.muted },
  chipTextOn: { color: t.onBrand },
  inline: { flexDirection: "row", gap: space.md },
}));
