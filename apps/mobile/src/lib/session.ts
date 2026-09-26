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
const SESSION_KEY = "wibez.session_token";

let devUserId: string | null = process.env.EXPO_PUBLIC_DEV_USER_ID ?? null;
let firebaseToken: string | null = null;
let sessionTokenValue: string | null = null;

export async function loadSession(): Promise<void> {
  // The real session first: an email-OTP token outranks the dev switcher, so a
  // signed-in build behaves like production even with the flag left on.
  sessionTokenValue = await AsyncStorage.getItem(SESSION_KEY).catch(() => null);

  if (!DEV_AUTH_ENABLED) return;
  const stored = await AsyncStorage.getItem(DEV_USER_KEY).catch(() => null);
  if (stored) devUserId = stored;
}

/** Stored after a code is verified, and cleared on sign-out. */
export async function setSessionToken(token: string | null): Promise<void> {
  sessionTokenValue = token;
  if (token) await AsyncStorage.setItem(SESSION_KEY, token);
  else await AsyncStorage.removeItem(SESSION_KEY);
}

export const currentSessionToken = () => sessionTokenValue;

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
  getSessionToken: () => sessionTokenValue,
  getToken: () => firebaseToken,
  get devUserId() {
    return currentDevUser();
  },
} as Parameters<typeof createClient>[0]);

export const isSignedIn = () =>
  Boolean(sessionTokenValue || firebaseToken || currentDevUser());

/** Signs out here and revokes the token server-side — a deleted token is not enough. */
export async function signOut(): Promise<void> {
  if (sessionTokenValue) await api.logout().catch(() => {});
  await setSessionToken(null);
  await setDevUser(null);
}
