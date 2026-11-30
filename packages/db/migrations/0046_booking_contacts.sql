-- Venue contact details (docs/PLAN-LIFECYCLE.md, Venue details). Personal data:
-- asked for per booking, held only with consent that names the venue, and
-- deleted after the event, when the plan closes, on organiser handover and on
-- account deletion. Tables first (drizzle-kit), then the rules drizzle cannot
-- express. The closing and handover deletions live here so that no route, cron
-- or direct status change can skip them.
--
--   P0049 a booking contact cannot be created or changed that way
CREATE TABLE IF NOT EXISTS "booking_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"booking_id" uuid,
	"user_id" uuid NOT NULL,
	"venue_name" text NOT NULL,
	"fields" text[] NOT NULL,
	"reason" text,
	"status" text DEFAULT 'requested' NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"contact_name" text,
	"contact_phone" text,
	"contact_email" text,
	"consent_text" text,
	"consented_at" timestamp with time zone,
	"declined_at" timestamp with time zone,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "booking_contacts" ADD CONSTRAINT "booking_contacts_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "booking_contacts" ADD CONSTRAINT "booking_contacts_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "booking_contacts" ADD CONSTRAINT "booking_contacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "booking_contacts" ADD CONSTRAINT "booking_contacts_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "booking_contacts_one_live" ON "booking_contacts" USING btree ("request_id") WHERE "booking_contacts"."status" IN ('requested','provided');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "booking_contacts_request_idx" ON "booking_contacts" USING btree ("request_id","requested_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "booking_contacts_user_idx" ON "booking_contacts" USING btree ("user_id");
--> statement-breakpoint
ALTER TABLE booking_contacts
  ADD CONSTRAINT booking_contacts_status_known CHECK (status IN ('requested','provided','declined','company_email','deleted')),
  ADD CONSTRAINT booking_contacts_fields_known CHECK (fields <@ ARRAY['name','phone','email'] AND cardinality(fields) BETWEEN 1 AND 3),
  ADD CONSTRAINT booking_contacts_text_bounded CHECK (
    char_length(btrim(venue_name)) BETWEEN 1 AND 200 AND char_length(reason) <= 200
    AND char_length(contact_name) <= 100 AND char_length(contact_phone) <= 20 AND char_length(contact_email) <= 254),
  -- Personal details exist only while the request is 'provided'.
  ADD CONSTRAINT booking_contacts_details_only_while_provided CHECK (
    status = 'provided' OR (contact_name IS NULL AND contact_phone IS NULL AND contact_email IS NULL)),
  -- Provided means consent on record and exactly the details that were asked for.
  ADD CONSTRAINT booking_contacts_provided_with_consent CHECK (
    status <> 'provided' OR (consent_text IS NOT NULL AND consented_at IS NOT NULL
      AND (contact_name IS NOT NULL) = ('name' = ANY(fields))
      AND (contact_phone IS NOT NULL) = ('phone' = ANY(fields))
      AND (contact_email IS NOT NULL) = ('email' = ANY(fields)))),
  ADD CONSTRAINT booking_contacts_deletion_recorded CHECK ((status = 'deleted') = (deleted_at IS NOT NULL));
--> statement-breakpoint
CREATE FUNCTION guard_booking_contact() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_plan activity_requests;
  v_free text[] := ARRAY['status','booking_id','reason','contact_name','contact_phone','contact_email',
                         'consent_text','consented_at','declined_at','deleted_at'];
  v_taking boolean := TG_OP = 'INSERT';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'requested' OR NEW.consent_text IS NOT NULL
       OR (NEW.booking_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.id = NEW.booking_id AND b.request_id = NEW.request_id)) THEN
      RAISE EXCEPTION 'A contact request starts empty' USING ERRCODE = 'P0049';
    END IF;
  ELSE
    -- A removed booking row only detaches (the foreign key's SET NULL).
    IF OLD.booking_id IS NOT NULL AND NEW.booking_id IS NULL AND (to_jsonb(NEW) - 'booking_id') = (to_jsonb(OLD) - 'booking_id') THEN
      RETURN NEW;
    END IF;
    IF OLD.status = 'deleted'
       OR (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free)
       OR NOT (NEW.status = OLD.status
               OR (OLD.status = 'requested' AND NEW.status IN ('provided','declined','deleted'))
               OR (OLD.status = 'provided' AND NEW.status = 'deleted')
               OR (OLD.status = 'declined' AND NEW.status = 'company_email'))
       OR (NEW.reason IS DISTINCT FROM OLD.reason AND NOT (NEW.status = 'deleted' AND NEW.reason IS NULL))
       OR (NEW.booking_id IS DISTINCT FROM OLD.booking_id AND NOT (
             OLD.booking_id IS NULL AND OLD.status IN ('requested','provided') AND NEW.status = OLD.status
             AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = NEW.booking_id AND b.request_id = NEW.request_id)))
       -- Details and consent are written once, with the move to 'provided'; deletion only empties the details.
       OR ((NEW.consent_text, NEW.consented_at) IS DISTINCT FROM (OLD.consent_text, OLD.consented_at)
           AND NOT (OLD.status = 'requested' AND NEW.status = 'provided'))
       OR ((NEW.contact_name, NEW.contact_phone, NEW.contact_email) IS DISTINCT FROM (OLD.contact_name, OLD.contact_phone, OLD.contact_email)
           AND NOT ((OLD.status = 'requested' AND NEW.status = 'provided') OR NEW.status = 'deleted'))
    THEN
      RAISE EXCEPTION 'This contact request can no longer be changed' USING ERRCODE = 'P0049';
    END IF;
    v_taking := OLD.status = 'requested' AND NEW.status = 'provided';
  END IF;
  -- Asking and answering need an open booking and its current organiser. The plan
  -- row is locked so an answer and a cancellation cannot both miss each other.
  IF v_taking THEN
    SELECT * INTO v_plan FROM activity_requests WHERE id = NEW.request_id FOR SHARE;
    IF v_plan.status NOT IN ('accepted','booked') OR coalesce(v_plan.organiser_id, v_plan.created_by) <> NEW.user_id
       OR EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.user_id AND u.deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Contact details are not being collected for this plan' USING ERRCODE = 'P0049';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER booking_contact_guard BEFORE INSERT OR UPDATE ON booking_contacts FOR EACH ROW EXECUTE FUNCTION guard_booking_contact();
