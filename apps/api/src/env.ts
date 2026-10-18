import { devAuthAllowed as allowed } from "@wibez/core";
import { loadRootEnv, requireRootEnv } from "@wibez/core/node";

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
  PORT: Number(process.env.PORT ?? 3001),
  get DATABASE_URL() {
    return required("DATABASE_URL");
  },

  FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? "",
  FIREBASE_CLIENT_EMAIL: process.env.FIREBASE_CLIENT_EMAIL ?? "",
  FIREBASE_PRIVATE_KEY: (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n"),

  // Provider credentials are server-only. Do not mirror these into any
  // NEXT_PUBLIC_/EXPO_PUBLIC_ variable or client configuration.
  NEBIUS_API_KEY: process.env.NEBIUS_API_KEY ?? "",
  NEBIUS_MODEL: process.env.NEBIUS_MODEL ?? "nvidia/nemotron-3-super-120b-a12b",
  TAVILY_API_KEY: process.env.TAVILY_API_KEY ?? "",
  LANGCHAIN_API_KEY: process.env.LANGCHAIN_API_KEY ?? "",
  LANGCHAIN_TRACING_V2: process.env.LANGCHAIN_TRACING_V2 === "true",

} as const;

export const isProduction = () => process.env.NODE_ENV === "production";

export const firebaseConfigured = () =>
  Boolean(env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY);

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
 * verification, the 18+ check and the minimum group size, and those gates are
 * enforced in code rather than trusted to whoever flips this.
 */
export function matchmakingEnabled(): boolean {
  return process.env.MATCHMAKING_ENABLED === "true";
}

export function devAuthAllowed(): boolean {
  return allowed({ isDevBuild: !isProduction(), flag: process.env.ALLOW_DEV_AUTH });
}
