import { Hono } from "hono";
import { z } from "zod";
import { setCookie, deleteCookie, getCookie } from "hono/cookie";
import { getConnInfo } from "@hono/node-server/conninfo";
import { CODE_SENT_MESSAGE, CODE_TTL_MINUTES, LOCAL_ADMIN_UID, PasswordSchema, RegisterUserSchema,
  looksLikeCode, looksLikeEmail, normaliseEmail } from "@wibez/core";
import { sql } from "../db";
import { HttpError, badRequest, conflict, notFound, ok, unauthorized } from "../http";
import { requireAuth } from "../middleware/auth";
import { devAuthAllowed, isProduction } from "../env";
import { mailer, signInMail } from "../services/mailer";
import { verifiedFirebaseEmail } from "../services/firebase-email";
import { hashPassword, verifyPassword } from "../services/password";
import { WRONG_CODE_MESSAGE, admitLogin, checkCode, consumeTicket, createSession,
  issueCode, issueSignupTicket, readTicket, revokeAllSessions, revokeSession } from "../services/auth-session";

export const authRoutes = new Hono();
export const SESSION_COOKIE = "wibez_session";
function setSessionCookie(c: Parameters<typeof setCookie>[0], token: string, expires: Date) {
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: isProduction(),
    sameSite: "Lax", path: "/", expires });
}
// Only trust forwarding headers behind an explicitly configured trusted proxy.
function callerIp(c: Parameters<typeof getConnInfo>[0]): string | null {
  if (process.env.TRUST_PROXY === "true") {
    const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded.slice(0, 45);
  }
  try { return getConnInfo(c).remote.address?.slice(0, 45) ?? null; } catch { return null; }
}
const CodeRequest = z.object({ email: z.string().min(3).max(320),
  purpose: z.enum(["registration", "recovery"]).default("registration") });
const invalidTicket = () => unauthorized("Verification expired or already used. Request a new email link.");
const invalidLogin = () => new HttpError(401, "invalid_credentials", "Email or password is incorrect. You can reset your password by email.");

authRoutes.post("/otp/request", async c => {
  const parsed = CodeRequest.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success || !looksLikeEmail(parsed.data.email))
    throw badRequest("invalid_email", "That does not look like an email address");
  const email = normaliseEmail(parsed.data.email);
  const code = await issueCode(email, callerIp(c), new Date(), parsed.data.purpose);
  try { await mailer().send(signInMail(email, code, CODE_TTL_MINUTES, parsed.data.purpose)); }
  catch {
    console.error("[auth] could not deliver verification email");
    throw new HttpError(502, "mail_failed", "We could not send that email. Try again shortly.");
  }
  return ok(c, { sent: true, message: CODE_SENT_MESSAGE });
});

authRoutes.post("/otp/verify", async c => {
  const parsed = CodeRequest.extend({ code: z.string().max(12) })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success || !looksLikeEmail(parsed.data.email) || !looksLikeCode(parsed.data.code))
    throw badRequest("invalid_body", WRONG_CODE_MESSAGE);
  const { purpose } = parsed.data;
  const email = normaliseEmail(parsed.data.email);
  const proof = await checkCode(email, parsed.data.code.trim(), new Date(), purpose);
  if (!proof.ok) throw unauthorized(WRONG_CODE_MESSAGE);
  // Proof of mailbox access never directly grants a session, even for existing users.
  const ticket = issueSignupTicket(email, new Date(), purpose, proof.issued_at);
  return purpose === "registration"
    ? ok(c, { registration_required: true, email, signup_ticket: ticket, message: "Email verified. Choose your name and password." })
    : ok(c, { recovery_required: true, email, recovery_ticket: ticket, message: "Email verified. Choose a new password." });
});

/** Firebase email-link sign-in proves mailbox access before WIBEZ issues a one-use ticket. */
authRoutes.post("/firebase/verify", async c => {
  const parsed = z.object({ id_token: z.string().min(20).max(8192),
    purpose: z.enum(["registration", "recovery"]) })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "Invalid verification request");
  const proof = await verifiedFirebaseEmail(parsed.data.id_token);
  const ticket = issueSignupTicket(proof.email, new Date(), parsed.data.purpose, proof.issued);
  return parsed.data.purpose === "registration"
    ? ok(c, { registration_required: true, email: proof.email, signup_ticket: ticket,
      message: "Email verified. Choose your name and password." })
    : ok(c, { recovery_required: true, email: proof.email, recovery_ticket: ticket,
      message: "Email verified. Choose a new password." });
});

