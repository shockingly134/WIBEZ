-- Refunds, the booked-cancellation fee, the no-show deposit and admin-proposed
-- changes (docs/PLAN-LIFECYCLE.md, Money). Tables first (drizzle-kit), then the
-- money rules drizzle cannot express. Nothing here sends money: a refund row is
-- what an admin owes by hand, and "sent" is the admin saying they did.
--
--   P0046 refund exceeds what the payment holds (or the payment cannot be refunded)
--   P0047 a money record cannot be edited
--   P0048 a booked plan needs its cancellation fee recorded before it closes
CREATE TABLE IF NOT EXISTS "cancellation_charges" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"captured_cents" integer NOT NULL,
	"venue_fee_cents" integer NOT NULL,
	"wibez_fee_cents" integer NOT NULL,
	"refund_cents" integer NOT NULL,
	"entered_by" uuid NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "deposit_settlements" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"no_show_count" integer NOT NULL,
	"charged_cents" integer NOT NULL,
	"refund_cents" integer NOT NULL,
	"settled_by" uuid NOT NULL,
	"settled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "plan_change_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"proposed_by" uuid NOT NULL,
	"message" text NOT NULL,
	"options" jsonb NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"chosen_index" integer,
	"responded_by" uuid,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount_cents" integer NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"approved_by" uuid,
	"sent_at" timestamp with time zone,
	"bank_reference" varchar(100),
	"note" text,
	"replaces_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refunds_replaces_key" UNIQUE("replaces_id")
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "deposit_per_head_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "deposit_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cancellation_charges" ADD CONSTRAINT "cancellation_charges_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cancellation_charges" ADD CONSTRAINT "cancellation_charges_entered_by_users_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "deposit_settlements" ADD CONSTRAINT "deposit_settlements_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "deposit_settlements" ADD CONSTRAINT "deposit_settlements_settled_by_users_id_fk" FOREIGN KEY ("settled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_proposals" ADD CONSTRAINT "plan_change_proposals_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_proposals" ADD CONSTRAINT "plan_change_proposals_proposed_by_users_id_fk" FOREIGN KEY ("proposed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_proposals" ADD CONSTRAINT "plan_change_proposals_responded_by_users_id_fk" FOREIGN KEY ("responded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "refunds" ADD CONSTRAINT "refunds_request_id_activity_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "refunds" ADD CONSTRAINT "refunds_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plan_change_proposals_one_open" ON "plan_change_proposals" USING btree ("request_id") WHERE "plan_change_proposals"."status" = 'open';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "plan_change_proposals_request_idx" ON "plan_change_proposals" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refunds_request_idx" ON "refunds" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refunds_payment_idx" ON "refunds" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "refunds_status_idx" ON "refunds" USING btree ("status","created_at");
--> statement-breakpoint
ALTER TABLE quotes
  ADD CONSTRAINT quotes_deposit_bounded CHECK (deposit_per_head_cents >= 0 AND deposit_cents >= 0 AND deposit_cents <= total_cents);
--> statement-breakpoint
ALTER TABLE refunds
  ADD CONSTRAINT refunds_amount_positive CHECK (amount_cents > 0),
  ADD CONSTRAINT refunds_reason_known CHECK (reason IN ('closed_before_booking','cancelled_after_booking','venue_fell_through','proposal_declined','deposit_returned')),
  ADD CONSTRAINT refunds_status_known CHECK (status IN ('pending','sent','cancelled')),
  ADD CONSTRAINT refunds_sent_is_recorded CHECK ((status = 'sent') = (sent_at IS NOT NULL) AND (status <> 'sent' OR approved_by IS NOT NULL)),
  ADD CONSTRAINT refunds_note_bounded CHECK (char_length(note) <= 500);
