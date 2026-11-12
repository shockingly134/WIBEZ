import { useContext, useEffect, useState } from "react";
import { AccessibilityInfo, AppState, Platform } from "react-native";
import { NavigationContext } from "@react-navigation/native";

/** Background tabs and suspended apps must not keep decorative loops running. */
export function useMotionActive() {
  const navigation = useContext(NavigationContext);
  const [active, setActive] = useState(false);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);
  useEffect(() => {
    setFocused(navigation?.isFocused() ?? true);
    if (!navigation) return;
    const onFocus = navigation.addListener("focus", () => setFocused(true));
    const onBlur = navigation.addListener("blur", () => setFocused(false));
    return () => { onFocus(); onBlur(); };
  }, [navigation]);
  useEffect(() => {
    if (Platform.OS === "web" && typeof document !== "undefined") {
      const update = () => setActive(document.visibilityState === "visible");
      update();
      document.addEventListener("visibilitychange", update);
      return () => document.removeEventListener("visibilitychange", update);
    }
    setActive(AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", state => setActive(state === "active"));
    return () => subscription.remove();
  }, []);
  return active && focused;
}

/** Start still until the OS preference is known. Web follows the media query. */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const query = window.matchMedia("(prefers-reduced-motion: reduce)");
      const update = () => setReduced(query.matches);
      update();
      query.addEventListener("change", update);
      return () => query.removeEventListener("change", update);
    }
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduced,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}
