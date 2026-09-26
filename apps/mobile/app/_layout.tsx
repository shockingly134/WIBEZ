import { useEffect, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { loadSession } from "@/lib/session";
import { ThemeProvider, useTheme } from "@/components/theme";

/**
 * Root stack. The tab bar lives in `app/(tabs)/_layout.tsx` — keeping Tabs at
 * the root would turn every detail screen into a tab.
 */
export default function RootLayout() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void loadSession().finally(() => setReady(true)); }, []);
  if (!ready) return null;

  // The provider has to sit above anything that reads a colour, which is every
  // screen — so it wraps the navigator rather than living inside it.
  return (
    <ThemeProvider>
      <Navigation />
    </ThemeProvider>
  );
}

function Navigation() {
  const { t, scheme } = useTheme();

  return (
    <>
      {/* Follows the palette: dark icons on a light bar, and the reverse. */}
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.bg },
          headerTitleStyle: { fontWeight: "700" },
          headerTintColor: t.text,
          contentStyle: { backgroundColor: t.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        {/* No header and no back: there is nowhere to go until you are in. */}
        <Stack.Screen name="sign-in" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="groups/new" options={{ title: "New group", presentation: "modal" }} />
        <Stack.Screen name="groups/[id]/index" options={{ title: "" }} />
        <Stack.Screen
          name="groups/[id]/chat"
          options={{ title: "", headerBackTitle: "Back" }}
        />
        <Stack.Screen name="groups/[id]/members" options={{ title: "Members" }} />
        <Stack.Screen name="groups/[id]/plan" options={{ title: "Plan something" }} />
        <Stack.Screen name="groups/[id]/settings" options={{ title: "Group settings" }} />
        <Stack.Screen name="groups/[id]/money" options={{ title: "Money" }} />
        <Stack.Screen
          name="groups/[id]/expenses/new"
          options={{ title: "Add an expense", presentation: "modal" }}
        />
        <Stack.Screen name="expenses/[id]" options={{ title: "" }} />
        <Stack.Screen name="settle/[groupId]/[userId]" options={{ title: "Settle up" }} />
        <Stack.Screen name="requests/[id]" options={{ title: "" }} />
        <Stack.Screen name="requests/pay" options={{ title: "Pay" }} />
        <Stack.Screen name="feed/[postId]" options={{ title: "" }} />
        <Stack.Screen name="feed/new" options={{ title: "New post", presentation: "modal" }} />
        <Stack.Screen name="matching/quiz" options={{ title: "Quiz" }} />
        <Stack.Screen name="matching/pool" options={{ title: "Meet new people" }} />
        <Stack.Screen name="profile/edit" options={{ title: "Edit profile" }} />
        <Stack.Screen name="profile/settings" options={{ title: "Settings" }} />
      </Stack>
    </>
  );
}
