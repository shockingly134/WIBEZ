import { useState } from "react";
import {
  Alert, Pressable, ScrollView, Switch, Text, TextInput, View,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { api } from "@/lib/session";
import { Button, Card, Screen } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { sgDate } from "@/lib/format";
import { parseBudgetCents } from "@/lib/plan-budget";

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
  const { t } = useTheme();
  const styles = useStylesSheet();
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
    const budgetCents = parseBudgetCents(budget);
    if (needsBooking && budgetCents === null) {
      Alert.alert("Check the budget", "Enter an amount like 15 or 12.50.");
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
        budget_per_head_cents: needsBooking ? budgetCents ?? undefined : undefined,
        needs_booking: needsBooking,
      });
      await api.vote(request.id, "in", [0], request.version);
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
              trackColor={{ true: t.brand, false: t.surfaceAlt }} thumbColor={t.surface}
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

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg },
  heading: { ...type.display, color: t.text, marginBottom: space.lg },
  label: { ...type.micro, color: t.dim, marginBottom: 8, textTransform: "uppercase" },
  hint: { ...type.micro, color: t.dim, marginTop: 7, letterSpacing: 0, lineHeight: 17 },
  input: {
    backgroundColor: t.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: space.md, paddingVertical: 13,
    ...type.body, color: t.text,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999,
    backgroundColor: t.surfaceAlt,
  },
  chipOn: { backgroundColor: t.brand },
  chipText: { ...type.smallMed, color: t.muted },
  chipTextOn: { color: t.onBrand },
  window: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: space.md, paddingVertical: 13,
    borderRadius: radius.md, backgroundColor: t.surfaceAlt,
  },
  windowOn: { backgroundColor: t.brandSoft },
  windowText: { ...type.small, color: t.muted },
  windowTextOn: { color: t.text, fontWeight: "600" },
  windowRank: { ...type.micro, color: t.brandText },
  inline: { flexDirection: "row", gap: space.md },
  switchRow: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  switchLabel: { ...type.bodyMed, color: t.text },
}));
