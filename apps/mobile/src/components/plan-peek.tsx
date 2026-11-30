import { useEffect, useRef } from "react";
import { ActivityIndicator, Animated, Easing, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { api } from "@/lib/session";
import { useApi } from "@/lib/use-api";
import { money, sgTime } from "@/lib/format";
import { ErrorNotice, FadeIn, Touchable } from "./ui";
import { makeStyles, useTheme } from "./theme";
import { useReducedMotion } from "@/lib/motion";

export function PlanChevron({ expanded }: { expanded: boolean }) {
  const { t } = useTheme();
  const reduced = useReducedMotion();
  const angle = useRef(new Animated.Value(expanded ? 1 : 0)).current;
  useEffect(() => {
    angle.stopAnimation();
    if (reduced) { angle.setValue(expanded ? 1 : 0); return; }
    const animation = Animated.timing(angle, { toValue: expanded ? 1 : 0, duration: 180, easing: Easing.out(Easing.exp), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [angle, expanded, reduced]);
  return <Animated.View accessible={false} style={{ transform: [{ rotate: angle.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] }) }] }}><Ionicons name="chevron-down" size={16} color={t.violet} /></Animated.View>;
}

/** Fetch only after a member opens the preview; no changes to votes or plans. */
export function PlanPeek({ planId }: { planId: string }) {
  const { t } = useTheme();
  const s = useStyles();
  const { fontScale } = useWindowDimensions();
  const plan = useApi(() => api.getRequest(planId), [planId]);
  const extraTimes = Math.max(0, (plan.data?.preferred_windows.length ?? 0) - 1);
  return (
    <FadeIn style={{ marginLeft: 16, marginBottom: 16 }}>
      <View style={s.card}>
        {plan.loading && !plan.data ? <ActivityIndicator color={t.violet} accessibilityLabel="Loading plan preview" /> : null}
        {plan.error ? <ErrorNotice message={plan.error} onRetry={plan.reload} /> : null}
        {plan.data && !plan.error ? <>
          <View style={s.intro}>
            <Text accessibilityRole="header" style={s.title}>{plan.data.title}</Text>
            {!!plan.data.description && <Text numberOfLines={3} style={s.description}>{plan.data.description}</Text>}
          </View>
          <View style={s.facts}>
            <View style={[s.fact, fontScale >= 1.4 && s.stacked]}>
              <Text style={s.label}>Place</Text>
              <Text style={s.value}>{plan.data.venue_preference || "To be decided"}</Text>
            </View>
            <View style={[s.fact, fontScale >= 1.4 && s.stacked]}>
              <Text style={s.label}>Proposed</Text>
              <View style={[s.factValue, fontScale >= 1.4 && s.stackedValue]}>
                <Text style={s.value}>{plan.data.preferred_windows.length ? sgTime(plan.data.preferred_windows[plan.data.selected_window_index ?? 0].start) : "Time to be decided"}</Text>
                {!!plan.data.preferred_windows.length && <Text style={s.note}>Singapore time{extraTimes ? ` · +${extraTimes} option${extraTimes === 1 ? "" : "s"}` : ""}</Text>}
              </View>
            </View>
            <View style={[s.fact, fontScale >= 1.4 && s.stacked]}>
              <Text style={s.label}>Budget</Text>
              <View style={[s.budgetLine, fontScale >= 1.4 && s.stackedValue]}>
                <Text style={plan.data.budget_per_head_cents == null ? s.value : s.amount}>{plan.data.budget_per_head_cents == null ? "To be decided" : money(plan.data.budget_per_head_cents)}</Text>
                {plan.data.budget_per_head_cents != null && <Text style={s.note}>per person</Text>}
              </View>
            </View>
          </View>
          <Touchable surfaceFeedback accessibilityLabel={`Open plan: ${plan.data.title}`} onPress={() => router.push(`/requests/${planId}`)} style={s.action}>
            <Text style={s.actionLabel}>View plan & votes</Text>
            <Ionicons name="arrow-forward" size={18} color={t.violet} />
          </Touchable>
        </> : null}
      </View>
    </FadeIn>
  );
}

const useStyles = makeStyles(t => ({
  card: { padding: 20, gap: 22, backgroundColor: t.surface, borderRadius: 20 },
  intro: { gap: 8, maxWidth: 560 },
  title: { color: t.text, fontSize: 21, lineHeight: 28, fontWeight: "600", letterSpacing: -.3 },
  description: { color: t.muted, fontSize: 15, lineHeight: 23 },
  facts: { gap: 14, maxWidth: 560 },
  fact: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  stacked: { flexDirection: "column", gap: 4 },
  stackedValue: { flex: 0, alignSelf: "stretch" },
  label: { color: t.muted, fontSize: 13, lineHeight: 24, fontWeight: "500", minWidth: 66 },
  value: { color: t.text, fontSize: 16, lineHeight: 24, fontWeight: "500", flexShrink: 1 },
  factValue: { flex: 1, gap: 2, minWidth: 0 },
  note: { color: t.muted, fontSize: 13, lineHeight: 20 },
  budgetLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 6, flex: 1, minWidth: 0 },
  amount: { color: t.text, fontSize: 18, lineHeight: 25, fontWeight: "600", fontVariant: ["tabular-nums"] },
  action: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, minHeight: 48 },
  actionLabel: { color: t.violet, fontSize: 15, lineHeight: 22, fontWeight: "600" },
}));
