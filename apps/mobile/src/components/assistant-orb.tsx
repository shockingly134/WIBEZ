import { useEffect, useRef } from "react";
import { Animated, Easing, Text, View } from "react-native";
import { Lottie } from "./lottie";
import { useReducedMotion } from "@/lib/motion";
import { useTheme } from "./theme";
import ready from "@/animations/assistant-ready.json";
import thinking from "@/animations/assistant-thinking.json";
import speaking from "@/animations/assistant-speaking.json";
import listening from "@/animations/assistant-listening.json";
import waves from "@/animations/assistant-waves.json";
export type AssistantState = "ready" | "thinking" | "speaking" | "listening";
const scenes = { ready, thinking, speaking, listening };
const labels = { ready: "", thinking: "Thinking…", speaking: "Speaking", listening: "Listening…" };
/** Microphone volume drives listening amplitude. Speech word-boundary events
 * drive read-aloud pulses; they are not measurements of output audio volume. */
export function AssistantOrb({ state, focused, level, compact = false }: { state: AssistantState; focused: boolean; level: Animated.Value; compact?: boolean }) {
  const reduced = useReducedMotion(), { t } = useTheme();
  const handoff = useRef(new Animated.Value(1)).current;
  const previousState = useRef(state);
  useEffect(() => {
    handoff.stopAnimation();
    handoff.setValue(1);
    const changed = previousState.current !== state;
    previousState.current = state;
    if (reduced || !focused || !changed) return;
    handoff.setValue(0);
    const animation = Animated.timing(handoff, {
      toValue: 1, duration: 240, easing: Easing.out(Easing.exp), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [state, reduced, focused, handoff]);
  const size = compact ? 94 : 252;
  const active = state === "speaking" || state === "listening";
  const waveWidth = compact ? 148 : 300, waveHeight = active ? compact ? 32 : 64 : compact ? 0 : 8;
  return <View style={{ alignItems: "center" }} accessible accessibilityLabel={labels[state] || "W assistant"} accessibilityLiveRegion="polite">
    <Animated.View style={{ width: size, height: size * .86, overflow: "hidden", opacity: handoff.interpolate({ inputRange: [0, 1], outputRange: [.8, 1] }), transform: [{ scale: handoff.interpolate({ inputRange: [0, 1], outputRange: [.97, 1] }) }] }} pointerEvents="none">
      <Animated.View style={{ position: "absolute", top: -size * .07, width: size, height: size, transform: [{ scale: reduced ? 1 : level.interpolate({ inputRange: [0, 1], outputRange: [1, 1.08], extrapolate: "clamp" }) }] }}>
        <Lottie source={scenes[state]} size={size} loop playing={focused} playKey={state} />
      </Animated.View>
    </Animated.View>
    <View style={{ width: waveWidth, height: waveHeight, overflow: "hidden", alignItems: "center", justifyContent: "center", marginTop: active ? compact ? -12 : -32 : compact ? -8 : -16 }} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {active && <Animated.View style={{ width: waveWidth, height: waveWidth, opacity: reduced ? .8 : level.interpolate({ inputRange: [0, 1], outputRange: [.45, 1], extrapolate: "clamp" }), transform: [{ scaleY: reduced ? .55 : level.interpolate({ inputRange: [0, 1], outputRange: [.16, 1], extrapolate: "clamp" }) }] }}>
        <Lottie source={waves} size={waveWidth} loop playing={focused && active} playKey={state} />
      </Animated.View>}
    </View>
    {labels[state] ? <Text style={{ color: t.blue, fontSize: 13, fontWeight: "500", marginTop: 2 }}>{labels[state]}</Text> : null}
  </View>;
}
