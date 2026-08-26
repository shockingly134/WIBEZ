import { Hono } from "hono";
import { RegisterUserSchema, isAdult, MINIMUM_AGE } from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, ok, unauthorized } from "../http";
import { resolveFirebaseUid, requireAuth } from "../middleware/auth";

export const authRoutes = new Hono();

/**
 * Creates the Postgres user behind an already-authenticated Firebase identity.
 *
 * The 18+ check runs here, server-side, on every environment including dev —
 * CLAUDE.md rule 10. The client's own claim about its age is never trusted.
 */
authRoutes.post("/register", async (c) => {
  const uid = await resolveFirebaseUid(c);
  if (!uid) throw unauthorized("Sign in with Firebase before registering");

  const parsed = RegisterUserSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const body = parsed.data;

  if (!isAdult(body.dob)) {
    throw forbidden("under_age", `You must be ${MINIMUM_AGE} or older to use WIBEZ.`);
  }

  const [existing] = await sql`SELECT id FROM users WHERE firebase_uid = ${uid}`;
  if (existing) throw conflict("already_registered", "This identity already has an account");

  const [user] = await sql`
    INSERT INTO users (firebase_uid, display_name, dob, phone, email)
    VALUES (${uid}, ${body.display_name}, ${body.dob},
            ${body.phone ?? null}, ${body.email ?? null})
    RETURNING id, display_name, avatar_url, role, created_at, deleted_at`;

  await sql`INSERT INTO profiles (user_id) VALUES (${user!.id})`;
  await sql`INSERT INTO wibez_scores (user_id) VALUES (${user!.id})`;

  return ok(c, user, 201);
});

authRoutes.get("/me", requireAuth, async (c) => {
  const actor = c.get("actor");
  const [user] = await sql`
    SELECT u.id, u.display_name, u.avatar_url, u.role, u.phone, u.email, u.dob,
           u.created_at, u.deleted_at,
           w.score AS wibez_score, w.attended_count, w.no_show_count
    FROM users u
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    WHERE u.id = ${actor.id}`;
  return ok(c, user);
});
