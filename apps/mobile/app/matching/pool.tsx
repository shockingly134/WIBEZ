import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { Button, Card, ErrorNotice, Loading, Screen, SectionLabel } from "@/components/ui";
import { Lottie } from "@/components/lottie";
import { queuedAnimation } from "@/animations";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";

const ACTIVITIES = [
  "badminton", "bowling", "karaoke", "dining", "bouldering",
  "futsal", "board games", "cycling", "kayaking", "escape room",
];

const SLOTS = [
  { id: "weeknight", label: "Weeknights" },
  { id: "sat-day", label: "Saturday daytime" },
  { id: "sat-evening", label: "Saturday evening" },
  { id: "sun-day", label: "Sunday daytime" },
  { id: "sun-evening", label: "Sunday evening" },
];

/** What each closed gate means, in the words the person needs to hear. */
const BLOCKED_COPY: Record<string, { title: string; body: string; action?: string }> = {
  under_age: {
    title: "18 and over only",
    body: "Matchmaking puts you in a room with people you've never met. That one isn't negotiable.",
  },
  phone_not_verified: {
    title: "Verify your phone first",
    body: "The invite path doesn't need this, because those people already know you. Meeting strangers does.",
  },
  quiz_incomplete: {
    title: "Finish the quiz",
    body: "Six questions. It's how we work out who to put you with.",
    action: "Take the quiz",
  },
  report_open: {
    title: "On hold",
    body: "There's an open report involving you. We'll come back to you once it's been looked at — within a day.",
  },
};

export default function PoolScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const pool = useApi(() => api.matching.pool());
  const [activities, setActivities] = useState<string[]>([]);
  const [slots, setSlots] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (pool.loading && !pool.data) return <Screen><Loading /></Screen>;
  if (pool.error) {
    // The flag being off is the expected case today, not an error to shout about.
    const closed = pool.error.toLowerCase().includes("isn't open");
    if (closed) {
      return (
        <Screen>
          <View style={styles.closed}>
            <Text style={styles.heading}>Not open yet</Text>
            <Text style={styles.sub}>
              Matchmaking needs verification, reporting and blocking all working properly
              before strangers meet strangers. We&apos;d rather build those than apologise
              later.
            </Text>
            <Button label="Start a group instead" onPress={() => router.push("/groups/new")} />
          </View>
        </Screen>
      );
    }
    return <Screen><ErrorNotice message={pool.error} onRetry={pool.reload} /></Screen>;
  }

  const d = pool.data!;
  const blocked = d.blocked_by ? BLOCKED_COPY[d.blocked_by] : null;

  async function join() {
    setBusy(true);
    try {
      await api.matching.join({ activity_types: activities, availability: slots });
      await pool.reload();
    } catch (e) {
      Alert.alert("Couldn't join", e instanceof Error ? e.message : "Try again");
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    await api.matching.leave().catch(() => undefined);
    await pool.reload();
  }

  if (blocked) {
    return (
      <Screen>
        <View style={styles.closed}>
          <Text style={styles.heading}>{blocked.title}</Text>
          <Text style={styles.sub}>{blocked.body}</Text>
          {blocked.action && (
            <Button label={blocked.action} onPress={() => router.push("/matching/quiz")} />
          )}
        </View>
      </Screen>
    );
  }

  if (d.entry) {
    return (
      <Screen>
        <ScrollView contentContainerStyle={styles.waiting}>
          <Lottie source={queuedAnimation} size={96} loop />
          <Text style={styles.heading}>You&apos;re in the queue</Text>
          <Text style={styles.sub}>
            We form groups in batches rather than the moment you join, so the pool is
            deep enough for the matching to mean anything. You&apos;ll land in a group
            with its own chat.
          </Text>

          <Card style={{ gap: space.sm, alignSelf: "stretch" }}>
            <View style={styles.stat}>
              <Text style={styles.statLabel}>Waiting with you</Text>
              <Text style={styles.statValue}>{d.pool_size}</Text>
            </View>
            <View style={styles.stat}>
              <Text style={styles.statLabel}>Smallest group we&apos;ll form</Text>
              <Text style={styles.statValue}>{d.min_group_size}</Text>
            </View>
          </Card>

          <Text style={styles.fine}>
            First meets are group-only, at least {d.min_group_size} people, somewhere
            public that we book.
          </Text>

          <Button label="Leave the queue" variant="ghost" onPress={leave} />
        </ScrollView>
      </Screen>
    );
  }

  const toggle = (list: string[], set: (v: string[]) => void, v: string) =>
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.heading}>Meet new people</Text>
        <Text style={styles.sub}>
          Tell us what you&apos;d go to and when you&apos;re free. We put you in a group of
          people who said something similar.
        </Text>

        <Card style={{ gap: space.md }}>
          <SectionLabel>What you&apos;d go to</SectionLabel>
          <View style={styles.chips}>
            {ACTIVITIES.map((a) => (
              <Pressable key={a} onPress={() => toggle(activities, setActivities, a)}
                         style={[styles.chip, activities.includes(a) && styles.chipOn]}>
                <Text style={[styles.chipText, activities.includes(a) && styles.chipTextOn]}>
                  {a}
                </Text>
              </Pressable>
            ))}
          </View>
        </Card>

        <Card style={{ gap: space.md }}>
          <SectionLabel>When you&apos;re free</SectionLabel>
          <View style={styles.chips}>
            {SLOTS.map((s) => (
              <Pressable key={s.id} onPress={() => toggle(slots, setSlots, s.id)}
                         style={[styles.chip, slots.includes(s.id) && styles.chipOn]}>
                <Text style={[styles.chipText, slots.includes(s.id) && styles.chipTextOn]}>
                  {s.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </Card>

        <View style={styles.safety}>
          <Ionicons name="shield-checkmark-outline" size={17} color={t.muted} />
          <Text style={styles.safetyText}>
            First meets are group-only, at least {d.min_group_size} people, somewhere public
            that we book. Block or report anyone, any time.
          </Text>
        </View>

        <Button
          label={busy ? "Joining…" : "Join the queue"}
          onPress={join}
          disabled={busy || activities.length === 0 || slots.length === 0}
        />
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  closed: { flex: 1, justifyContent: "center", padding: space.xl, gap: space.md },
  waiting: { padding: space.lg, gap: space.md, alignItems: "center", paddingTop: space.xxl },
  heading: { ...type.display, color: t.text, textAlign: "center" },
  sub: { ...type.small, color: t.muted, lineHeight: 20, textAlign: "center" },
  stat: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  statLabel: { ...type.small, color: t.muted },
  statValue: { ...type.title, color: t.text },
  fine: { ...type.micro, color: t.dim, letterSpacing: 0, textAlign: "center",
          lineHeight: 16, paddingHorizontal: space.lg },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: radius.pill,
          backgroundColor: t.surfaceAlt },
  chipOn: { backgroundColor: t.brand },
  chipText: { ...type.smallMed, color: t.muted },
  chipTextOn: { color: t.onBrand },
  safety: { flexDirection: "row", gap: space.sm, alignItems: "flex-start",
            paddingHorizontal: space.xs },
  safetyText: { ...type.micro, color: t.muted, letterSpacing: 0, lineHeight: 16, flex: 1 },
}));
