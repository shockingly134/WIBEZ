import { Hono } from "hono";
import { z } from "zod";
import { setCookie, deleteCookie, getCookie } from "hono/cookie";
import {
  CODE_SENT_MESSAGE, CODE_TTL_MINUTES, MINIMUM_AGE, RegisterUserSchema,
  isAdult, looksLikeCode, looksLikeEmail, normaliseEmail,
} from "@wibez/core";
import { sql } from "../db";
import { HttpError, badRequest, conflict, forbidden, notFound, ok, unauthorized } from "../http";
import { resolveFirebaseUid, requireAuth } from "../middleware/auth";
import { devAuthAllowed, isProduction } from "../env";
import { mailer, signInMail } from "../services/mailer";
import {
  WRONG_CODE_MESSAGE, checkCode, createSession, issueCode, issueSignupTicket,
  rateLimitMessage, readSignupTicket, revokeAllSessions, revokeSession, withinRateLimit,
} from "../services/auth-session";

export const authRoutes = new Hono();

/** The browser's half of a session. The mobile app uses the token directly. */
export const SESSION_COOKIE = "wibez_session";

/**
 * `SameSite=Lax` rather than `Strict`: the console is reached by following a
 * link often enough that Strict would log people out for no security gain here,
 * and no state-changing request in this API is a plain top-level GET.
 *
 * `Secure` follows NODE_ENV, because a Secure cookie is simply dropped over
 * plain HTTP and local development has no TLS.
 */
function setSessionCookie(c: Parameters<typeof setCookie>[0], token: string, expires: Date) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "Lax",
    path: "/",
    expires,
  });
}

/** Behind a proxy this is the only honest source; direct, it is the socket. */
const callerIp = (c: { req: { header: (n: string) => string | undefined } }) =>
  c.req.header("x-forwarded-for")?.split(",")[0]?.trim()
  ?? c.req.header("x-real-ip")?.trim()
  ?? null;

/* ── email one-time codes ─────────────────────────────────────────────────── */

/**
 * Ask for a code.
 *
 * Answers identically whether or not the address has an account. A sign-in form
 * that says "no account with that email" is a way to find out who has one, and
 * this one is public.
 *
 * The code is generated, hashed and emailed; it is never returned, and the only
 * place the plaintext exists outside the email is the development mailer, which
 * refuses to run in production.
 */
authRoutes.post("/otp/request", async (c) => {
  const parsed = z.object({ email: z.string().min(3).max(320) })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success || !looksLikeEmail(parsed.data.email)) {
    throw badRequest("invalid_email", "That does not look like an email address");
  }

  const email = normaliseEmail(parsed.data.email);
  const ip = callerIp(c);

  const limit = await withinRateLimit(email, ip);
  if (!limit.allowed) {
    throw new HttpError(429, "rate_limited", rateLimitMessage(limit.reason!));
  }

  const code = await issueCode(email, ip);
  try {
    await mailer().send(signInMail(email, code, CODE_TTL_MINUTES));
  } catch (err) {
    console.error("[auth] could not send the sign-in code", err);
    throw new HttpError(502, "mail_failed", "We could not send that email. Try again shortly.");
  }

  return ok(c, { sent: true, message: CODE_SENT_MESSAGE });
});

/**
 * Hand back the code.
 *
 * An address nobody has used yet does not become an account here. It gets
 * `registration_required` and a short-lived session that can do exactly one
 * thing: call `/auth/register`. Creating the account at this point would mean
 * creating it without a date of birth, and the 18+ check is not optional in any
 * environment — CLAUDE.md rule 10.
 */
authRoutes.post("/otp/verify", async (c) => {
  const parsed = z.object({
    email: z.string().min(3).max(320),
    code:  z.string().min(4).max(12),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success || !looksLikeEmail(parsed.data.email) || !looksLikeCode(parsed.data.code)) {
    throw badRequest("invalid_body", WRONG_CODE_MESSAGE);
  }

  const email = normaliseEmail(parsed.data.email);
  const result = await checkCode(email, parsed.data.code.trim());
  // One message for every failure. See `checkCode`.
  if (!result.ok) throw unauthorized(WRONG_CODE_MESSAGE);

  const [user] = await sql`
    SELECT id, display_name, avatar_url, role
    FROM users WHERE lower(email) = ${email} AND deleted_at IS NULL`;

  if (!user) {
    // Nothing is created here. The caller has proved they own the address and
    // that is all — they come back to /auth/register with a name and a date of
    // birth, because an account created now would have no birthday to check.
    return ok(c, {
      registration_required: true,
      email,
      signup_ticket: issueSignupTicket(email),
      message: "Almost there — we need a name and your date of birth.",
    });
  }

  const session = await createSession(user.id as string, c.req.header("user-agent") ?? null);
  setSessionCookie(c, session.token, session.expires_at);

  return ok(c, {
    registration_required: false,
    token: session.token,
    expires_at: session.expires_at.toISOString(),
    user,
  });
});

authRoutes.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE)
    ?? c.req.header("authorization")?.replace(/^Session /i, "");
  if (token) await revokeSession(token);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return ok(c, { signed_out: true });
});