--> statement-breakpoint
-- Deletes the details and closes the request. The consent sentence stays: it
-- names the venue and the kinds of detail, never the values.
CREATE FUNCTION purge_booking_contact(p_id uuid) RETURNS void LANGUAGE sql AS $$
  UPDATE booking_contacts SET status = 'deleted', contact_name = NULL, contact_phone = NULL, contact_email = NULL,
    reason = NULL, deleted_at = now()
  WHERE id = p_id AND status IN ('requested','provided')
$$;
--> statement-breakpoint
CREATE FUNCTION purge_contacts_on_close() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM purge_booking_contact(id) FROM booking_contacts WHERE request_id = NEW.id AND status IN ('requested','provided');
  RETURN NULL;
END; $$;
--> statement-breakpoint
CREATE TRIGGER booking_contacts_on_close AFTER UPDATE OF status ON activity_requests FOR EACH ROW
  WHEN (NEW.status IN ('cancelled','declined','expired') AND OLD.status NOT IN ('cancelled','declined','expired'))
  EXECUTE FUNCTION purge_contacts_on_close();
--> statement-breakpoint
-- A new organiser never inherits the old one's details: they are deleted and the
-- new organiser is asked for the same things, with their own consent.
CREATE FUNCTION move_contact_request_on_handover() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_old booking_contacts;
  v_next uuid := coalesce(NEW.organiser_id, NEW.created_by);
BEGIN
  SELECT * INTO v_old FROM booking_contacts
    WHERE request_id = NEW.id AND status IN ('requested','provided') AND user_id <> v_next FOR UPDATE;
  IF v_old.id IS NULL THEN RETURN NULL; END IF;
  PERFORM purge_booking_contact(v_old.id);
  IF NEW.status IN ('accepted','booked') THEN
    INSERT INTO booking_contacts (request_id, booking_id, user_id, venue_name, fields, reason, requested_by, requested_at)
    VALUES (NEW.id, v_old.booking_id, v_next, v_old.venue_name, v_old.fields, v_old.reason, v_old.requested_by, clock_timestamp());
  END IF;
  RETURN NULL;
END; $$;
--> statement-breakpoint
CREATE TRIGGER booking_contacts_on_handover AFTER UPDATE OF organiser_id ON activity_requests FOR EACH ROW
  WHEN (NEW.organiser_id IS DISTINCT FROM OLD.organiser_id)
  EXECUTE FUNCTION move_contact_request_on_handover();