authRoutes.post("/login", async c => {
  const parsed = z.object({ email: z.string().min(3).max(320), password: z.string().min(1).max(128) })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success || !looksLikeEmail(parsed.data.email)) throw invalidLogin();
  const email = normaliseEmail(parsed.data.email);
  await admitLogin(email, callerIp(c));
  const [found] = await sql`SELECT id, password_hash, firebase_uid FROM users WHERE lower(email) = ${email} AND deleted_at IS NULL`;
  if (found?.firebase_uid === LOCAL_ADMIN_UID && !devAuthAllowed()) throw invalidLogin();
  const valid = await verifyPassword(parsed.data.password, found?.password_hash as string | null ?? null);
  if (!valid || !found) throw invalidLogin();
  const result = await sql.begin(async tx => {
    // A simultaneous reset must either revoke this session or prevent its creation.
    const [user] = await tx`SELECT id, display_name, avatar_url, role, password_hash FROM users
      WHERE id = ${found.id} AND deleted_at IS NULL FOR UPDATE`;
    if (!user || user.password_hash !== found.password_hash) throw invalidLogin();
    const session = await createSession(user.id as string, c.req.header("user-agent") ?? null, new Date(), tx);
    const { password_hash: _, ...publicUser } = user;
    return { session, user: publicUser };
  });
  setSessionCookie(c, result.session.token, result.session.expires_at);
  return ok(c, { user: result.user, token: result.session.token, expires_at: result.session.expires_at.toISOString() });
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


authRoutes.post("/register", async c => {
  const parsed = RegisterUserSchema.extend({ signup_ticket: z.string().min(1).max(2048) })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", parsed.error.issues.map(i => i.message).join("; "));
  const ticket = readTicket(parsed.data.signup_ticket, "registration");
  if (!ticket) throw invalidTicket();
  const passwordHash = await hashPassword(parsed.data.password);
  let result;
  try {
    result = await sql.begin(async tx => {
      await consumeTicket(tx, parsed.data.signup_ticket);
      const [user] = await tx`INSERT INTO users(display_name, email, password_hash, password_changed_at, email_verified_at)
        VALUES (${parsed.data.display_name}, ${ticket.email}, ${passwordHash}, clock_timestamp(), clock_timestamp())
        RETURNING id, display_name, avatar_url, role, created_at, deleted_at, email, dob, phone`;
      await tx`INSERT INTO profiles(user_id) VALUES (${user!.id})`;
      await tx`INSERT INTO wibez_scores(user_id) VALUES (${user!.id})`;
      const session = await createSession(user!.id as string, c.req.header("user-agent") ?? null, new Date(), tx);
      return { user: user!, session };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505")
      throw conflict("registration_unavailable", "Could not create this account. Try signing in or resetting your password.");
    throw error;
  }
  setSessionCookie(c, result.session.token, result.session.expires_at);
  return ok(c, { user: result.user, token: result.session.token, expires_at: result.session.expires_at.toISOString() }, 201);
});

authRoutes.post("/password/reset", async c => {
  const parsed = z.object({ recovery_ticket: z.string().min(1).max(2048), password: PasswordSchema })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", parsed.error.issues.map(i => i.message).join("; "));
  const ticket = readTicket(parsed.data.recovery_ticket, "recovery");
  if (!ticket) throw invalidTicket();
  const passwordHash = await hashPassword(parsed.data.password);
  await sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`otp:email:${ticket.email}`}, 0))`;
    await consumeTicket(tx, parsed.data.recovery_ticket);
    const [user] = await tx`SELECT id, password_changed_at FROM users
      WHERE lower(email) = ${ticket.email} AND deleted_at IS NULL FOR UPDATE`;
    if (user) {
      if (user.password_changed_at && new Date(user.password_changed_at).getTime() > ticket.issued) throw invalidTicket();
      await tx`UPDATE users SET password_hash = ${passwordHash}, password_changed_at = clock_timestamp(), email_verified_at = clock_timestamp() WHERE id = ${user.id}`;
      await tx`UPDATE sessions SET revoked_at = NOW() WHERE user_id = ${user.id} AND revoked_at IS NULL`;
      await tx`UPDATE auth_codes SET consumed_at = NOW() WHERE email = ${ticket.email}
        AND purpose = 'recovery' AND consumed_at IS NULL`;
    }
    // Unknown mailboxes receive the same response, without creating an account.
  });
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return ok(c, { reset: true, message: "If an account exists, its password has been updated. Sign in with your new password." });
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
           (u.firebase_uid = ${LOCAL_ADMIN_UID}) IS TRUE AS local_admin,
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
