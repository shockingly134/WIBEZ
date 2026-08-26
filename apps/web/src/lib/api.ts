import { createClient } from "@wibez/core";

const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

/** Unauthenticated — for the public invite preview. */
export const publicApi = createClient({ baseUrl, fetch });

/**
 * The feed's server-rendered pages exist for organic reach: a link shared
 * outside the app has to render for someone who has never signed in. They read
 * through a seeded viewer locally; a deployment reads them as a service account
 * scoped to public posts only.
 */
export function feedApi() {
  return createClient({
    baseUrl,
    devUserId: process.env.FEED_DEV_USER_ID ?? process.env.ADMIN_DEV_USER_ID ?? null,
    fetch,
  });
}

/**
 * The console's server-side client.
 *
 * `ADMIN_DEV_USER_ID` is a local-development convenience and only works while
 * the API also has `ALLOW_DEV_AUTH=true` and is not in production. In a real
 * deployment this is replaced by the signed-in admin's Firebase ID token; the
 * API checks `users.role = 'admin'` server-side either way, so this can never
 * be the only thing standing between a visitor and the console.
 */
export function adminApi() {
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