--> statement-breakpoint
-- WIBEZ keeps exactly 10% of the venue's fee, rounded down, and the three parts are everything received.
ALTER TABLE cancellation_charges
  ADD CONSTRAINT cancellation_charges_amounts_nonnegative CHECK (captured_cents >= 0 AND venue_fee_cents >= 0 AND wibez_fee_cents >= 0 AND refund_cents >= 0),
  ADD CONSTRAINT cancellation_charges_adds_up CHECK (venue_fee_cents::bigint + wibez_fee_cents + refund_cents = captured_cents),
  ADD CONSTRAINT cancellation_charges_share_is_ten_percent CHECK (wibez_fee_cents = venue_fee_cents::bigint * 10 / 100);
--> statement-breakpoint
ALTER TABLE deposit_settlements
  ADD CONSTRAINT deposit_settlements_amounts_nonnegative CHECK (no_show_count >= 0 AND charged_cents >= 0 AND refund_cents >= 0);
--> statement-breakpoint
ALTER TABLE plan_change_proposals
  ADD CONSTRAINT plan_change_proposals_kind_known CHECK (kind IN ('change','venue_fell_through')),
  ADD CONSTRAINT plan_change_proposals_status_known CHECK (status IN ('open','accepted','declined','withdrawn')),
  ADD CONSTRAINT plan_change_proposals_message_bounded CHECK (char_length(btrim(message)) BETWEEN 1 AND 1000),
  -- Every option states a non-negative extra cost: what a plan owes is derived from them.
  ADD CONSTRAINT plan_change_proposals_options_valid CHECK (
    CASE WHEN jsonb_typeof(options) <> 'array' THEN false ELSE
      jsonb_array_length(options) BETWEEN 1 AND 3
      AND jsonb_array_length(options) = jsonb_array_length(jsonb_path_query_array(options, '$[*] ? (@.extra_cents >= 0)'))
    END),
  ADD CONSTRAINT plan_change_proposals_choice_matches CHECK (
    (status = 'accepted') = (chosen_index IS NOT NULL)
    AND (chosen_index IS NULL OR (chosen_index >= 0 AND chosen_index < jsonb_array_length(options))));
--> statement-breakpoint
-- What a plan owes: the accepted quote plus the extra cost of every accepted proposal.
CREATE FUNCTION plan_amount_due(p_request uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT (SELECT total_cents FROM quotes WHERE request_id = p_request AND status = 'accepted' ORDER BY created_at DESC LIMIT 1)::bigint
    + coalesce((SELECT sum((p.options -> p.chosen_index ->> 'extra_cents')::bigint) FROM plan_change_proposals p
                WHERE p.request_id = p_request AND p.status = 'accepted'), 0)
$$;
--> statement-breakpoint
-- What a plan has paid: money received, less what is being refunded. A returned
-- no-show deposit does not make a finished plan unpaid again.
CREATE FUNCTION plan_settled_cents(p_request uuid) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT sum(amount_cents)::bigint FROM payments
                   WHERE request_id = p_request AND kind = 'activity' AND status IN ('captured','refunded')), 0)
    - coalesce((SELECT sum(amount_cents)::bigint FROM refunds
                WHERE request_id = p_request AND status <> 'cancelled' AND reason <> 'deposit_returned'), 0)