/** Everywhere — a lost phone, or a session list that looks wrong. */
authRoutes.post("/logout-everywhere", requireAuth, async (c) => {
  const actor = c.get("actor");
  return ok(c, { revoked: await revokeAllSessions(actor.id) });
});

authRoutes.get("/sessions", requireAuth, async (c) => {
  const actor = c.get("actor");
  const rows = await sql`
    SELECT id, user_agent, created_at, last_seen_at, expires_at
    FROM sessions
    WHERE user_id = ${actor.id} AND revoked_at IS NULL AND expires_at > NOW()
    ORDER BY last_seen_at DESC`;
  return ok(c, rows);
});

/**
 * Creates the Postgres user behind an already-authenticated Firebase identity.
 *
 * The 18+ check runs here, server-side, on every environment including dev —
 * CLAUDE.md rule 10. The client's own claim about its age is never trusted.
 */
authRoutes.post("/register", async (c) => {
  const body = await c.req.json().catch(() => ({}));

  const parsed = RegisterUserSchema.extend({
    /** From `/auth/otp/verify`. Proves the address, carries no privileges. */
    signup_ticket: z.string().max(400).optional(),
  }).safeParse(body);
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;

  /**
   * Two ways in, and both have to prove the identity before anything is
   * written: a Firebase token, or a signup ticket from a verified email code.
   */
  const uid = await resolveFirebaseUid(c);
  const ticketEmail = b.signup_ticket ? readSignupTicket(b.signup_ticket) : null;

  if (!uid && !ticketEmail) {
    throw unauthorized("Verify your email or sign in with Firebase before registering");
  }

  // The 18+ check runs here, server-side, in every environment — rule 10. The
  // client's own claim about its age is never trusted, and there is no path to
  // an account that skips this line.
  if (!isAdult(b.dob)) {
    throw forbidden("under_age", `You must be ${MINIMUM_AGE} or older to use WIBEZ.`);
  }

  const email = ticketEmail ?? (b.email ? normaliseEmail(b.email) : null);

  if (uid) {
    const [existing] = await sql`SELECT id FROM users WHERE firebase_uid = ${uid}`;
    if (existing) throw conflict("already_registered", "This identity already has an account");
  }
  if (email) {
    const [existing] = await sql`
      SELECT id FROM users WHERE lower(email) = ${email} AND deleted_at IS NULL`;
    if (existing) throw conflict("already_registered", "That address already has an account");
  }

  const [user] = await sql`
    INSERT INTO users (firebase_uid, display_name, dob, phone, email)
    VALUES (${uid}, ${b.display_name}, ${b.dob}, ${b.phone ?? null}, ${email})
    RETURNING id, display_name, avatar_url, role, created_at, deleted_at`;

  await sql`INSERT INTO profiles (user_id) VALUES (${user!.id})`;
  await sql`INSERT INTO wibez_scores (user_id) VALUES (${user!.id})`;

  // Registering signs you in. Making somebody ask for a second code straight
  // after proving the same address would be ceremony, not security.
  if (ticketEmail) {
    const session = await createSession(user!.id as string, c.req.header("user-agent") ?? null);
    setSessionCookie(c, session.token, session.expires_at);
    return ok(c, {
      user,
      token: session.token,
      expires_at: session.expires_at.toISOString(),
    }, 201);
  }

  return ok(c, user, 201);
});

/**
 * The seeded accounts, for the development account switcher — CLAUDE.md rule 11.
 *
 * Gated on `devAuthAllowed()`, which needs both the env flag and a
 * non-production NODE_ENV, and answers 404 rather than 403 when it is off: a
 * route that exists only in development should not advertise itself in a
 * deployment. `apps/api/src/__tests__/dev-auth.test.ts` proves the gate.
 *
 * Unauthenticated on purpose — you use it to pick who to become, which is
 * before you are anybody. That is only acceptable because it cannot exist
 * outside development, and it returns no credential: `x-dev-user-id` is
 * separately gated on the same flag.
 */
authRoutes.get("/dev/users", async (c) => {
  if (!devAuthAllowed()) throw notFound("not_found", "No such route");

  const rows = await sql`
    SELECT u.id, u.display_name, u.email, u.role, u.avatar_url,
           coalesce(w.score, 60) AS wibez_score,
           (SELECT count(*)::int FROM group_members m
             WHERE m.user_id = u.id AND m.left_at IS NULL) AS group_count
    FROM users u
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    WHERE u.deleted_at IS NULL
    ORDER BY u.role DESC, group_count DESC, u.created_at
    LIMIT 60`;
  return ok(c, rows);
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
