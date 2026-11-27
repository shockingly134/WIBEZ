import { useReducedMotion } from "@/lib/motion";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Stack, router, useRootNavigationState, useSegments, useGlobalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { currentDevUser, currentSessionToken, isSignedIn, loadSession, onSessionChange } from "@/lib/session";
import { ThemeProvider, useTheme } from "@/components/theme";
import { listenForNotificationResponses, registerPushNotifications } from "@/lib/push-notifications";
import { api } from "@/lib/session";
import { onboardingState, shouldAsk } from "@/lib/onboarding";

/**
 * Root stack. The tab bar lives in `app/(tabs)/_layout.tsx` — keeping Tabs at
 * the root would turn every detail screen into a tab.
 */
export default function RootLayout() {
  const [ready, setReady] = useState(false);
  useEffect(() => { void loadSession().finally(() => setReady(true)); }, []);

  // The provider has to sit above anything that reads a colour, which is every
  // screen — so it wraps the navigator rather than living inside it.
  return (
    <ThemeProvider>
      <Navigation ready={ready} />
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
function useAuthGate(ready: boolean) {
  const segments = useSegments();
  const { returnTo } = useGlobalSearchParams<{ returnTo?: string }>();
  // Navigating before the navigator has mounted is silently dropped, which
  // leaves a signed-out visitor on a blank screen instead of at sign-in.
  const navReady = useRootNavigationState()?.key;
  // The session lives outside React because the API client reads it on every
  // request; this subscribes so a sign-out or an expiry re-runs the check.
  const signedIn = useSyncExternalStore(onSessionChange, isSignedIn, isSignedIn);

  useEffect(() => {
    if (!ready || !navReady) return;
    const onSignIn = segments[0] === "sign-in";
    // expo-router's typed segments can be a one-element tuple; read the second one loosely.
    const path = segments as readonly string[];
    const onEmailVerification = path[0] === "auth" && path[1] === "complete";
    if (!signedIn && !onSignIn && !onEmailVerification && String(segments[0]) !== "join") {
      // replace, not push: there is nothing behind a screen you were bounced
      // off, and a back gesture should not return to it.
      router.replace("/sign-in");
    } else if (signedIn && onSignIn) {
      router.replace(typeof returnTo === "string" && /^\/join\/[A-Za-z0-9_-]+$/.test(returnTo) ? returnTo as import("expo-router").Href : "/(tabs)/groups");
    }
  }, [ready, signedIn, segments, navReady, returnTo]);
}

/**
 * The first-run questions, once per account: when someone signed in has no
 * planning profile and this device has not been told "done" or "later", send
 * them to /onboarding before the app. Checked once per identity, and never
 * while they are already on that screen or joining a group from a link.
 */
function useOnboardingGate(ready: boolean) {
  const segments = useSegments();
  const navReady = useRootNavigationState()?.key;
  const identity = useSyncExternalStore(onSessionChange, () => currentSessionToken() ?? currentDevUser(), () => null);
  const [checked, setChecked] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!ready || !navReady || !identity || checked === identity) return;
    const here = String(segments[0] ?? "");
    if (here === "onboarding" || here === "join" || here === "sign-in" || here === "auth") return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const me = await api.me();
        const [profile, local] = await Promise.all([api.getMyPlanningProfile(), onboardingState(me.id)]);
        if (!active || identity !== (currentSessionToken() ?? currentDevUser())) return;
        setChecked(identity);
        if (shouldAsk({ enabled: true, profile, local })) router.replace("/onboarding");
      } catch (error) {
        if (!active) return;
        // A closed launch switch is intentional. Network/migration failures are
        // retried instead of permanently marking a new account as checked.
        if ((error as { code?: string }).code === "planning_limits_closed") setChecked(identity);
        else timer = setTimeout(() => setRetry(n => n + 1), 5000);
      }
    })();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [ready, navReady, identity, checked, segments, retry]);
}

function Navigation({ ready }: { ready: boolean }) {
  const reduced = useReducedMotion();
  const { t, scheme } = useTheme();
  useAuthGate(ready);
  useOnboardingGate(ready);
  const signedIn = useSyncExternalStore(onSessionChange, isSignedIn, isSignedIn);
  const identity = useSyncExternalStore(onSessionChange, () => currentSessionToken() ?? currentDevUser(), () => null);
  useEffect(() => {
    if (!ready || !signedIn) return;
    void registerPushNotifications({ askPermission: false }).catch(() => undefined);
    return listenForNotificationResponses(() => router.push("/settings/notifications"));
  }, [ready, signedIn, identity]);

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
        <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="settings/privacy" options={{ title: "What left your device" }} />
        {/* No header and no back: there is nowhere to go until you are in. */}
        <Stack.Screen name="sign-in" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="auth/complete" options={{ title: "Verify your email", gestureEnabled: false }} />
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
