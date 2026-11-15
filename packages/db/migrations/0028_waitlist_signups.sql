-- 0028_waitlist_signups.sql
--
-- The marketing site's waitlist: an address, when consent was given, and an
-- optional short source tag. Nothing else is stored with the address.
--
-- The address is lower-cased and trimmed by the API; the CHECK makes the
-- database refuse anything else, so the unique index really is one row per
-- address and a duplicate submission can be absorbed with ON CONFLICT.
--
-- waitlist_attempts is the per-IP counter the public route rate-limits with,
-- counted inside an advisory lock the same way login_attempts is for sign-in.
-- It is a separate table so an IP is never stored next to an address, and the
-- route deletes rows older than its window on every write.

CREATE TABLE "waitlist_signups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" varchar(320) NOT NULL,
  "consent_at" timestamp with time zone NOT NULL,
  "source" varchar(40),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "waitlist_signups_email_normalised" CHECK (email = lower(btrim(email))),
  CONSTRAINT "waitlist_signups_email_shape" CHECK (char_length(email) BETWEEN 3 AND 320 AND position('@' IN email) > 1),
  CONSTRAINT "waitlist_signups_source_short" CHECK (source ~ '^[a-z0-9][a-z0-9_-]{0,39}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_signups_email_key" ON "waitlist_signups" USING btree ("email");
--> statement-breakpoint
CREATE TABLE "waitlist_attempts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "request_ip" varchar(64) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "waitlist_attempts_ip_idx" ON "waitlist_attempts" USING btree ("request_ip","created_at");
