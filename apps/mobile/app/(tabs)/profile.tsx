import { useEffect, useRef, useState } from "react";
import {
  Animated, Easing, RefreshControl, ScrollView, StyleSheet, Text, View,
} from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { sgDate } from "@/lib/format";
import {
  Avatar, Card, ErrorNotice, FadeIn, Loading, Pill, Screen, SectionLabel, Touchable,
} from "@/components/ui";
import { avatarGradient, makeStyles, radius, space, type, useTheme } from "@/components/theme";

const BAND_COPY: Record<string, string> = {
  excellent: "You turn up. Groups you're in get served first.",
  good:      "Solid. Keep showing up and this climbs.",
  fair:      "A few misses. Turning up a couple of times pulls this back.",
  poor:      "Missed a lot. Requests from your groups wait longer.",
};

const BAND_TONE: Record<string, "good" | "neutral" | "warn" | "bad"> = {
  excellent: "good", good: "neutral", fair: "warn", poor: "bad",
};

const OUTCOME = {
  attended: { tone: "good" as const, icon: "checkmark-circle" as const, label: "went" },
  excused:  { tone: "warn" as const, icon: "remove-circle" as const, label: "excused" },
  no_show:  { tone: "bad" as const,  icon: "close-circle" as const, label: "missed" },
};

/**
 * Counts from zero to `value` once, when the number first arrives.
 *
 * Deliberately quick and front-loaded. The meter is the number people screenshot
 * and compare, and a slow count means a glance — or a screenshot — can catch a
 * number that is simply wrong. A strong out-ease puts it within a point or two
 * of the real value inside about 200ms, so the motion reads as the number
 * landing rather than as the number being computed.
 */
function useCountUp(value: number, duration = 550) {
  const [shown, setShown] = useState(0);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    anim.setValue(0);
    const sub = anim.addListener(({ value: v }) => setShown(Math.round(v * value)));
    Animated.timing(anim, {
      toValue: 1, duration, useNativeDriver: false, easing: Easing.out(Easing.exp),
    }).start();
    return () => anim.removeListener(sub);
  }, [value, duration, anim]);

  return { shown, progress: anim };
}

