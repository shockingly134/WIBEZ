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
import type { TransactionSql } from "postgres";
import { HttpError } from "../http";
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
export type CodePurpose = "registration" | "recovery";

/** Admission and invalidation share locks across API workers and purposes. */
export async function issueCode(
  email: string, ip: string | null, now = new Date(),
  purpose: CodePurpose = "registration",
): Promise<string> {
  const code = generateCode();
  await sql.begin(async (tx) => {
    if (ip) await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`otp:ip:${ip}`}, 0))`;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`otp:email:${email}`}, 0))`;
    const [byEmail] = await tx`SELECT count(*)::int n FROM auth_codes
      WHERE email = ${email} AND created_at > ${requestWindowStart(now).toISOString()}`;
    if (byEmail!.n >= MAX_REQUESTS_PER_WINDOW)
      throw new HttpError(429, "rate_limited", rateLimitMessage("email"));
    if (ip) {
      const [byIp] = await tx`SELECT count(*)::int n FROM auth_codes
        WHERE request_ip = ${ip} AND created_at > ${ipWindowStart(now).toISOString()}`;
      if (byIp!.n >= MAX_REQUESTS_PER_IP)
        throw new HttpError(429, "rate_limited", rateLimitMessage("ip"));
    }
    await tx`UPDATE auth_codes SET consumed_at = ${now.toISOString()}
      WHERE email = ${email} AND purpose = ${purpose} AND consumed_at IS NULL`;
    await tx`INSERT INTO auth_codes (email, purpose, code_hash, expires_at, request_ip, created_at)
      VALUES (${email}, ${purpose}, ${hmac(`${purpose}:${code}`)}, ${codeExpiresAt(now).toISOString()}, ${ip}, clock_timestamp())`;
  });
  return code;
}

/** Password attempts are counted before expensive hashing, including successes. */
export async function admitLogin(email: string, ip: string | null): Promise<void> {
  await sql.begin(async tx => {
    if (ip) await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`login:ip:${ip}`}, 0))`;
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`login:email:${email}`}, 0))`;
    const [counts] = await tx`SELECT count(*) FILTER (WHERE email = ${email})::int AS email_n,
      count(*) FILTER (WHERE request_ip = ${ip})::int AS ip_n FROM login_attempts
      WHERE created_at > NOW() - interval '15 minutes'
        AND (email = ${email} OR request_ip = ${ip})`;
    if (counts!.email_n >= 12 || (ip && counts!.ip_n >= 60))
      throw new HttpError(429, "rate_limited", "Too many sign-in attempts. Try again in 15 minutes.");
    await tx`INSERT INTO login_attempts(email, request_ip) VALUES (${email}, ${ip})`;
  });
}

export type CodeCheck =
  | { ok: true; issued_at: number }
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
  purpose: CodePurpose = "registration",
): Promise<CodeCheck> {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`otp:email:${email}`}, 0))`;
    // Serialize verification with resends and other verifications.
    const [row] = await tx`
      SELECT id, code_hash, attempts, expires_at, consumed_at, created_at
      FROM auth_codes WHERE email = ${email} AND purpose = ${purpose}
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
    const actual = Buffer.from(hmac(`${purpose}:${code}`), "hex");
    // Constant time, so the comparison itself leaks nothing about the code.
    const matches = expected.length === actual.length && timingSafeEqual(expected, actual);

    if (!matches) {
      await tx`UPDATE auth_codes SET attempts = attempts + 1 WHERE id = ${row.id}`;
      return { ok: false, reason: "wrong" } as const;
    }

    await tx`UPDATE auth_codes SET consumed_at = ${now.toISOString()} WHERE id = ${row.id}`;
    return { ok: true, issued_at: new Date(row.created_at as string).getTime() } as const;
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
  connection: typeof sql | TransactionSql = sql,
): Promise<IssuedSession> {
  const token = randomBytes(32).toString("base64url");
  const expires = sessionExpiresAt(now);

  await connection`
    INSERT INTO sessions (user_id, token_hash, user_agent, expires_at)
    VALUES (${userId}, ${sha256(token)}, ${userAgent?.slice(0, 200) ?? null},
            ${expires.toISOString()})`;

  return { token, expires_at: expires };
}

const LAST_SEEN_THROTTLE_MS = 60_000;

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

  // At most once a minute per session: the sessions list only needs to be
  // roughly right, and a write on every authenticated request is wasted work.
  await sql`
    UPDATE sessions SET last_seen_at = ${now.toISOString()}
    WHERE id = ${row.session_id}
      AND (last_seen_at IS NULL OR last_seen_at < ${new Date(now.getTime() - LAST_SEEN_THROTTLE_MS).toISOString()})`;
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

/* Verification tickets carry purpose and a nonce; consumption is transactional. */
const TICKET_TTL_MINUTES = 20;
export type VerifiedTicket = { email: string; purpose: CodePurpose; issued: number; nonce: string };
export function issueSignupTicket(email: string, now = new Date(), purpose: CodePurpose = "registration", proofIssuedAt = now.getTime()): string {
  const payload = Buffer.from(JSON.stringify({ email, purpose, issued: proofIssuedAt,
    expires: now.getTime() + TICKET_TTL_MINUTES * 60_000, nonce: randomBytes(24).toString("hex") })).toString("base64url");
  return `${payload}.${hmac(payload)}`;
}
export function readTicket(ticket: string, purpose: CodePurpose, now = new Date()): VerifiedTicket | null {
  const parts = ticket.split(".");
  if (parts.length !== 2 || !/^[a-f0-9]{64}$/.test(parts[1]!)) return null;
  if (!timingSafeEqual(Buffer.from(hmac(parts[0]!), "hex"), Buffer.from(parts[1]!, "hex"))) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[0]!, "base64url").toString());
    if (data.purpose !== purpose || typeof data.email !== "string" || typeof data.nonce !== "string"
      || !Number.isFinite(data.issued) || !Number.isFinite(data.expires)
      || data.expires <= now.getTime() || data.issued > now.getTime()) return null;
    return data;
  } catch { return null; }
}
export function readSignupTicket(ticket: string, now = new Date()): string | null {
  return readTicket(ticket, "registration", now)?.email ?? null;
}
export async function consumeTicket(tx: TransactionSql, ticket: string): Promise<void> {
  const rows = await tx`INSERT INTO auth_ticket_uses(ticket_hash) VALUES (${sha256(ticket)})
    ON CONFLICT DO NOTHING RETURNING ticket_hash`;
  if (!rows.length) throw new HttpError(401, "invalid_ticket", "Verification expired or already used. Request a new email link.");
}
