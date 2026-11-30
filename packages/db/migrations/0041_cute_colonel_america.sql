CREATE TABLE IF NOT EXISTS "quote_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"status" text DEFAULT 'preparing' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"admin_note" text,
	"system_prompt" text,
	"model_prompt" text,
	"response_schema" jsonb,
	"evidence" jsonb,
	"model_output" jsonb,
	"model_source" text,
	"model_name" text,
	"error" text,
	"generation_claim" uuid DEFAULT gen_random_uuid() NOT NULL,
	"generation_version" integer DEFAULT 1 NOT NULL,
	"quote_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_requests_intent_key" UNIQUE("requested_by","idempotency_key"),
	CONSTRAINT "quote_requests_revision_key" UNIQUE("request_id","revision_number")
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "quote_request_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quote_requests" ADD CONSTRAINT "quote_requests_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE quote_requests ADD CONSTRAINT quote_requests_revision_bounded CHECK(revision_number BETWEEN 0 AND 3),
  ADD CONSTRAINT quote_requests_status_known CHECK(status IN('preparing','awaiting_model','awaiting_admin','approved','rejected','failed')),
  ADD CONSTRAINT quote_requests_generation_positive CHECK(generation_version > 0);
--> statement-breakpoint
CREATE UNIQUE INDEX quote_requests_one_pending ON quote_requests(request_id)
  WHERE status IN('preparing','awaiting_model','awaiting_admin');
--> statement-breakpoint
CREATE UNIQUE INDEX quotes_one_request_approval ON quotes(quote_request_id) WHERE quote_request_id IS NOT NULL;
--> statement-breakpoint
CREATE FUNCTION guard_quote_request_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.revision_number IS DISTINCT FROM OLD.revision_number
    OR NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Quote request identity and confirmed snapshot are immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER quote_request_identity BEFORE UPDATE ON quote_requests FOR EACH ROW EXECUTE FUNCTION guard_quote_request_identity();
--> statement-breakpoint
INSERT INTO request_transitions(from_status,to_status,actor_scope,note)
  VALUES('quoted','queued','member','organiser rejected the quote or confirmed a permitted revision');
--> statement-breakpoint
-- Status writes still go through transition_request(); these financial prerequisites
-- also apply to the console's generic transition endpoint and privileged callers.
CREATE FUNCTION guard_quote_and_booking_stage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_quote quotes;
  v_paid bigint;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NEW.status='quoted' THEN
    IF NEW.decided_at IS NULL OR NOT EXISTS(
      SELECT 1 FROM quotes q JOIN quote_requests qr ON qr.id=q.quote_request_id
      WHERE q.request_id=NEW.id AND q.status='sent' AND qr.status='approved' AND qr.quote_id=q.id
        AND qr.snapshot->>'venue_name'=btrim(NEW.venue_preference)
        AND qr.snapshot->>'activity_type'=NEW.activity_type
        AND (qr.snapshot->>'headcount')::integer=NEW.headcount_requested
        AND (qr.snapshot->'chosen_window'->>'start')::timestamptz=(NEW.preferred_windows->NEW.selected_window_index->>'start')::timestamptz
        AND (qr.snapshot->'chosen_window'->>'end')::timestamptz=(NEW.preferred_windows->NEW.selected_window_index->>'end')::timestamptz
    ) THEN RAISE EXCEPTION 'Confirmed details and an admin-approved quote draft are required' USING ERRCODE='P0041'; END IF;
  ELSIF NEW.status='booked' THEN
    SELECT * INTO v_quote FROM quotes WHERE request_id=NEW.id AND status='accepted' ORDER BY created_at DESC LIMIT 1;
    SELECT coalesce(sum(amount_cents),0) INTO v_paid FROM payments WHERE request_id=NEW.id AND kind='activity' AND status='captured';
    IF v_quote.id IS NULL OR v_paid < v_quote.total_cents THEN
      RAISE EXCEPTION 'Full captured payment is required before booking' USING ERRCODE='P0042';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER quote_and_booking_stage BEFORE UPDATE OF status ON activity_requests FOR EACH ROW EXECUTE FUNCTION guard_quote_and_booking_stage();
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quote_requests" ADD CONSTRAINT "quote_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quote_requests_daily_idx" ON "quote_requests" USING btree ("requested_by","created_at");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "quotes" ADD CONSTRAINT "quotes_quote_request_id_quote_requests_id_fk" FOREIGN KEY ("quote_request_id") REFERENCES "public"."quote_requests"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
