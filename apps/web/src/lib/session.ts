import { cookies } from "next/headers";
import { createClient } from "@wibez/core";

const baseUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";

/**
 * The console's session.
 *
 * The cookie is set on *this* origin, not the API's, and the token is forwarded
 * server-side as `Authorization: Session <token>`. That is deliberate: a cookie
 * set by the API on port 3001 would never be sent on a cross-origin request
 * from port 3000 under `SameSite=Lax`, and relaxing it to `None` to make that
 * work would hand the cookie to every site on the internet.
 */
export const SESSION_COOKIE = "wibez_session";

export async function sessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

/** A client that acts as whoever is signed in, or as nobody. */
export async function sessionApi() {
  const token = await sessionToken();
  return createClient({ baseUrl, getSessionToken: () => token, fetch });
}

export type Viewer = {
  id: string;
  display_name: string;
  role: "member" | "admin";
  email: string | null;
  avatar_url: string | null;
};

/**
 * Who is signed in, or null.
 *
 * Asks the API rather than trusting anything in the cookie, so a revoked
 * session stops working immediately rather than at its own expiry.
 */
export async function viewer(): Promise<Viewer | null> {
  const token = await sessionToken();
  if (!token) return null;
  try {
    return await (await sessionApi()).me() as unknown as Viewer;
  } catch {
    return null;
  }
}

/**
 * The console gate on the rendering side.
 *
 * This is convenience, not security: the API checks `users.role = 'admin'` on
 * every single request either way (CLAUDE.md rule 9). What this stops is a
 * signed-in member seeing an empty shell full of error messages.
 */
export async function requireAdminViewer(): Promise<Viewer | null> {
  const v = await viewer();
  return v?.role === "admin" ? v : null;
}
