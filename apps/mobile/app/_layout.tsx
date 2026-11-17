import { useReducedMotion } from "@/lib/motion";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Stack, router, useRootNavigationState, useSegments, useGlobalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { currentDevUser, currentSessionToken, isSignedIn, loadSession, onSessionChange } from "@/lib/session";
import { ThemeProvider, useTheme } from "@/components/theme";
import { listenForNotificationResponses, registerPushNotifications } from "@/lib/push-notifications";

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

/**
 * Sends a signed-out visitor to the sign-in screen, from wherever they are.
 *
 * `app/index.tsx` only guards the very first route. Everything else — a deep
 * link, a notification tap, a back gesture, or a session expiring while the app
 * is open — lands on a screen that renders fine and then fails every request it
 * makes. This watches the identity itself rather than any one entry point.
 */
function useAuthGate() {
  const segments = useSegments();
  const { returnTo } = useGlobalSearchParams<{ returnTo?: string }>();
  // Navigating before the navigator has mounted is silently dropped, which
  // leaves a signed-out visitor on a blank screen instead of at sign-in.
  const navReady = useRootNavigationState()?.key;
  // The session lives outside React because the API client reads it on every
  // request; this subscribes so a sign-out or an expiry re-runs the check.
  const signedIn = useSyncExternalStore(onSessionChange, isSignedIn, isSignedIn);

  useEffect(() => {
    if (!navReady) return;
    const onSignIn = segments[0] === "sign-in";
    if (!signedIn && !onSignIn && String(segments[0]) !== "join") {
      // replace, not push: there is nothing behind a screen you were bounced
      // off, and a back gesture should not return to it.
      router.replace("/sign-in");
    } else if (signedIn && onSignIn) {
      router.replace(typeof returnTo === "string" && /^\/join\/[A-Za-z0-9_-]+$/.test(returnTo) ? returnTo as import("expo-router").Href : "/(tabs)/groups");
    }
  }, [signedIn, segments, navReady, returnTo]);
}

function Navigation() {
  const reduced = useReducedMotion();
  const { t, scheme } = useTheme();
  useAuthGate();
  const signedIn = useSyncExternalStore(onSessionChange, isSignedIn, isSignedIn);
  const identity = useSyncExternalStore(onSessionChange, () => currentSessionToken() ?? currentDevUser(), () => null);
  useEffect(() => {
    if (!signedIn) return;
    void registerPushNotifications({ askPermission: false }).catch(() => undefined);
    return listenForNotificationResponses(() => router.push("/settings/notifications"));
  }, [signedIn, identity]);

  return (
    <>
      {/* Follows the palette: dark icons on a light bar, and the reverse. */}
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          animation: reduced ? "none" : "slide_from_right",
          headerStyle: { backgroundColor: t.bg },
          headerTitleStyle: { fontWeight: "700" },
          headerTintColor: t.text,
          contentStyle: { backgroundColor: t.bg },
          headerShadowVisible: false,
        }}
      >
        <Stack.Screen name="people" options={{title:"Your people"}} />
        <Stack.Screen name="users/[id]" options={{title:"Profile"}} />
        <Stack.Screen name="stories/new" options={{title:"Add story",presentation:"modal"}} />
        <Stack.Screen name="stories/[id]" options={{title:"Story"}} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        {/* No header and no back: there is nowhere to go until you are in. */}
        <Stack.Screen name="sign-in" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="join/[token]" options={{ title: "Join group" }} />
        <Stack.Screen name="groups/new" options={{ title: "New group", presentation: "modal" }} />
        <Stack.Screen name="groups/[id]/index" options={{ headerShown: false }} />
        <Stack.Screen name="groups/[id]/details" options={{ title: "Group profile" }} />
        <Stack.Screen
          name="groups/[id]/chat"
          options={{ title: "", headerBackTitle: "Back" }}
        />
        <Stack.Screen name="groups/[id]/members" options={{ title: "Members" }} />
        <Stack.Screen name="groups/[id]/plan" options={{ title: "Plan something" }} />
        <Stack.Screen name="groups/[id]/settings" options={{ title: "Group settings" }} />
        <Stack.Screen name="suggestions/[id]" options={{ title: "Options from W" }} />
        <Stack.Screen name="groups/[id]/limits" options={{ title: "My private limits" }} />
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
        <Stack.Screen name="feed/new" options={{ title: "Create an event", presentation: "modal" }} />
        <Stack.Screen name="matching/quiz" options={{ title: "Quiz" }} />
        <Stack.Screen name="matching/pool" options={{ title: "Meet new people" }} />
        <Stack.Screen name="profile/edit" options={{ title: "Edit profile" }} />
        <Stack.Screen name="profile/settings" options={{ title: "Settings" }} />
        <Stack.Screen name="settings/assistant" options={{ title: "Your assistant" }} />
        <Stack.Screen name="settings/notifications" options={{ title: "Notifications" }} />
        <Stack.Screen name="wallet" options={{ headerShown: false }} />
      </Stack>
    </>
  );
}
