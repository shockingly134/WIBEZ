import { Redirect } from "expo-router";
import { isSignedIn } from "@/lib/session";

/**
 * Groups is the home screen — PRODUCT §3 — but only once we know who you are.
 *
 * `loadSession()` has already run in the root layout, so this reads a settled
 * answer rather than racing it.
 */
export default function Index() {
  return <Redirect href={isSignedIn() ? "/(tabs)/groups" : "/sign-in"} />;
}
