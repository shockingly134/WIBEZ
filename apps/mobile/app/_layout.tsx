import { Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

export default function TabLayout() {
  return (
    <Tabs
      initialRouteName="(tabs)/groups"
      screenOptions={{
        tabBarActiveTintColor:   "#FF4D6D",
        tabBarInactiveTintColor: "#6C757D",
        tabBarStyle:   { backgroundColor: "#000000", borderTopColor: "#1a1a1a" },
        headerStyle:   { backgroundColor: "#000000" },
        headerTintColor: "#FFFFFF",
      }}
    >
      <Tabs.Screen
        name="(tabs)/groups"
        options={{
          title: "Groups",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="(tabs)/feed"
        options={{
          title: "Feed",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="newspaper-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="(tabs)/discover"
        options={{
          title: "Discover",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="compass-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="(tabs)/profile"
        options={{
          title: "Profile",
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" size={size} color={color} />
          ),
        }}
      />
      {/* Hide legacy redirects from the tab bar */}
      <Tabs.Screen name="(tabs)/chats"  options={{ href: null }} />
      <Tabs.Screen name="(tabs)/slots"  options={{ href: null }} />
    </Tabs>
  );
}
