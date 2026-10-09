-- Reconcile any existing duplicate revisions explicitly before applying this
-- unique index. Never silently discard monetary records.
CREATE UNIQUE INDEX expenses_one_revision ON expenses(supersedes) WHERE supersedes IS NOT NULL;
--> statement-breakpoint
ALTER TABLE activity_requests ADD CONSTRAINT activity_requests_id_group_unique UNIQUE(id, group_id);
--> statement-breakpoint
ALTER TABLE expenses ADD CONSTRAINT expenses_request_group_fk
  FOREIGN KEY(request_id, group_id) REFERENCES activity_requests(id, group_id) NOT VALID;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_settlement_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('confirmed', 'cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Confirmed and cancelled settlements are terminal' USING ERRCODE = 'P0012';
  END IF;
  IF (NEW.group_id, NEW.from_user_id, NEW.to_user_id, NEW.amount_cents, NEW.method, NEW.idempotency_key)
      IS DISTINCT FROM
     (OLD.group_id, OLD.from_user_id, OLD.to_user_id, OLD.amount_cents, OLD.method, OLD.idempotency_key) THEN
    RAISE EXCEPTION 'Settlement monetary details are immutable' USING ERRCODE = 'P0012';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER settlement_transition_guard BEFORE UPDATE ON settlements
  FOR EACH ROW EXECUTE FUNCTION guard_settlement_transition();
