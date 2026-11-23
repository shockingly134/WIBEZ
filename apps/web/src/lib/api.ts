import { createClient } from "@wibez/core";
import { sessionToken } from "./session";

const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

/** Unauthenticated — for the public invite preview. */
export const publicApi = createClient({ baseUrl, fetch });

/** Authenticated feed pages use the caller's session; local dev fallback is API-gated. */
export async function feedApi() {
  const token = await sessionToken();
  const devUserId = process.env.FEED_DEV_USER_ID ?? process.env.ADMIN_DEV_USER_ID ?? "";
  return createClient({
    baseUrl,
    getSessionToken: () => token,
    // A real session takes precedence over local example/configuration values.
    devUserId: !token && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(devUserId) ? devUserId : null,
    fetch,
  });
}

/**
 * The console's server-side client.
 *
 * Acts as the **signed-in admin**, not as a shared identity. This used to send
 * `ADMIN_DEV_USER_ID` on every request, which meant the console had no idea who
 * was looking at it — anybody who could open the web app was that admin. The
 * API's `users.role = 'admin'` check was always there, but nothing established
 * who the visitor was for it to check.
 *
 * `ADMIN_DEV_USER_ID` survives as a local convenience only, and only when there
 * is no session and the API still has `ALLOW_DEV_AUTH=true` outside production.
 */
export async function adminApi() {
  const token = await sessionToken();
  if (token) return createClient({ baseUrl, getSessionToken: () => token, fetch });
  return createClient({
    baseUrl,
    devUserId: process.env.ADMIN_DEV_USER_ID ?? null,
    fetch,
  });
}

export const formatCentsSGD = (cents: number) =>
  `S$${(Math.trunc(cents) / 100).toFixed(2)}`;

/** Everything is stored UTC and shown in Singapore time — CLAUDE.md rule 3. */
export const sgTime = (iso: string | Date, opts: Intl.DateTimeFormatOptions = {}) =>
  new Date(iso).toLocaleString("en-SG", {
    timeZone: "Asia/Singapore", day: "numeric", month: "short",
    hour: "numeric", minute: "2-digit", ...opts,
  });
