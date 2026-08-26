import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, devAuthAllowed, type WibezClient } from "@wibez/core";

const BASE_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:3001";

/**
 * Dev-only account switching — CLAUDE.md rule 11.
 *
 * Gated on `__DEV__` *and* `EXPO_PUBLIC_ALLOW_DEV_AUTH`, and the API applies the
 * same two-part check on its side, so a build with the flag left on still
 * cannot use it against a production API. Firebase phone auth replaces this
 * path entirely; see `docs/ROADMAP.md` Sprint 1.
 */
export const DEV_AUTH_ENABLED = devAuthAllowed({
  isDevBuild: __DEV__,
  flag: process.env.EXPO_PUBLIC_ALLOW_DEV_AUTH,
});

const DEV_USER_KEY = "wibez.dev_user_id";

let devUserId: string | null = process.env.EXPO_PUBLIC_DEV_USER_ID ?? null;
let firebaseToken: string | null = null;

export async function loadSession(): Promise<void> {
  if (!DEV_AUTH_ENABLED) return;
  const stored = await AsyncStorage.getItem(DEV_USER_KEY).catch(() => null);
  if (stored) devUserId = stored;
}

export async function setDevUser(id: string | null): Promise<void> {
  if (!DEV_AUTH_ENABLED) return;
  devUserId = id;
  if (id) await AsyncStorage.setItem(DEV_USER_KEY, id);
  else await AsyncStorage.removeItem(DEV_USER_KEY);
}

export const currentDevUser = () => (DEV_AUTH_ENABLED ? devUserId : null);

/** Set once Firebase phone auth lands; it takes precedence over the dev path. */
export function setFirebaseToken(token: string | null) {
  firebaseToken = token;
}

export const api: WibezClient = createClient({
  baseUrl: BASE_URL,
  getToken: () => firebaseToken,
  get devUserId() {
    return currentDevUser();
  },
} as Parameters<typeof createClient>[0]);

export const isSignedIn = () => Boolean(firebaseToken || currentDevUser());
