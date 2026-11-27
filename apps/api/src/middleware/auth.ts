import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { LOCAL_ADMIN_UID } from "@wibez/core";
import { sql } from "../db";
import { devAuthAllowed } from "../env";
import { verifyFirebaseIdentity, userForFirebaseIdentity } from "../services/firebase-identity";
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
export function sessionToken(c: Context): string | null {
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

/** Resolves only fully verified Firebase identities; no email-less/anonymous sign-in. */
export async function resolveFirebaseUid(c: Context): Promise<string | null> {
  const header = c.req.header("authorization");
  if (!header?.toLowerCase().startsWith("bearer ")) return null;
  return (await verifyFirebaseIdentity(header.slice(7).trim())).uid;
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
  const authorization = c.req.header("authorization");
  const bearer = authorization?.toLowerCase().startsWith("bearer ");
  const token = sessionToken(c);
  let row: Record<string, unknown> | undefined;

  if (devUserId) {
    if (!devAuthAllowed()) throw forbidden("dev_auth_disabled", "Dev authentication is disabled");
    [row] = await sql`
      SELECT id, firebase_uid, role, display_name FROM users
      WHERE id = ${devUserId}::uuid AND deleted_at IS NULL`;
  } else if (bearer) {
    const identity = await verifyFirebaseIdentity(authorization!.slice(7).trim());
    row = await userForFirebaseIdentity(identity);
  } else if (token) {
    // Legacy WIBEZ session compatibility. The role always comes from the
    // row, never from anything the client sent.
    row = (await userForSession(token)) ?? undefined;
    if (!row) throw unauthorized("Your session has expired. Sign in again.");
  } else {
    throw unauthorized();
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