$$;
--> statement-breakpoint
-- The refunds on one payment never exceed it, however many arrive at once: the
-- payment row is locked before they are added up.
CREATE FUNCTION guard_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_payment payments;
  v_other bigint;
  v_free text[] := ARRAY['status','approved_by','sent_at','bank_reference','note'];
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'pending' OR NEW.status NOT IN ('sent','cancelled')
       OR (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
      RAISE EXCEPTION 'This refund can no longer be changed' USING ERRCODE = 'P0047';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'A refund starts as pending' USING ERRCODE = 'P0047';
  END IF;
  SELECT * INTO v_payment FROM payments WHERE id = NEW.payment_id FOR UPDATE;
  IF v_payment.id IS NULL OR v_payment.kind <> 'activity' OR v_payment.status <> 'captured'
     OR v_payment.request_id <> NEW.request_id THEN
    RAISE EXCEPTION 'Only money received for this plan can be refunded' USING ERRCODE = 'P0046';
  END IF;
  IF NEW.replaces_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM refunds r WHERE r.id = NEW.replaces_id AND r.status = 'cancelled'
      AND r.payment_id = NEW.payment_id AND r.amount_cents = NEW.amount_cents AND r.reason = NEW.reason
  ) THEN
    RAISE EXCEPTION 'Only a cancelled refund can be put back, unchanged' USING ERRCODE = 'P0047';
  END IF;
  SELECT coalesce(sum(amount_cents), 0) INTO v_other FROM refunds WHERE payment_id = NEW.payment_id AND status <> 'cancelled';
  IF v_other + NEW.amount_cents > v_payment.amount_cents THEN
    RAISE EXCEPTION 'Refunds would exceed the money received on this payment' USING ERRCODE = 'P0046';
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER refund_guard BEFORE INSERT OR UPDATE ON refunds FOR EACH ROW EXECUTE FUNCTION guard_refund();
--> statement-breakpoint
-- A payment with refunds against it cannot be re-recorded underneath them. It
-- becomes 'refunded' only once the whole amount is recorded as sent.
CREATE FUNCTION guard_payment_refunds() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_live bigint;
  v_sent bigint;
