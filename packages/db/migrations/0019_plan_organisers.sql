ALTER TABLE activity_requests ADD COLUMN organiser_id uuid REFERENCES users(id);
UPDATE activity_requests SET organiser_id=created_by WHERE organiser_id IS NULL;
--> statement-breakpoint
CREATE FUNCTION default_plan_organiser() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.organiser_id:=coalesce(NEW.organiser_id,NEW.created_by); RETURN NEW; END $$;
CREATE TRIGGER activity_default_organiser BEFORE INSERT ON activity_requests
FOR EACH ROW EXECUTE FUNCTION default_plan_organiser();
--> statement-breakpoint
CREATE TABLE plan_organiser_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES activity_requests(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  previous_id uuid NOT NULL REFERENCES users(id),
  next_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
