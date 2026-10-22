import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Animated, Image, Text, View } from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useEffect, useRef, type ComponentProps } from "react";
import { useReducedMotion } from "@/lib/motion";
import { Touchable } from "@/components/ui";
import { makeStyles, type, useTheme } from "@/components/theme";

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
  { name: "feed", label: "Feed", icon: "albums-outline", active: "albums" },
  {
    name: "discover",
    label: "Explore",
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
  return (
    <View style={[s.dock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View style={s.bar}>
        {tabs.map((item) => {
          const route = state.routes.find((r) => r.name === item.name);
          if (!route) return null;
          const focused = state.routes[state.index]?.key === route.key;
          return (
            <View key={item.name} style={{ flex: 1 }}>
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
                  focused && item.name !== "discover" && s.selected,
                ]}
              >
                {item.name === "discover" ? (
                  <ExploreMark focused={focused} />
                ) : (
                  <Ionicons
                    name={focused ? item.active : item.icon}
                    size={23}
                    color={focused ? t.violet : t.muted}
                  />
                )}
                {item.name !== "discover" && (
                  <Text
                    numberOfLines={1}
                    style={[s.label, focused && { color: t.violet }]}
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

function ExploreMark({ focused }: { focused: boolean }) {
  const s = useStyles();
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) {
      scale.setValue(1);
      return;
    }
    const animation = Animated.spring(scale, {
      toValue: focused ? 1.08 : 1,
      useNativeDriver: true,
      damping: 16,
      stiffness: 210,
      mass: 0.8,
    });
    animation.start();
    return () => animation.stop();
  }, [focused, reduced, scale]);
  return (
    <Animated.View style={[s.exploreMark, { transform: [{ scale }] }]}>
      <Image
        accessible={false}
        source={require("../../assets/brand/explore-mark.png")}
        style={{ height: 72, width: 72 }}
        resizeMode="contain"
      />
    </Animated.View>
  );
}

export default function TabLayout() {
  const { t } = useTheme();
  return (
    <SafeAreaView
      edges={["top", "left", "right"]}
      style={{ flex: 1, backgroundColor: t.bg }}
    >
      <Tabs
        tabBar={(props) => <NavigationBar {...props} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: t.bg },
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
  bar: {
    backgroundColor: t.surface,
    borderRadius: 30,
    flexDirection: "row",
    padding: 6,
    borderWidth: 1,
    borderColor: t.border,
    maxWidth: 600,
    width: "100%",
    alignSelf: "center",
  },
  item: {
    minHeight: 68,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    borderRadius: 23,
  },
  selected: { backgroundColor: t.violetSoft },
  exploreMark: {
    width: 72,
    height: 72,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { ...type.micro, letterSpacing: 0, color: t.muted },
}));
