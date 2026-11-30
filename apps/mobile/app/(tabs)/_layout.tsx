import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Animated, Text, View } from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useEffect, useRef, type ComponentProps } from "react";
import { useReducedMotion } from "@/lib/motion";
import { Touchable } from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";
import { Logo } from "@/components/logo";
import { WibezMeter } from "@/components/social";
import { useApi } from "@/lib/use-api";
import { api } from "@/lib/session";
import { useAdaptiveLayout } from "@/lib/adaptive-layout";

type BottomTabBarProps = Parameters<
  NonNullable<ComponentProps<typeof Tabs>["tabBar"]>
>[0];

const tabs = [
  {
    name: "groups",
    label: "Chats",
    icon: "chatbubbles-outline",
    active: "chatbubbles",
  },
  { name: "feed", label: "Explore", icon: "compass-outline", active: "compass" },
  {
    name: "discover",
    label: "W Assistant",
    icon: "compass-outline",
    active: "compass",
  },
  { name: "wallet", label: "Wallet", icon: "wallet-outline", active: "wallet" },
  { name: "profile", label: "You", icon: "person-outline", active: "person" },
] as const;

function NavigationBar({ state, navigation }: BottomTabBarProps) {
  const { t } = useTheme();
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const { rail, compactRail, railWidth, short } = useAdaptiveLayout();
  return (
    <View style={[s.dock, rail && s.railDock, rail && { width: railWidth }, compactRail && { paddingHorizontal: 8, paddingTop: 8 }, { paddingBottom: Math.max(insets.bottom, 8) }]}>
      {rail && !compactRail && <View style={s.railBrand}><Logo size={40} /><Text style={s.railWordmark}>WIBEZ</Text></View>}
      <View style={[s.bar, rail && s.railBar]}>
        {tabs.map((item) => {
          const route = state.routes.find((r) => r.name === item.name);
          if (!route) return null;
          const focused = state.routes[state.index]?.key === route.key;
          return (
            <View key={item.name} style={!rail && { flex: 1 }}>
              <Touchable
                accessibilityRole="tab"
                selected={focused}
                accessibilityLabel={`${item.label}${focused ? ", selected" : ""}`}
                onPress={() => {
                  const event = navigation.emit({
                    type: "tabPress",
                    target: route.key,
                    canPreventDefault: true,
                  });
                  if (!focused && !event.defaultPrevented)
                    navigation.navigate(route.name, route.params);
                }}
                style={[
                  s.item,
                  rail && s.railItem,
                  short && { minHeight: 48 },
                  compactRail && { paddingHorizontal: 0, justifyContent: "center" },
                  focused && (rail || item.name !== "discover") && s.selected,
                ]}
              >
                {item.name === "discover" && !rail ? (
                  <ExploreMark focused={focused} compact={short} />
                ) : (
                  <Ionicons
                    name={focused ? item.active : item.icon}
                    size={22}
                    color={focused ? t.violet : t.muted}
                  />
                )}
                {(item.name !== "discover" || rail) && !compactRail && !short && (
                  <Text
                    style={[s.label, rail && s.railLabel, focused && { color: t.violet }]}
                  >
                    {item.label}
                  </Text>
                )}
              </Touchable>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function ExploreMark({ focused, compact }: { focused: boolean; compact?: boolean }) {
  const s = useStyles();
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) {
      scale.setValue(1);
      return;
    }
    const animation = Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      damping: 40,
      stiffness: 300,
      mass: 1,
    });
    animation.start();
    return () => animation.stop();
  }, [focused, reduced, scale]);
  return (
    <Animated.View style={[s.exploreMark, compact && { height: 48, width: 48 }, { transform: [{ scale }] }]}>
      {/* The brand mark, the W with the loop. Selection shows as a quiet ring, never a recolour of the logo. */}
      <View style={[s.wDisc, focused && s.wDiscOn]}>
        <Logo size={compact ? 32 : 40} />
      </View>
    </Animated.View>
  );
}

export default function TabLayout() {
  const { t } = useTheme();
  const reduced = useReducedMotion();
  const profile = useApi(() => api.myProfile());
  const { rail } = useAdaptiveLayout();
  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      style={{ flex: 1, backgroundColor: t.bg }}
    >
      {profile.data && <WibezMeter score={profile.data.wibez_score} band={profile.data.wibez_band} />}
      <Tabs
        tabBar={(props) => <NavigationBar {...props} />}
        screenOptions={{
          headerShown: false,
          animation: reduced ? "none" : "shift",
          transitionSpec: { animation: "timing", config: { duration: 220 } },
          sceneStyle: { backgroundColor: t.bg },
          tabBarPosition: rail ? "left" : "bottom",
        }}
      >
        {tabs.map((tab) => (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{ title: tab.label }}
          />
        ))}
      </Tabs>
    </SafeAreaView>
  );
}
const useStyles = makeStyles((t) => ({
  dock: { backgroundColor: t.bg, paddingHorizontal: 12, paddingTop: 8 },
  railDock: { width: 224, borderRightWidth: 1, borderColor: t.border, paddingHorizontal: 16, paddingTop: 24, gap: 36 },
  railBrand: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 },
  railWordmark: { ...type.heading, color: t.text },
  railBar: { flexDirection: "column", borderWidth: 0, padding: 0, backgroundColor: "transparent", gap: 10, borderRadius: 0 },
  railItem: { flexDirection: "row", justifyContent: "flex-start", paddingHorizontal: 16, minHeight: 48, gap: 12, borderRadius: 12 },
  railLabel: { ...type.bodyMed, flexShrink: 1 },
  bar: {
    backgroundColor: t.surface,
    borderRadius: 24,
    flexDirection: "row",
    padding: 6,
    borderWidth: 1,
    borderColor: t.border,
    maxWidth: 600,
    width: "100%",
    alignSelf: "center",
  },
  item: {
    minHeight: 64,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    borderRadius: 18,
  },
  selected: { backgroundColor: t.violetSoft },
  wDisc: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "transparent" },
  wDiscOn: { backgroundColor: t.violetSoft, borderColor: t.border },
  exploreMark: {
    width: 52,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { ...type.micro, letterSpacing: 0, fontWeight: "500", color: t.muted, textAlign: "center" },
}));
