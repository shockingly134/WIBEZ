-- Email verification is for registration and recovery. Passwords sign in.
ALTER TABLE users ALTER COLUMN dob DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN password_hash TEXT, ADD COLUMN password_changed_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE auth_codes ADD COLUMN purpose VARCHAR(16) NOT NULL DEFAULT 'registration'
  CHECK (purpose IN ('registration', 'recovery'));
--> statement-breakpoint
-- Old sign-in codes must not become registration credentials after upgrade.
UPDATE auth_codes SET consumed_at = NOW() WHERE consumed_at IS NULL;
--> statement-breakpoint
CREATE TABLE auth_ticket_uses (
  ticket_hash VARCHAR(64) PRIMARY KEY,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
--> statement-breakpoint
CREATE TABLE login_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(320) NOT NULL,
  request_ip VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
--> statement-breakpoint
CREATE INDEX login_attempts_email_idx ON login_attempts(email, created_at);
--> statement-breakpoint
CREATE INDEX login_attempts_ip_idx ON login_attempts(request_ip, created_at);
