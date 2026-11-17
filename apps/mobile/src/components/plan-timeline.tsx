import { useEffect, useRef } from "react";
import { Animated, Easing, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useReducedMotion } from "@/lib/motion";
import { stepSentence, type StepState, type Timeline } from "@/lib/plan-page";
import { Card } from "./ui";
import { makeStyles, space, type, useTheme } from "./theme";

const MARKER = 24;

/** The marker settles over 180ms when the plan moves on. None under Reduce Motion. */
function Marker({ state, done, ended }: { state: StepState; done?: boolean; ended?: "bad" | "neutral" }) {
  const { t } = useTheme();
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const before = useRef(state);
  useEffect(() => {
    const changed = before.current !== state;
    before.current = state;
    if (!changed || reduced) { scale.setValue(1); return; }
    scale.setValue(0.8);
    const animation = Animated.timing(scale, { toValue: 1, duration: 180, easing: Easing.out(Easing.exp), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [state, reduced, scale]);

  const current = state === "current";
  const background = ended === "bad" ? t.redSoft : ended ? t.surfaceAlt : done && current ? t.green : current ? t.violet : state === "done" ? t.violetSoft : "transparent";
  const border = state === "upcoming" ? t.dim : "transparent";
  const ink = ended === "bad" ? t.red : ended ? t.muted : done && current ? t.onBrand : current ? t.onViolet : t.violet;
  return (
    <Animated.View aria-hidden importantForAccessibility="no-hide-descendants"
      style={{ width: MARKER, height: MARKER, borderRadius: MARKER / 2, alignItems: "center", justifyContent: "center",
        backgroundColor: background, borderWidth: state === "upcoming" ? 1.5 : 0, borderColor: border, transform: [{ scale }] }}>
      {state === "upcoming" ? null
        : <Ionicons name={ended ? "close" : state === "done" || done ? "checkmark" : "ellipse"} size={ended || state === "done" || done ? 15 : 9} color={ink} />}
    </Animated.View>
  );
}

/**
 * Where the plan is in its life: a vertical stepper with the current step
 * emphasised and one sentence on what happens next and who acts. The steps are
 * a list for screen readers ("Step 3 of 6, current: Being looked at").
 */
export function PlanTimeline({ timeline, next }: { timeline: Timeline; next: string }) {
  const s = useStyles();

  if (timeline.kind === "ended") {
    return (
      <Card style={s.card}>
        <View accessible accessibilityLabel={`Ended: ${timeline.label}. ${timeline.reason}`} style={s.endedRow}>
          <Marker state="current" ended={timeline.tone} />
          <View style={s.body}>
            <Text style={s.currentLabel}>{timeline.label}</Text>
            <Text style={s.reason}>{timeline.reason}</Text>
          </View>
        </View>
        <View accessibilityLiveRegion="polite"><Text style={s.next}>{next}</Text></View>
      </Card>
    );
  }

  const last = timeline.steps.length - 1;
  return (
    <Card style={s.card}>
      <View role="list" accessibilityLabel={`Plan progress. ${timeline.summary}`}>
        {timeline.steps.map((step, i) => (
          <View key={step.key} accessible role="listitem" accessibilityLabel={stepSentence(timeline.steps, i)} style={s.row}>
            <View style={s.rail}>
              <Marker state={step.state} done={step.state === "current" && step.key === "booked"} />
              {i < last && <View style={[s.line, step.state === "done" && s.lineDone]} />}
            </View>
            <View style={[s.body, i < last && s.bodyGap]}>
              <Text style={step.state === "current" ? s.currentLabel : step.state === "done" ? s.doneLabel : s.upcomingLabel}>
                {step.label}
              </Text>
              {step.note && <Text style={s.note}>{step.note}</Text>}
            </View>
          </View>
        ))}
      </View>
      <View style={s.nextBox} accessibilityLiveRegion="polite">
        <Text style={s.next}>{next}</Text>
      </View>
    </Card>
  );
}

const useStyles = makeStyles((t) => ({
  card: { gap: space.md },
  row: { flexDirection: "row", gap: space.md },
  rail: { width: MARKER, alignItems: "center" },
  line: { flex: 1, width: 2, minHeight: 8, marginVertical: 2, backgroundColor: t.border },
  lineDone: { backgroundColor: t.violet },
  body: { flex: 1, gap: 2, justifyContent: "center", minHeight: MARKER },
  bodyGap: { paddingBottom: space.sm },
  currentLabel: { ...type.heading, color: t.text },
  doneLabel: { ...type.small, color: t.muted },
  upcomingLabel: { ...type.small, color: t.dim },
  note: { ...type.smallMed, color: t.amber },
  endedRow: { flexDirection: "row", gap: space.md, alignItems: "flex-start" },
  reason: { ...type.small, color: t.muted, lineHeight: 20 },
  nextBox: { borderTopWidth: 1, borderTopColor: t.border, paddingTop: space.md },
  next: { ...type.small, color: t.muted, lineHeight: 20 },
}));