BEGIN
  IF (NEW.status, NEW.amount_cents, NEW.kind, NEW.request_id) IS NOT DISTINCT FROM (OLD.status, OLD.amount_cents, OLD.kind, OLD.request_id) THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(sum(amount_cents), 0), coalesce(sum(amount_cents) FILTER (WHERE status = 'sent'), 0)
    INTO v_live, v_sent FROM refunds WHERE payment_id = OLD.id AND status <> 'cancelled';
  IF NEW.status = 'refunded' AND OLD.status <> 'refunded' THEN
    IF OLD.status <> 'captured' OR v_sent <> OLD.amount_cents
       OR (NEW.amount_cents, NEW.kind, NEW.request_id) IS DISTINCT FROM (OLD.amount_cents, OLD.kind, OLD.request_id) THEN
      RAISE EXCEPTION 'A payment is refunded only once all of it is recorded as sent back' USING ERRCODE = 'P0046';
    END IF;
  ELSIF v_live > 0 THEN
    RAISE EXCEPTION 'This payment has refunds recorded against it' USING ERRCODE = 'P0046';
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER payment_refund_guard BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION guard_payment_refunds();
--> statement-breakpoint
-- Owes back whatever is left of one captured payment. Safe to call again: it adds nothing twice.
CREATE FUNCTION add_full_refund(p_payment uuid, p_reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_payment payments;
  v_left bigint;
BEGIN
  SELECT * INTO v_payment FROM payments WHERE id = p_payment FOR UPDATE;
  IF v_payment.status <> 'captured' OR v_payment.kind <> 'activity' THEN RETURN; END IF;
  SELECT v_payment.amount_cents - coalesce(sum(amount_cents), 0) INTO v_left
    FROM refunds WHERE payment_id = p_payment AND status <> 'cancelled';
  IF v_left > 0 THEN
    INSERT INTO refunds (request_id, payment_id, amount_cents, reason)
    VALUES (v_payment.request_id, p_payment, v_left, p_reason);
  END IF;
END; $$;
--> statement-breakpoint
-- Closing a plan before Booked owes a full refund by any route (member cancel,
-- admin decline, generic transition, cron). A booked plan's refund is worked out
-- with its fee by the cancel-booking route. An open proposal closes with it.
CREATE FUNCTION close_plan_money() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  -- Set for one transaction by a route that knows why; the CHECK on refunds.reason limits it.
  v_reason text := coalesce(nullif(current_setting('wibez.refund_reason', true), ''), 'closed_before_booking');
BEGIN
  UPDATE plan_change_proposals SET status = 'withdrawn', responded_at = now() WHERE request_id = NEW.id AND status = 'open';
  IF OLD.status <> 'booked' THEN
    FOR v_id IN SELECT id FROM payments WHERE request_id = NEW.id AND kind = 'activity' AND status = 'captured' ORDER BY id LOOP
      PERFORM add_full_refund(v_id, v_reason);
    END LOOP;
  END IF;
  RETURN NULL;
END; $$;
--> statement-breakpoint
CREATE TRIGGER refunds_on_close AFTER UPDATE OF status ON activity_requests FOR EACH ROW
  WHEN (NEW.status IN ('cancelled','declined','expired') AND OLD.status NOT IN ('cancelled','declined','expired'))
  EXECUTE FUNCTION close_plan_money();
--> statement-breakpoint
-- Money that lands on a closed plan is owed back in full. The plan row is locked
-- so a capture and a cancellation at the same moment cannot both miss it.
CREATE FUNCTION refund_capture_on_closed_plan() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status request_status;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'captured' THEN RETURN NULL; END IF;
  END IF;
  SELECT status INTO v_status FROM activity_requests WHERE id = NEW.request_id FOR SHARE;
  IF v_status IN ('cancelled','declined','expired') THEN
    PERFORM add_full_refund(NEW.id, CASE WHEN EXISTS (SELECT 1 FROM cancellation_charges WHERE request_id = NEW.request_id)
      THEN 'cancelled_after_booking' ELSE 'closed_before_booking' END);
  END IF;
  RETURN NULL;
END; $$;
--> statement-breakpoint
CREATE TRIGGER payment_capture_on_closed_plan AFTER INSERT OR UPDATE OF status ON payments FOR EACH ROW
  WHEN (NEW.status = 'captured' AND NEW.kind = 'activity') EXECUTE FUNCTION refund_capture_on_closed_plan();
--> statement-breakpoint
CREATE FUNCTION guard_money_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'This money record cannot be edited' USING ERRCODE = 'P0047';
END; $$;
--> statement-breakpoint
CREATE TRIGGER cancellation_charge_immutable BEFORE UPDATE ON cancellation_charges FOR EACH ROW EXECUTE FUNCTION guard_money_record();
--> statement-breakpoint
CREATE TRIGGER deposit_settlement_immutable BEFORE UPDATE ON deposit_settlements FOR EACH ROW EXECUTE FUNCTION guard_money_record();
--> statement-breakpoint
-- A proposal is answered once, and what it offered never changes: an accepted
-- option decides what the plan owes.
CREATE FUNCTION guard_change_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_free text[] := ARRAY['status','chosen_index','responded_by','responded_at'];
BEGIN
  IF OLD.status <> 'open' OR (to_jsonb(NEW) - v_free) IS DISTINCT FROM (to_jsonb(OLD) - v_free) THEN
    RAISE EXCEPTION 'This proposal can no longer be changed' USING ERRCODE = 'P0047';
  END IF;
  RETURN NEW;
END; $$;
--> statement-breakpoint
CREATE TRIGGER change_proposal_guard BEFORE UPDATE ON plan_change_proposals FOR EACH ROW EXECUTE FUNCTION guard_change_proposal();
--> statement-breakpoint
-- 0041's guard, with the same quote rules, and: booking waits for everything the
-- plan owes (net of refunds), and a booked plan closes only with its fee recorded.
CREATE OR REPLACE FUNCTION guard_quote_and_booking_stage() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_due bigint;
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
    v_due := plan_amount_due(NEW.id);
    IF v_due IS NULL OR plan_settled_cents(NEW.id) < v_due THEN
      RAISE EXCEPTION 'Full captured payment is required before booking' USING ERRCODE='P0042';
    END IF;
  ELSIF NEW.status='cancelled' AND OLD.status='booked' THEN
    IF NOT EXISTS (SELECT 1 FROM cancellation_charges WHERE request_id=NEW.id) THEN
      RAISE EXCEPTION 'Record the cancellation fee before cancelling a booked plan' USING ERRCODE='P0048';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
