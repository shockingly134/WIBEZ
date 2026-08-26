import { useState } from "react";
import {
  Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { Button, Card, Screen } from "@/components/ui";
import { radius, space, t } from "@/components/theme";
import { sgDate } from "@/lib/format";

/**
 * The manual request composer. The AI host automates this in Sprint 3 — the
 * shape of what it produces is exactly what this form collects, so the two
 * cannot drift.
 */
const ACTIVITIES = [
  "badminton", "bowling", "karaoke", "dining",
  "bouldering", "futsal", "board games", "kayaking",
];

/** Candidate windows, generated rather than typed — a date picker is Sprint 1 polish. */
function nextWeekends(count = 4): { start: Date; end: Date }[] {
  const out: { start: Date; end: Date }[] = [];
  const d = new Date();
  d.setHours(19, 0, 0, 0);
  while (out.length < count) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 6 || d.getDay() === 0) {
      const start = new Date(d);
      const end = new Date(d);
      end.setHours(21, 0, 0, 0);
      out.push({ start, end });
    }
  }
  return out;
}

export default function PlanScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const windows = nextWeekends();

  const [activity, setActivity] = useState(ACTIVITIES[0]!);
  const [title, setTitle] = useState("");
  const [headcount, setHeadcount] = useState("4");
  const [budget, setBudget] = useState("15");
  const [needsBooking, setNeedsBooking] = useState(true);
  const [picked, setPicked] = useState<number[]>([0]);
  const [busy, setBusy] = useState(false);

  const toggleWindow = (i: number) =>
    setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));

  async function submit() {
    const heads = Number(headcount);
    if (!Number.isInteger(heads) || heads < 1) {
      Alert.alert("How many people?", "Enter a whole number.");
      return;
    }
    if (picked.length === 0) {
      Alert.alert("When?", "Pick at least one window.");
      return;
    }

    setBusy(true);
    try {
      const request = await api.createRequest(id!, {
        activity_type: activity,
        title: title.trim() || `${activity} with the group`,
        preferred_windows: picked.map((i, n) => ({
          start: windows[i]!.start.toISOString(),
          end: windows[i]!.end.toISOString(),
          preference: n,
        })),
        headcount_requested: heads,
        // Integer cents, always — CLAUDE.md rule 2.
        budget_per_head_cents: needsBooking
          ? Math.round(Number(budget || "0") * 100)
          : undefined,
        needs_booking: needsBooking,
      });
      await api.vote(request.id, "in", [0]);
      router.replace(`/requests/${request.id}`);
    } catch (e) {
      Alert.alert("Could not save it", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Plan something</Text>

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
            <Text style={styles.label}>Call it something (optional)</Text>
            <TextInput
              value={title} onChangeText={setTitle}
              placeholder={`${activity} with the group`} placeholderTextColor={t.dim}
              style={styles.input} maxLength={140}
            />
          </View>

          <View>
            <Text style={styles.label}>When could you go</Text>
            <View style={{ gap: space.sm }}>
              {windows.map((w, i) => (
                <Pressable key={i} onPress={() => toggleWindow(i)}
                           style={[styles.window, picked.includes(i) && styles.windowOn]}>
                  <Text style={[styles.windowText, picked.includes(i) && styles.windowTextOn]}>
                    {sgDate(w.start)}, 7pm
                  </Text>
                  {picked.includes(i) && (
                    <Text style={styles.windowRank}>#{picked.indexOf(i) + 1}</Text>
                  )}
                </Pressable>
              ))}
            </View>
            <Text style={styles.hint}>Tap in the order you would prefer them.</Text>
          </View>

          <View style={styles.inline}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>How many of you</Text>
              <TextInput
                value={headcount} onChangeText={setHeadcount} keyboardType="number-pad"
                style={styles.input} maxLength={2}
              />
            </View>
            {needsBooking && (
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Most you would pay each</Text>
                <TextInput
                  value={budget} onChangeText={setBudget} keyboardType="decimal-pad"
                  style={styles.input} maxLength={6}
                />
              </View>
            )}
          </View>

          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.switchLabel}>We need this booked</Text>
              <Text style={styles.hint}>
                Turn this off for a picnic, a run, someone&apos;s place — anything you can
                just turn up to. Those stay free and we stay out of the way.
              </Text>
            </View>
            <Switch
              value={needsBooking} onValueChange={setNeedsBooking}
              trackColor={{ true: t.brand, false: "#26262B" }} thumbColor="#fff"
            />
          </View>
        </Card>

        <View style={{ gap: space.sm, marginTop: space.lg }}>
          <Button label={busy ? "Saving…" : "Save and ask the group"}
                  onPress={submit} disabled={busy} />
          <Button label="Cancel" variant="ghost" onPress={() => router.back()} />
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg },
  heading: { color: t.text, fontSize: 24, fontWeight: "700", marginBottom: space.lg },
  label: { color: t.muted, fontSize: 13, marginBottom: 8 },
  hint: { color: t.dim, fontSize: 12, marginTop: 6, lineHeight: 17 },
  input: {
    backgroundColor: "#0B0B0D", borderWidth: 1, borderColor: t.border,
    borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 12,
    color: t.text, fontSize: 15,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999,
    borderWidth: 1, borderColor: t.border,
  },
  chipOn: { backgroundColor: t.brand, borderColor: t.brand },
  chipText: { color: t.muted, fontSize: 13 },
  chipTextOn: { color: t.text, fontWeight: "600" },
  window: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: space.md, paddingVertical: 12,
    borderRadius: radius.md, borderWidth: 1, borderColor: t.border,
  },
  windowOn: { borderColor: t.brand },
  windowText: { color: t.muted, fontSize: 14 },
  windowTextOn: { color: t.text },
  windowRank: { color: t.brand, fontSize: 12, fontWeight: "700" },
  inline: { flexDirection: "row", gap: space.md },
  switchRow: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  switchLabel: { color: t.text, fontSize: 15 },
});
