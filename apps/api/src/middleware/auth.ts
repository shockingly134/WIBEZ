import type { Context, MiddlewareHandler } from "hono";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getCookie } from "hono/cookie";
import { LOCAL_ADMIN_UID } from "@wibez/core";
import { sql } from "../db";
import { env, devAuthAllowed, firebaseConfigured } from "../env";
import { forbidden, unauthorized } from "../http";
import { userForSession } from "../services/auth-session";

/** Kept here as well as in `routes/auth.ts` so the two cannot drift apart. */
export const SESSION_COOKIE = "wibez_session";

/**
 * A session token, from the browser's cookie or the mobile app's header.
 *
 * `Authorization: Session <token>` rather than `Bearer`, so a session token and
 * a Firebase ID token can never be mistaken for each other — they are verified
 * completely differently and silently trying one as the other is how an auth
 * bug hides.
 */
function sessionToken(c: Context): string | null {
  const header = c.req.header("authorization");
  if (header?.toLowerCase().startsWith("session ")) return header.slice(8).trim();
  return getCookie(c, SESSION_COOKIE) ?? null;
}

export type Actor = {
  id: string;
  firebase_uid: string;
  role: "member" | "admin";
  display_name: string;
};

declare module "hono" {
  interface ContextVariableMap {
    actor: Actor;
  }
}

function firebaseAuth() {
  if (getApps().length === 0) {
    initializeApp({
      credential: cert({
        projectId: env.FIREBASE_PROJECT_ID,
        clientEmail: env.FIREBASE_CLIENT_EMAIL,
        privateKey: env.FIREBASE_PRIVATE_KEY,
      }),
    });
  }
  return getAuth();
}

/** Resolves the caller's Firebase uid, or null when unauthenticated. */
export async function resolveFirebaseUid(c: Context): Promise<string | null> {
  const header = c.req.header("authorization");
  if (header?.startsWith("Bearer ")) {
    if (!firebaseConfigured()) throw unauthorized("Firebase is not configured on this server");
    const decoded = await firebaseAuth().verifyIdToken(header.slice(7)).catch(() => null);
    if (!decoded) throw unauthorized("Invalid or expired token");
    return decoded.uid;
  }
  return null;
}

/**
 * Attaches the calling user to the context, or 401s.
 *
 * The `x-dev-user-id` path exists only for the seeded account switcher and is
 * gated on `devAuthAllowed()` — both the env flag and a non-production
 * NODE_ENV. It never reads a role from the client; the role always comes from
 * the `users` row.
 */
export const requireAuth: MiddlewareHandler = async (c, next) => {
  // Several routers are mounted at "/" with their own `use("*", requireAuth)`,
  // so this can run more than once per request. `actor` is a server-side
  // context variable that only this function sets, after the lookup below —
  // nothing in the request can pre-set it — so a second run can reuse it.
  if (c.get("actor")) return next();

  const devUserId = c.req.header("x-dev-user-id");
  const token = sessionToken(c);
  let row: Record<string, unknown> | undefined;

  if (devUserId) {
    if (!devAuthAllowed()) throw forbidden("dev_auth_disabled", "Dev authentication is disabled");
    [row] = await sql`
      SELECT id, firebase_uid, role, display_name FROM users
      WHERE id = ${devUserId}::uuid AND deleted_at IS NULL`;
  } else if (token) {
    // The ordinary path: an email-OTP session. The role always comes from the
    // row, never from anything the client sent.
    row = (await userForSession(token)) ?? undefined;
    if (!row) throw unauthorized("Your session has expired. Sign in again.");
  } else {
    const uid = await resolveFirebaseUid(c);
    if (!uid) throw unauthorized();
    [row] = await sql`
      SELECT id, firebase_uid, role, display_name FROM users
      WHERE firebase_uid = ${uid} AND deleted_at IS NULL`;
  }

  if (!row) throw unauthorized("No account for this identity");
  if (row.firebase_uid === LOCAL_ADMIN_UID && !devAuthAllowed())
    throw unauthorized("Local test accounts are disabled");

  c.set("actor", row as unknown as Actor);
  await next();
};

/**
 * Admin console gate — CLAUDE.md rule 9. Checked server-side on every request;
 * routing never protects the console on its own.
 */
export const requireAdmin: MiddlewareHandler = async (c, next) => {
  const actor = c.get("actor");
  if (!actor) throw unauthorized();
  if (actor.role !== "admin") throw forbidden("admin_required", "Admin access required");
  await next();
};
