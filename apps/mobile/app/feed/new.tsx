import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, Card, Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { sgDate } from "@/lib/format";

const ACTIVITIES = ["badminton", "bowling", "karaoke", "dining", "bouldering", "futsal"];

/** Media upload lands with the storage bucket; the composer takes a URL for now. */
export default function NewPostScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const groups = useApi(() => api.listGroups());
  const [kind, setKind] = useState<"recap" | "open_event">("recap");
  const [caption, setCaption] = useState("");
  const [activity, setActivity] = useState(ACTIVITIES[0]!);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [capacity, setCapacity] = useState("8");
  const [mediaUrl, setMediaUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const eventDate = new Date(Date.now() + 7 * 86_400_000);
  eventDate.setHours(19, 0, 0, 0);

  async function submit() {
    setBusy(true);
    try {
      const post = await api.createPost({
        kind,
        caption: caption.trim() || undefined,
        activity_type: activity,
        group_id: groupId ?? undefined,
        event_at: kind === "open_event" ? eventDate.toISOString() : undefined,
        capacity: kind === "open_event" ? Number(capacity) : undefined,
        media: mediaUrl.trim() ? [{ url: mediaUrl.trim() }] : [],
      });
      router.replace(`/feed/${post.id}`);
    } catch (e) {
      Alert.alert("Could not post that", e instanceof Error ? e.message : "Try again");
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
            <Pressable key={k} onPress={() => setKind(k)}
                       style={[styles.tab, kind === k && styles.tabOn]}>
              <Text style={[styles.tabText, kind === k && styles.tabTextOn]}>
                {k === "recap" ? "Recap" : "Open event"}
              </Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.hint}>
          {kind === "recap"
            ? "Something your group already did. This is what brings other people in."
            : "Something you want strangers to join. It becomes a group once it fills."}
        </Text>

        <Card style={{ gap: space.lg }}>
          <View>
            <Text style={styles.label}>What</Text>
            <View style={styles.chips}>
              {ACTIVITIES.map((a) => (
                <Pressable key={a} onPress={() => setActivity(a)}
                           style={[styles.chip, activity === a && styles.chipOn]}>
                  <Text style={[styles.chipText, activity === a && styles.chipTextOn]}>{a}</Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View>
            <Text style={styles.label}>Say something</Text>
            <TextInput
              value={caption} onChangeText={setCaption} multiline
              placeholder={kind === "recap"
                ? "Good turnout, same time next week."
                : "Two spots left, come along if you are free."}
              placeholderTextColor={t.dim}
              style={[styles.input, styles.multiline]} maxLength={2000}
            />
          </View>

          <View>
            <Text style={styles.label}>Photo URL (optional)</Text>
            <TextInput
              value={mediaUrl} onChangeText={setMediaUrl}
              placeholder="https://…" placeholderTextColor={t.dim}
              autoCapitalize="none" style={styles.input}
            />
          </View>

          {kind === "recap" && (groups.data ?? []).length > 0 && (
            <View>
              <Text style={styles.label}>Which group</Text>
              <View style={styles.chips}>
                {(groups.data ?? []).map((g) => (
                  <Pressable key={g.id} onPress={() => setGroupId(groupId === g.id ? null : g.id)}
                             style={[styles.chip, groupId === g.id && styles.chipOn]}>
                    <Text style={[styles.chipText, groupId === g.id && styles.chipTextOn]}>
                      {g.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {kind === "open_event" && (
            <View style={styles.inline}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>How many can come</Text>
                <TextInput
                  value={capacity} onChangeText={setCapacity} keyboardType="number-pad"
                  style={styles.input} maxLength={2}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>When</Text>
                <View style={[styles.input, styles.readonly]}>
                  <Text style={styles.readonlyText}>{sgDate(eventDate)}</Text>
                </View>
              </View>
            </View>
          )}
        </Card>

        <View style={{ gap: space.sm, marginTop: space.lg }}>
          <Button label={busy ? "Posting…" : "Post"} onPress={submit} disabled={busy} />
          <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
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
    flex: 1, paddingVertical: 11, borderRadius: radius.md,
    backgroundColor: t.surfaceAlt, alignItems: "center",
  },
  tabOn: { backgroundColor: t.brand },
  tabText: { ...type.smallMed, color: t.muted },
  tabTextOn: { color: t.onBrand },
  hint: { ...type.micro, color: t.dim, letterSpacing: 0, marginTop: space.sm, marginBottom: space.lg, lineHeight: 17 },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  input: {
    backgroundColor: t.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: space.md, paddingVertical: 13,
    ...type.body, color: t.text,
  },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  readonly: { justifyContent: "center" },
  readonlyText: { ...type.body, color: t.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999,
    backgroundColor: t.surfaceAlt,
  },
  chipOn: { backgroundColor: t.brand },
  chipText: { ...type.smallMed, color: t.muted },
  chipTextOn: { color: t.onBrand },
  inline: { flexDirection: "row", gap: space.md },
}));
