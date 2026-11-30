import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, devAuthAllowed, type WibezClient } from "@wibez/core";
import { readStoredSession, writeStoredSession, clearStoredSession } from "./session-storage";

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
let sessionTokenValue: string | null = null;

let restoration: Promise<void> | null = null;
export function loadSession(): Promise<void> {
  return restoration ??= restoreSession();
}

async function restoreSession(): Promise<void> {
  // The real session first: an email-OTP token outranks the dev switcher, so a
  // signed-in build behaves like production even with the flag left on.
  sessionTokenValue = await readStoredSession().catch(() => null);

  if (!DEV_AUTH_ENABLED) return;
  const stored = await AsyncStorage.getItem(DEV_USER_KEY).catch(() => null);
  if (stored) devUserId = stored;
}

/** Stored after a code is verified, and cleared on sign-out. */
export async function setSessionToken(token: string | null): Promise<void> {
  if (token) await writeStoredSession(token);
  else await clearStoredSession();
  sessionTokenValue = token;
  announce();
}

export const currentSessionToken = () => sessionTokenValue;

/**
 * Anything that needs to re-render when the identity changes.
 *
 * The session lives in module state rather than React state because the API
 * client reads it on every request, long before any component mounts. This is
 * the bridge back: the auth gate subscribes, so signing out — or a session
 * expiring mid-use — moves the app to the sign-in screen instead of leaving it
 * on a screen full of failed requests.
 */
type Listener = () => void;
const listeners = new Set<Listener>();

export function onSessionChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const announce = () => listeners.forEach((fn) => fn());

export async function setDevUser(id: string | null): Promise<void> {
  if (!DEV_AUTH_ENABLED) return;
  devUserId = id;
  if (id) await AsyncStorage.setItem(DEV_USER_KEY, id);
  else await AsyncStorage.removeItem(DEV_USER_KEY);

  /**
   * Becoming somebody else means stopping being yourself.
   *
   * The API client sends a session token in preference to the dev header, so a
   * live session outranked the switcher and picking a different person silently
   * did nothing — you stayed who you were. The session belongs to the identity
   * you are leaving, so it goes with it.
   */
  if (id && sessionTokenValue) {
    sessionTokenValue = null;
    await clearStoredSession().catch(() => {});
  }
  announce();
}

export const currentDevUser = () => (DEV_AUTH_ENABLED ? devUserId : null);

/** Set once Firebase phone auth lands; it takes precedence over the dev path. */
export function setFirebaseToken(token: string | null) {
  firebaseToken = token;
}

export const api: WibezClient = createClient({
  baseUrl: BASE_URL,
  // Deep-linked screens mount with the navigator, before storage has resolved.
  // Their first request must wait for the same restoration as the root gate.
  getSessionToken: async () => { await loadSession(); return sessionTokenValue; },
  getToken: () => firebaseToken,
  get devUserId() {
    return currentDevUser();
  },
  /**
   * The API has told us this identity is finished — expired, revoked, or the
   * account deleted. Drop it locally so the gate moves to sign-in rather than
   * every screen showing the same unfixable error.
   */
  onUnauthorized: () => {
    if (!sessionTokenValue && !firebaseToken && !currentDevUser()) return;
    sessionTokenValue = null;
    firebaseToken = null;
    // The saved dev user too. It is an identity like any other, and it goes
    // stale the same way — a reseed or `db:reset` deletes the account it names.
    // Leaving it meant the gate still counted you as signed in, so a dead id
    // produced "No account for this identity" on every screen with a Try again
    // button that could never work, and no road back to sign-in.
    devUserId = null;
    void clearStoredSession().catch(() => {});
    void AsyncStorage.removeItem(DEV_USER_KEY).catch(() => {});
    announce();
  },
} as Parameters<typeof createClient>[0]);

export const isSignedIn = () =>
  Boolean(sessionTokenValue || firebaseToken || currentDevUser());

/** Signs out here and revokes the token server-side — a deleted token is not enough. */
export async function signOut(): Promise<void> {
  const removePush = import("./push-notifications").then(module => module.removePushRegistration()).catch(() => {});
  await Promise.race([removePush, new Promise<void>(resolve => setTimeout(resolve, 3000))]);
  if (sessionTokenValue) await api.logout().catch(() => {});
  firebaseToken = null;
  await setSessionToken(null);
  await setDevUser(null);
}
