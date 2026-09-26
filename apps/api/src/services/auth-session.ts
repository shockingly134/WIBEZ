import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import {
  CODE_LENGTH,
  IP_WINDOW_MINUTES,
  MAX_ATTEMPTS,
  MAX_REQUESTS_PER_IP,
  MAX_REQUESTS_PER_WINDOW,
  REQUEST_WINDOW_MINUTES,
  codeExpiresAt,
  codeRejection,
  ipWindowStart,
  requestWindowStart,
  sessionExpiresAt,
} from "@wibez/core";
import { sql } from "../db";
import { isProduction } from "../env";

/**
 * One-time codes and sessions — the part that needs a CSPRNG and a database.
 *
 * The policy is in `packages/core/src/auth-otp.ts` and is pure; this file does
 * the three things that cannot be: generate real randomness, hash it, and talk
 * to Postgres.
 */

/**
 * The pepper for code hashes.
 *
 * Without it, a stolen `auth_codes` table is a list of live codes: six digits
 * is a million possibilities and a plain SHA-256 of each is a second's work.
 * With it, the rows are useless without the server secret too.
 *
 * Production must set it. Development falls back to a fixed string so the app
 * runs out of the box, and that fallback is exactly why it must not ship.
 */
function authSecret(): string {
  const secret = process.env.AUTH_SECRET?.trim();
  if (secret) return secret;
  if (isProduction()) {
    throw new Error("AUTH_SECRET is required in production — it peppers every sign-in code.");
  }
  return "wibez-development-secret-not-for-production";
}

const hmac = (value: string) =>
  createHmac("sha256", authSecret()).update(value).digest("hex");

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** `randomInt` is rejection-sampled, so every code is equally likely. */
export function generateCode(): string {
  return String(randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, "0");
}

export type RateLimit = { allowed: boolean; reason?: "email" | "ip" };

/**
 * Two windows, because they stop different things.
 *
 * Per address stops somebody being mail-bombed by a stranger typing their
 * address into the form. Per IP stops one actor harvesting codes for many
 * addresses at once.
 */
export async function withinRateLimit(
  email: string,
  ip: string | null,
  now = new Date(),
): Promise<RateLimit> {
  const [byEmail] = await sql`
    SELECT count(*)::int AS n FROM auth_codes
    WHERE email = ${email} AND created_at > ${requestWindowStart(now).toISOString()}`;
  if ((byEmail?.n as number) >= MAX_REQUESTS_PER_WINDOW) {
    return { allowed: false, reason: "email" };
  }

  if (ip) {
    const [byIp] = await sql`
      SELECT count(*)::int AS n FROM auth_codes
      WHERE request_ip = ${ip} AND created_at > ${ipWindowStart(now).toISOString()}`;
    if ((byIp?.n as number) >= MAX_REQUESTS_PER_IP) {
      return { allowed: false, reason: "ip" };
    }
  }

  return { allowed: true };
}

export const rateLimitMessage = (reason: "email" | "ip") =>
  reason === "email"
    ? `Too many codes for that address. Try again in ${REQUEST_WINDOW_MINUTES} minutes.`
    : `Too many sign-in attempts from here. Try again in ${IP_WINDOW_MINUTES} minutes.`;

/**
 * Issues a code and returns the plaintext, which is handed straight to the
 * mailer and never stored or logged anywhere else.
 *
 * Any earlier live code for the address is consumed first. Two valid codes at
 * once would double a guesser's chances and confuse anybody who asked twice.
 */
export async function issueCode(
  email: string,
  ip: string | null,
  now = new Date(),
): Promise<string> {
  const code = generateCode();

  await sql.begin(async (tx) => {
    await tx`
      UPDATE auth_codes SET consumed_at = ${now.toISOString()}
      WHERE email = ${email} AND consumed_at IS NULL`;
    await tx`
      INSERT INTO auth_codes (email, code_hash, expires_at, request_ip)
      VALUES (${email}, ${hmac(code)}, ${codeExpiresAt(now).toISOString()}, ${ip})`;
  });

  return code;
}

export type CodeCheck =
  | { ok: true }
  | { ok: false; reason: "no_code" | "expired" | "already_used" | "too_many_attempts" | "wrong" };

/**
 * Checks a code and burns it.
 *
 * Every failure returns the same message to the caller. Distinguishing "no code
 * for that address" from "wrong code" would turn this endpoint into a way to
 * find out who has an account.
 */
