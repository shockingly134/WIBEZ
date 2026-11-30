import { Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { UpcomingPlan } from "@wibez/core";
import { Touchable } from "@/components/ui";
import { makeStyles, radius, space, type, useTheme } from "@/components/theme";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { upcomingWhen } from "@/lib/upcoming-plans";

/**
 * Home's Upcoming list: booked plans and confirmed no-booking plans you said
 * "in" to, soonest first, gone once they have happened (GET /me/upcoming-plans).
 * Hidden while loading, on error and when there is nothing coming up: the chat
 * list below is the screen's real content. Plans still being organised live
 * behind each group chat's "Active plans" button.
 */
export function UpcomingPlans({ refreshKey }: { refreshKey: number }) {
  const s = useStyles();
  const { data } = useApi(() => api.upcomingPlans(), [refreshKey]);
  const plans = data?.plans ?? [];
  if (!plans.length) return null;
  return (
    <View style={s.card}>
      <Text style={s.heading} accessibilityRole="header">Upcoming</Text>
      {plans.map((plan, i) => <Row key={plan.id} plan={plan} last={i === plans.length - 1} />)}
    </View>
  );
}

function Row({ plan, last }: { plan: UpcomingPlan; last: boolean }) {
  const s = useStyles();
  const { t } = useTheme();
  const when = upcomingWhen(plan);
  const booked = plan.status === "booked";
  return (
    <Touchable accessibilityRole="button"
      accessibilityLabel={`${plan.title}, ${plan.group_name}, ${when.relative}, ${when.range}. ${booked ? "Booked" : "Confirmed"}. Open in the chat`}
      onPress={() => router.push(`/groups/${plan.group_id}/chat?reveal=${plan.id}`)}
      style={[s.row, !last && s.divider]}>
      <View style={s.badge}>
        <Ionicons name={booked ? "checkmark-circle-outline" : "calendar-outline"} size={20} color={t.violet} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={s.title} numberOfLines={1}>{plan.title}</Text>
        <Text style={s.meta} numberOfLines={1}>{`${plan.group_name} · ${when.range}`}</Text>
      </View>
      <Text style={s.when}>{when.relative}</Text>
    </Touchable>
  );
}

const useStyles = makeStyles((t) => ({
  card: { backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1, borderColor: t.border, paddingHorizontal: space.lg, paddingVertical: space.sm, marginBottom: space.md },
  heading: { ...type.heading, color: t.text, paddingVertical: space.sm },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm, minHeight: 52 },
  divider: { borderBottomWidth: 1, borderBottomColor: t.border },
  badge: { width: 40, height: 40, borderRadius: 10, backgroundColor: t.surfaceAlt, alignItems: "center", justifyContent: "center" },
  title: { ...type.bodyMed, color: t.text },
  meta: { ...type.small, fontSize: 13, color: t.muted },
  when: { ...type.smallMed, fontSize: 13, color: t.brandText, fontVariant: ["tabular-nums"] },
}));