function Stat({ value, label }: { value: number | string; label: string }) {
  const styles = useStylesSheet();
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

/** The meter, animated on arrival: the digits count and the bar fills together. */
function Meter({ score }: { score: number }) {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { shown, progress } = useCountUp(score);
  return (
    <>
      <View style={styles.meterRow}>
        <Text style={styles.score}>{shown}</Text>
        <Text style={styles.scoreMax}>/ 100</Text>
      </View>
      <View style={styles.barTrack}>
        <Animated.View style={[styles.barFill, {
          width: progress.interpolate({
            inputRange: [0, 1], outputRange: ["0%", `${score}%`],
          }),
        }]}>
          <LinearGradient
            colors={[t.brand, t.brandDeep]}
            start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </View>
    </>
  );
}

export default function ProfileScreen() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  const { data, error, loading, reload } = useApi(() => api.myProfile());

  if (loading && !data) return <Screen><Loading /></Screen>;
  if (error) return <Screen><ErrorNotice message={error} onRetry={reload} /></Screen>;

  const p = data!;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={{ paddingBottom: space.xxl }}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={reload} tintColor={t.dim} />
        }
      >
        <LinearGradient
          colors={[`${avatarGradient(p.display_name)[0]}26`, t.bg]}
          style={styles.hero}
        >
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }} />
            <Touchable onPress={() => router.push("/profile/edit")} style={styles.settings}>
              <Ionicons name="create-outline" size={19} color={t.text} />
            </Touchable>
            <Touchable onPress={() => router.push("/profile/settings")} style={styles.settings}>
              <Ionicons name="options-outline" size={19} color={t.text} />
            </Touchable>
          </View>

          <Avatar name={p.display_name} url={p.avatar_url} size={84} />
          <Text style={styles.name}>{p.display_name}</Text>
          {p.neighbourhood ? <Text style={styles.sub}>{p.neighbourhood}</Text> : null}
          {p.bio ? <Text style={styles.bio}>{p.bio}</Text> : null}
        </LinearGradient>

        <View style={{ paddingHorizontal: space.lg, gap: space.lg }}>
          {/* The meter is the one number that means anything here, so it gets
              the room. The bar is the read; the digits are the detail. */}
          <Card style={{ gap: space.md }}>
            <View style={styles.meterHead}>
              <SectionLabel>Wibez meter</SectionLabel>
              <Pill label={p.wibez_band} tone={BAND_TONE[p.wibez_band] ?? "neutral"} />
            </View>

            <Meter score={p.wibez_score} />

            <Text style={styles.blurb}>{BAND_COPY[p.wibez_band] ?? ""}</Text>

            {p.current_streak > 0 && (
              <View style={styles.streak}>
                <Text style={styles.streakEmoji}>🔥</Text>
                <Text style={styles.streakText}>
                  {p.current_streak} in a row
                  {p.best_streak > p.current_streak && (
                    <Text style={styles.streakBest}>  ·  best {p.best_streak}</Text>
                  )}
                </Text>
              </View>
            )}

            <View style={styles.stats}>
              <Stat value={p.attended_count} label="turned up" />
              <View style={styles.statDivider} />
              <Stat value={p.no_show_count} label="missed" />
              <View style={styles.statDivider} />
              <Stat value={p.best_streak} label="best run" />
            </View>
          </Card>

          {p.interests.length > 0 && (
            <View style={{ gap: space.sm }}>
              <SectionLabel>Into</SectionLabel>
              <View style={styles.chips}>
                {p.interests.map((i) => <Pill key={i} label={i} />)}
              </View>
            </View>
          )}

          <View style={{ gap: space.sm }}>
            <SectionLabel>What you&apos;ve been to</SectionLabel>
            {p.history.length === 0 ? (
              <Text style={styles.quiet}>
                Nothing yet. Your meter starts at {p.wibez_score} and moves once you go
                to something.
              </Text>
            ) : (
              p.history.slice(0, 20).map((h, i) => {
                const o = OUTCOME[h.outcome as keyof typeof OUTCOME] ?? OUTCOME.attended;
                return (
                  <FadeIn key={`${h.id}-${h.recorded_at}`} delay={Math.min(i, 6) * 40}>
                    <Card style={styles.historyRow}>
                      <Ionicons
                        name={o.icon} size={20}
                        color={{ good: t.green, warn: t.amber, bad: t.red }[o.tone]}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.historyTitle} numberOfLines={1}>{h.title}</Text>
                        <Text style={styles.historyMeta}>
                          {h.group_name} · {sgDate(h.recorded_at)}
                        </Text>
                      </View>
                    </Card>
                  </FadeIn>
                );
              })
            )}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const useStylesSheet = makeStyles((t) => ({
  hero: { alignItems: "center", paddingBottom: space.xl },
  heroTop: { flexDirection: "row", alignSelf: "stretch", gap: space.sm,
             paddingHorizontal: space.lg, paddingTop: space.md, marginBottom: space.sm },
  settings: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: t.surface,
    alignItems: "center", justifyContent: "center",
  },
  name: { ...type.display, color: t.text, marginTop: space.md },
  sub: { ...type.small, color: t.dim, marginTop: 4 },
  bio: { ...type.small, color: t.muted, marginTop: space.md, textAlign: "center",
         paddingHorizontal: space.xxl, lineHeight: 20 },

  meterHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  meterRow: { flexDirection: "row", alignItems: "baseline", gap: 6 },
  score: { fontSize: 46, fontWeight: "800", color: t.text, letterSpacing: -1.5, lineHeight: 50 },
  scoreMax: { ...type.small, color: t.dim },
  barTrack: { height: 7, borderRadius: 999, backgroundColor: t.surfaceAlt, overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 999 },
  blurb: { ...type.small, color: t.muted, lineHeight: 19 },

  streak: {
    flexDirection: "row", alignItems: "center", gap: 7,
    backgroundColor: t.amberSoft, borderRadius: radius.pill,
    paddingHorizontal: 11, paddingVertical: 7, alignSelf: "flex-start",
  },
  streakEmoji: { fontSize: 15 },
  streakText: { ...type.smallMed, color: t.amber },
  streakBest: { ...type.small, color: t.amber, opacity: 0.75 },

  stats: { flexDirection: "row", alignItems: "center", marginTop: space.xs },
  stat: { flex: 1, alignItems: "center", gap: 2 },
  statValue: { ...type.title, color: t.text },
  statLabel: { ...type.micro, color: t.dim },
  statDivider: { width: StyleSheet.hairlineWidth, height: 26, backgroundColor: t.border },

  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  quiet: { ...type.small, color: t.dim, lineHeight: 20 },
  historyRow: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md },
  historyTitle: { ...type.small, color: t.text },
  historyMeta: { ...type.micro, color: t.dim, marginTop: 2 },
}));
