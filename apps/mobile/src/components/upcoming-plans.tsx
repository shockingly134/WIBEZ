import { Image, Text, View, type ImageSourcePropType } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { UpcomingPlan } from "@wibez/core";
import { AvatarStack, Touchable } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { activityCoverKey, dateTile, goingLabel, upcomingWhen, type ActivityCoverKey } from "@/lib/upcoming-plans";

/** Mood photos for an activity, never a picture of the actual venue (assets/plans/PROVENANCE.json). */
const COVERS: Record<ActivityCoverKey, ImageSourcePropType> = {
  cafe: require("../../assets/plans/cafe.jpg"),
  dinner: require("../../assets/plans/dinner.jpg"),
  bowling: require("../../assets/plans/bowling.jpg"),
  karaoke: require("../../assets/plans/karaoke.jpg"),
};

/**
 * Home's Upcoming list: booked plans and confirmed no-booking plans you said
 * "in" to, soonest first, gone once they have happened (GET /me/upcoming-plans).
 * Hidden while loading, on error and when there is nothing coming up: the chat
 * list below is the screen's real content. Plans still being organised live
 * behind each group chat's "Active plans" button.
 *
 * Each plan is its own card: a date tile, the title, when and where, and who is
 * going. One photo per screen at most: the soonest plan whose activity has a
 * photo that fits carries it, so the list gets one moment, not a wall of images.
 */
export function UpcomingPlans({ refreshKey }: { refreshKey: number }) {
  const s = useStyles();
  const { data } = useApi(() => api.upcomingPlans(), [refreshKey]);
  const plans = data?.plans ?? [];
  if (!plans.length) return null;
  const pictured = plans.find((p) => activityCoverKey(p.title, p.activity_type))?.id;
  return (
    <View style={s.section}>
      <Text style={s.heading} accessibilityRole="header">Upcoming</Text>
      {plans.map((plan) => <PlanCard key={plan.id} plan={plan} featured={plan.id === pictured} />)}
    </View>
  );
}

function PlanCard({ plan, featured }: { plan: UpcomingPlan; featured: boolean }) {
  const s = useStyles();
  const { t } = useTheme();
  const tile = dateTile(plan);
  const { relative } = upcomingWhen(plan);
  const booked = plan.status === "booked";
  const cover = featured ? activityCoverKey(plan.title, plan.activity_type) : null;
  const where = plan.location ? `, at ${plan.location}` : "";
  return (
    <Touchable accessibilityRole="button"
      accessibilityLabel={`${plan.title}, ${plan.group_name}, ${relative}, ${tile.month} ${tile.day}, ${tile.when}${where}. ${goingLabel(plan.going_count)}. ${booked ? "Booked" : "Confirmed"}. Open in the chat`}
      onPress={() => router.push(`/groups/${plan.group_id}/chat?reveal=${plan.id}`)}
      style={s.card}>
      {cover && (
        <Image source={COVERS[cover]} style={s.cover} resizeMode="cover"
          accessibilityIgnoresInvertColors accessible={false} />
      )}
      <View style={s.body}>
        <View style={s.tile} aria-hidden>
          <View style={s.tileMonth}><Text style={s.tileMonthText}>{tile.month}</Text></View>
          <Text style={s.tileDay}>{tile.day}</Text>
        </View>
        <View style={s.text}>
          <Text style={s.title} numberOfLines={2}>{plan.title}</Text>
          <Text style={s.meta} numberOfLines={1}>{`${plan.group_name} · ${tile.when}`}</Text>
          {plan.location && (
            <View style={s.place}>
              <Ionicons name="location-outline" size={14} color={t.muted} />
              <Text style={s.meta} numberOfLines={1}>{plan.location}</Text>
            </View>
          )}
          <View style={s.footer}>
            {plan.going.length > 0 && <AvatarStack people={plan.going} max={3} size={24} />}
            <Text style={s.going}>{goingLabel(plan.going_count)}</Text>
            <Text style={s.when}>{relative}</Text>
          </View>
        </View>
      </View>
    </Touchable>
  );
}

const TILE_W = 48;

const useStyles = makeStyles((t) => ({
  section: { gap: space.sm, marginBottom: space.lg },
  heading: { ...type.heading, color: t.text, marginBottom: space.xs },
  card: { backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1, borderColor: t.border, overflow: "hidden" },
  cover: { width: "100%", height: 120 },
  body: { flexDirection: "row", gap: space.md, padding: space.lg },
  tile: { width: TILE_W, borderRadius: 10, borderWidth: 1, borderColor: t.border, overflow: "hidden", alignItems: "center", alignSelf: "flex-start", backgroundColor: t.surface },
  tileMonth: { alignSelf: "stretch", backgroundColor: t.brandSoft, paddingVertical: 2, alignItems: "center" },
  tileMonthText: { ...type.micro, fontSize: 11, fontWeight: "600", letterSpacing: 0, color: t.brandText },
  tileDay: { ...type.heading, fontSize: 20, lineHeight: 28, color: t.text, fontVariant: ["tabular-nums"] },
  text: { flex: 1, gap: 4 },
  title: { ...type.bodyMed, fontSize: 16, fontWeight: "600", color: t.text },
  meta: { ...type.small, fontSize: 13, color: t.muted, flexShrink: 1, fontVariant: ["tabular-nums"] },
  place: { flexDirection: "row", alignItems: "center", gap: 4 },
  footer: { flexDirection: "row", alignItems: "center", gap: space.sm, marginTop: space.sm },
  going: { ...type.small, fontSize: 13, color: t.muted, flex: 1 },
  when: { ...type.smallMed, fontSize: 13, color: t.brandText, fontVariant: ["tabular-nums"] },
}));
