-- 0010_email_otp_auth.sql
--
-- Email one-time codes and database-backed sessions.
--
-- Firebase has no email-OTP product, so this is built here rather than there
-- (DECISIONS.md, 2026-09-27). Firebase still owns phone auth when it lands,
-- which is why `firebase_uid` survives — it just stops being mandatory.
--
-- What makes a six-digit code safe is not its length. It is the ten-minute
-- expiry, the five-attempt cap, and the request limits — all in
-- `packages/core/src/auth-otp.ts`, all enforced in `routes/auth.ts`.

-- ── IDENTITY ────────────────────────────────────────────────────────────────
-- An account can now exist without Firebase. The CHECK keeps the other half of
-- that bargain: every account still has at least one way to prove who it is.
ALTER TABLE users ALTER COLUMN firebase_uid DROP NOT NULL;
--> statement-breakpoint

ALTER TABLE users ADD CONSTRAINT users_has_an_identity
  CHECK (firebase_uid IS NOT NULL OR email IS NOT NULL);
--> statement-breakpoint

-- Email is now something you sign in with, so two accounts cannot share one.
-- Case-insensitive, because Ray@Gmail.com and ray@gmail.com are one person.
-- Deleted accounts are excluded so a soft-deleted row never blocks a new signup.
CREATE UNIQUE INDEX users_email_key ON users (lower(email))
  WHERE email IS NOT NULL AND deleted_at IS NULL;
--> statement-breakpoint

-- ── ONE-TIME CODES ──────────────────────────────────────────────────────────
-- The code is never stored. `code_hash` is an HMAC keyed by AUTH_SECRET, so a
-- stolen database is not a list of live codes — an attacker with the rows still
-- needs the server secret before the 1,000,000-code space is worth searching.
CREATE TABLE auth_codes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email       VARCHAR(320) NOT NULL,
  code_hash   VARCHAR(64) NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  -- Rate limiting only. Never shown to anybody and never joined to a user.
  request_ip  VARCHAR(45),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT auth_codes_attempts_non_negative CHECK (attempts >= 0)
);
--> statement-breakpoint

CREATE INDEX auth_codes_email_idx ON auth_codes (email, created_at);--> statement-breakpoint
CREATE INDEX auth_codes_ip_idx    ON auth_codes (request_ip, created_at);--> statement-breakpoint

-- ── SESSIONS ────────────────────────────────────────────────────────────────
-- Sessions live here rather than in a self-contained JWT for one reason: a JWT
-- cannot be taken back. Revoking one of these is an UPDATE.
CREATE TABLE sessions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   VARCHAR(64) NOT NULL,
  user_agent   VARCHAR(200),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at   TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ
);
--> statement-breakpoint

CREATE UNIQUE INDEX sessions_token_hash_key ON sessions (token_hash);--> statement-breakpoint
CREATE INDEX sessions_user_idx ON sessions (user_id);
