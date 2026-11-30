import { devAuthAllowed as allowed } from "@wibez/core";
import { loadRootEnv, requireRootEnv } from "@wibez/core/node";
import { adminConfigurationReady } from "./services/firebase-admin-options";

loadRootEnv();

function required(name: string): string {
  const v = process.env[name];
  // Says which file is missing and how to make one, rather than naming a
  // variable and leaving you to work out where it was supposed to come from.
  if (!v) requireRootEnv(name);
  return process.env[name]!;
}

export const env = {
  get NODE_ENV() {
    return process.env.NODE_ENV ?? "development";
  },
  /**
   * 3001, unless something deliberately says otherwise.
   *
   * `PORT` is deliberately NOT in turbo's `globalEnv`: tools that launch a dev
   * server set it for their own server, and when it reached this task the API
   * bound to 3000 and took the port Next needed, which then failed to start
   * with EADDRINUSE. A deployment sets it on the process directly, where turbo
   * is not involved.
   */
  PORT: Number(process.env.PORT ?? 3001),
  get DATABASE_URL() {
    return required("DATABASE_URL");
  },

  FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? "",
  FIREBASE_AUTH_CREDENTIAL_MODE: process.env.FIREBASE_AUTH_CREDENTIAL_MODE ?? "certificate",
  FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL ?? "",
  FIREBASE_PRIVATE_KEY: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),

} as const;

export const isProduction = () => process.env.NODE_ENV === "production";

export const firebaseConfigured = () =>
  adminConfigurationReady({ projectId: env.FIREBASE_PROJECT_ID, mode: env.FIREBASE_AUTH_CREDENTIAL_MODE,
    clientEmail: env.FIREBASE_CLIENT_EMAIL, privateKey: env.FIREBASE_PRIVATE_KEY });

/**
 * Lets a request name its own user with `x-dev-user-id`, for the seeded account
 * switcher — CLAUDE.md rule 11.
 *
 * Requires BOTH the exact flag value and a non-production NODE_ENV, so setting
 * the flag in a production environment by accident still fails closed. Read
 * from `process.env` at call time, never captured at import, so a late
 * environment change cannot leave a stale `true` behind.
 * `apps/api/src/__tests__/dev-auth.test.ts` proves every case.
 */
/**
 * Matchmaking is v0.2 and PRODUCT §8 makes the safety layer a hard precondition,
 * so it is off unless someone turns it on deliberately.
 *
 * Unlike dev auth this is allowed in production — it is a launch switch, not a
 * development shortcut — but every request behind it is still gated on phone
 * verification and the minimum group size, and those gates are
 * enforced in code rather than trusted to whoever flips this.
 */
export function matchmakingEnabled(): boolean {
  return process.env.MATCHMAKING_ENABLED === "true";
}

/**
 * Private planning limits (halal, budget, travel, ...). Nothing reads them yet:
 * the planning solver is not wired to any route. Collecting sensitive personal
 * data before something uses it is not acceptable by default, so the three
 * `/groups/:id/planning-constraints/me` routes refuse unless this is "true".
 * Allowed in production; it is a launch switch, not a development shortcut.
 */
export function planningLimitsEnabled(): boolean {
  return process.env.PLANNING_LIMITS_ENABLED === "true";
}

/**
 * "Ask W for options" (docs/PLAN-SUGGESTIONS.md). Off unless exactly "true":
 * it sends a member's description to a web-search provider and a model.
 * Allowed in production; a launch switch, read at call time.
 */
export function planSuggestionsEnabled(): boolean {
  return process.env.PLAN_SUGGESTIONS_ENABLED === "true";
}

/** The search key is server-side only and never logged. */
export function searchConfigured(): boolean {
  return searchFixturesEnabled() || Boolean(process.env.TAVILY_API_KEY);
}

/** Suggestion runs (first runs and refinements) per group per Singapore day. */
export function planSuggestionsGroupDailyCap(): number {
  const n = Number(process.env.PLAN_SUGGESTIONS_GROUP_DAILY_CAP ?? 10);
  return Number.isInteger(n) && n >= 0 ? n : 10;
}

export function devAuthAllowed(): boolean {
  return allowed({ isDevBuild: !isProduction(), flag: process.env.ALLOW_DEV_AUTH });
}

/** Explicit local-only search fixtures; never inferred from missing provider keys. */
export function searchFixturesEnabled(): boolean {
  return ["development", "test"].includes(process.env.NODE_ENV ?? "")
    && process.env.ALLOW_DEV_AUTH === "true"
    && process.env.SEARCH_FIXTURES_ENABLED === "true";
}