export async function checkCode(
  email: string,
  code: string,
  now = new Date(),
): Promise<CodeCheck> {
  return sql.begin(async (tx) => {
    // Locked, so two submissions of the same code cannot both pass.
    const [row] = await tx`
      SELECT id, code_hash, attempts, expires_at, consumed_at
      FROM auth_codes WHERE email = ${email}
      ORDER BY created_at DESC LIMIT 1
      FOR UPDATE`;
    if (!row) return { ok: false, reason: "no_code" } as const;

    const rejection = codeRejection({
      expires_at: new Date(row.expires_at as string).toISOString(),
      consumed_at: row.consumed_at ? new Date(row.consumed_at as string).toISOString() : null,
      attempts: row.attempts as number,
    }, now);
    if (rejection) return { ok: false, reason: rejection } as const;

    const expected = Buffer.from(row.code_hash as string, "hex");
    const actual = Buffer.from(hmac(code), "hex");
    // Constant time, so the comparison itself leaks nothing about the code.
    const matches = expected.length === actual.length && timingSafeEqual(expected, actual);

    if (!matches) {
      await tx`UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ${row.id}`;
      return { ok: false, reason: "wrong" } as const;
    }

    await tx`UPDATE auth_codes SET consumed_at = ${now.toISOString()} WHERE id = ${row.id}`;
    return { ok: true } as const;
  });
}

/** One message for every failure — see `checkCode`. */
export const WRONG_CODE_MESSAGE = "That code is wrong or has expired. Ask for a new one.";

export type IssuedSession = { token: string; expires_at: Date };

/**
 * Mints a session.
 *
 * 32 random bytes, returned once. Only the SHA-256 is stored, so the table is
 * not a list of usable tokens — no pepper needed here, because a 256-bit random
 * value has nothing to brute-force.
 */
export async function createSession(
  userId: string,
  userAgent: string | null,
  now = new Date(),
): Promise<IssuedSession> {
  const token = randomBytes(32).toString("base64url");
  const expires = sessionExpiresAt(now);

  await sql`
    INSERT INTO sessions (user_id, token_hash, user_agent, expires_at)
    VALUES (${userId}, ${sha256(token)}, ${userAgent?.slice(0, 200) ?? null},
            ${expires.toISOString()})`;

  return { token, expires_at: expires };
}

/**
 * The user behind a session token, or null.
 *
 * Touches `last_seen_at` on the way through, which is what makes the sessions
 * list in settings worth looking at.
 */
export async function userForSession(
  token: string,
  now = new Date(),
): Promise<Record<string, unknown> | null> {
  const [row] = await sql`
    SELECT s.id AS session_id, u.id, u.firebase_uid, u.role, u.display_name
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${sha256(token)}
      AND s.revoked_at IS NULL
      AND s.expires_at > ${now.toISOString()}
      AND u.deleted_at IS NULL`;
  if (!row) return null;

  await sql`
    UPDATE sessions SET last_seen_at = ${now.toISOString()} WHERE id = ${row.session_id}`;
  return row;
}

export async function revokeSession(token: string): Promise<void> {
  await sql`
    UPDATE sessions SET revoked_at = NOW()
    WHERE token_hash = ${sha256(token)} AND revoked_at IS NULL`;
}

/** Signing out everywhere — after a password reset, or a lost phone. */
export async function revokeAllSessions(userId: string): Promise<number> {
  const rows = await sql`
    UPDATE sessions SET revoked_at = NOW()
    WHERE user_id = ${userId} AND revoked_at IS NULL
    RETURNING id`;
  return rows.length;
}

export const MAX_CODE_ATTEMPTS = MAX_ATTEMPTS;

/* ── signup tickets ───────────────────────────────────────────────────────── */

/**
 * Proof that somebody owns an address, carried across the two-step signup.
 *
 * Verifying a code for an address with no account must not create one: an
 * account without a date of birth would walk straight past the 18+ check
 * (CLAUDE.md rule 10). So the caller gets a ticket instead, and comes back with
 * a name and a birthday.
 *
 * Signed rather than stored — it carries its own expiry and is useless for
 * anything but registering the one address inside it, so a row would buy
 * nothing.
 */
const TICKET_TTL_MINUTES = 20;

export function issueSignupTicket(email: string, now = new Date()): string {
  const expires = now.getTime() + TICKET_TTL_MINUTES * 60_000;
  const payload = `${email}.${expires}`;
  return `${Buffer.from(payload).toString("base64url")}.${hmac(payload)}`;
}

/** The address the ticket proves, or null if it is forged or stale. */
export function readSignupTicket(ticket: string, now = new Date()): string | null {
  const [encoded, signature] = ticket.split(".");
  if (!encoded || !signature) return null;

  let payload: string;
  try {
    payload = Buffer.from(encoded, "base64url").toString();
  } catch {
    return null;
  }

  const expected = Buffer.from(hmac(payload), "hex");
  const actual = Buffer.from(signature, "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  const at = payload.lastIndexOf(".");
  const email = payload.slice(0, at);
  const expires = Number(payload.slice(at + 1));
  if (!Number.isFinite(expires) || expires <= now.getTime()) return null;

  return email;
}
