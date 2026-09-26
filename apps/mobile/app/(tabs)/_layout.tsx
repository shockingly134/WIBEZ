import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { StyleSheet } from "react-native";
import { makeStyles, type, useTheme } from "@/components/theme";

/**
 * The four surfaces — PRODUCT §3. Groups is home.
 *
 * Icons fill when active. It is a small thing, but a tab bar where only the
 * colour changes reads as unfinished next to any app people already use.
 */
const ICON = {
  groups:   ["people", "people-outline"],
  feed:     ["newspaper", "newspaper-outline"],
  discover: ["compass", "compass-outline"],
  profile:  ["person", "person-outline"],
} as const;

export default function TabLayout() {
  const { t } = useTheme();
  const styles = useStylesSheet();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: t.brand,
        tabBarInactiveTintColor: t.dim,
        tabBarStyle: styles.bar,
        tabBarLabelStyle: styles.label,
        tabBarItemStyle: { paddingTop: 6 },
        headerShown: false,
        sceneStyle: { backgroundColor: t.bg },
      }}
    >
      {(["groups", "feed", "discover", "profile"] as const).map((name) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: name[0]!.toUpperCase() + name.slice(1),
            tabBarIcon: ({ color, size, focused }) => (
              <Ionicons name={ICON[name][focused ? 0 : 1]} size={size - 2} color={color} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}

const useStylesSheet = makeStyles((t) => ({
  bar: {
    backgroundColor: t.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: t.border,
    height: 84,
    paddingBottom: 24,
  },
  label: { ...type.micro, letterSpacing: 0.1, marginTop: 2 },
}));
