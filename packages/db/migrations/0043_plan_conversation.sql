-- Private organiser and admin conversation, and change requests
-- (docs/PLAN-LIFECYCLE.md, "Change suggestions"). Tables first (drizzle-kit),
-- then the checks and triggers drizzle cannot express.
CREATE TABLE IF NOT EXISTS "plan_change_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"input_hash" text NOT NULL,
	"status" text DEFAULT 'awaiting_admin' NOT NULL,
	"proposed_window" jsonb,
	"proposed_headcount" integer,
	"note" text,
	"base" jsonb NOT NULL,
	"needs_new_price" boolean,
	"admin_id" uuid,
	"admin_reason" text,
	"decided_at" timestamp with time zone,
	"quote_request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_change_suggestions_intent_key" UNIQUE("author_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plan_conversations" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'closed' NOT NULL,
	"opened_by" uuid,
	"opened_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plan_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"author_id" uuid,
	"author_role" text NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"suggestion_id" uuid,
	"redacted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_suggestions" ADD CONSTRAINT "plan_change_suggestions_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_suggestions" ADD CONSTRAINT "plan_change_suggestions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_suggestions" ADD CONSTRAINT "plan_change_suggestions_admin_id_users_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_suggestions" ADD CONSTRAINT "plan_change_suggestions_quote_request_id_quote_requests_id_fk" FOREIGN KEY ("quote_request_id") REFERENCES "public"."quote_requests"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_conversations" ADD CONSTRAINT "plan_conversations_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_conversations" ADD CONSTRAINT "plan_conversations_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_conversations" ADD CONSTRAINT "plan_conversations_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_messages" ADD CONSTRAINT "plan_messages_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_messages" ADD CONSTRAINT "plan_messages_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_messages" ADD CONSTRAINT "plan_messages_suggestion_id_plan_change_suggestions_id_fk" FOREIGN KEY ("suggestion_id") REFERENCES "public"."plan_change_suggestions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plan_change_suggestions_one_open" ON "plan_change_suggestions" USING btree ("request_id") WHERE "plan_change_suggestions"."status" = 'awaiting_admin';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "plan_messages_request_idx" ON "plan_messages" USING btree ("request_id","created_at");
--> statement-breakpoint
ALTER TABLE plan_conversations ADD CONSTRAINT plan_conversations_status_known CHECK (status IN ('open','closed'));
--> statement-breakpoint
ALTER TABLE plan_messages
  ADD CONSTRAINT plan_messages_author_role_known CHECK (author_role IN ('organiser','admin','system')),
  ADD CONSTRAINT plan_messages_kind_known CHECK (kind IN ('message','suggestion','decision','system')),
  ADD CONSTRAINT plan_messages_body_bounded CHECK (char_length(body) <= 2000),
  ADD CONSTRAINT plan_messages_body_present CHECK (redacted_at IS NOT NULL OR char_length(btrim(body)) > 0);
--> statement-breakpoint
-- A request may be a note on its own, but never nothing at all. A redacted note
-- is the empty string, so the row still satisfies this.
ALTER TABLE plan_change_suggestions
  ADD CONSTRAINT plan_change_suggestions_status_known CHECK (status IN ('awaiting_admin','approved','refused','withdrawn')),
  ADD CONSTRAINT plan_change_suggestions_headcount_positive CHECK (proposed_headcount > 0),
  ADD CONSTRAINT plan_change_suggestions_note_bounded CHECK (char_length(note) <= 500),
  ADD CONSTRAINT plan_change_suggestions_reason_bounded CHECK (char_length(admin_reason) <= 500),
  ADD CONSTRAINT plan_change_suggestions_not_empty CHECK (proposed_window IS NOT NULL OR proposed_headcount IS NOT NULL OR note IS NOT NULL);
--> statement-breakpoint
-- The organiser may reply only while the admin has the conversation open, and
-- entries are append-only: the one permitted update is a redaction. Deletes are
-- left to the cascade from activity_requests.
CREATE FUNCTION guard_plan_message() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.author_role = 'organiser' AND NEW.kind = 'message' AND NOT EXISTS (
      SELECT 1 FROM plan_conversations c WHERE c.request_id = NEW.request_id AND c.status = 'open'
    ) THEN
      RAISE EXCEPTION 'The admin has not opened a conversation' USING ERRCODE = 'P0043';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.body = '' AND NEW.redacted_at IS NOT NULL
     AND (to_jsonb(NEW) - 'body' - 'redacted_at') = (to_jsonb(OLD) - 'body' - 'redacted_at') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Plan messages are append-only' USING ERRCODE = 'P0045';
END; $$;
--> statement-breakpoint
CREATE TRIGGER plan_message_guard BEFORE INSERT OR UPDATE ON plan_messages FOR EACH ROW EXECUTE FUNCTION guard_plan_message();
--> statement-breakpoint
-- What was asked never changes (a note may only be redacted to ''), and a
-- decided request stays decided.
CREATE FUNCTION guard_change_suggestion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_free text[] := CASE WHEN OLD.status = 'awaiting_admin'
    THEN ARRAY['status','needs_new_price','admin_id','admin_reason','decided_at','quote_request_id','note','updated_at']
    ELSE ARRAY['note','updated_at'] END;
BEGIN
  IF (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free)
     OR (NEW.note IS DISTINCT FROM OLD.note AND (OLD.note IS NULL OR NEW.note IS DISTINCT FROM '')) THEN
    RAISE EXCEPTION 'This change request can no longer be edited' USING ERRCODE = 'P0044';
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER change_suggestion_guard BEFORE UPDATE ON plan_change_suggestions FOR EACH ROW EXECUTE FUNCTION guard_change_suggestion();
--> statement-breakpoint
-- The booking note is never overwritten or cleared after Review, by any path.
-- Later text is added to the plan conversation instead. The second arm covers
-- plans queued before confirmation existed, which have no decided_at.
CREATE FUNCTION guard_booking_note() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.notes IS DISTINCT FROM OLD.notes AND (
    OLD.decided_at IS NOT NULL
    OR (OLD.status NOT IN ('draft','voting') AND btrim(coalesce(OLD.notes, '')) <> '')
  ) THEN
    RAISE EXCEPTION 'The booking note cannot be changed after Review' USING ERRCODE = 'P0026';
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER plan_booking_note_guard BEFORE UPDATE OF notes ON activity_requests FOR EACH ROW EXECUTE FUNCTION guard_booking_note();
