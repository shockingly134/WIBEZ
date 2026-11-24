-- Prepared web evidence is short-lived: never accept client-supplied sources.
ALTER TABLE suggestion_sets ADD COLUMN generating_stage varchar(20);
--> statement-breakpoint
UPDATE suggestion_sets SET generating_stage = 'searching' WHERE generating_version IS NOT NULL;
--> statement-breakpoint
ALTER TABLE suggestion_sets ADD CONSTRAINT suggestion_sets_generation_stage_valid CHECK (
  (generating_version IS NULL AND generating_stage IS NULL) OR
  (generating_version IS NOT NULL AND generating_stage IS NOT NULL AND generating_stage IN ('searching','awaiting_model'))
);
--> statement-breakpoint
CREATE TABLE suggestion_run_sources (
  run_id uuid NOT NULL REFERENCES host_runs(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 9),
  url text NOT NULL,
  title varchar(300) NOT NULL,
  content varchar(1500) NOT NULL,
  CONSTRAINT suggestion_run_sources_run_id_position_pk PRIMARY KEY(run_id, position)
);
--> statement-breakpoint
ALTER TABLE suggestion_run_sources ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Sources must also disappear when the requester leaves a shared group.
CREATE FUNCTION purge_departed_suggestion_sources() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM suggestion_run_sources WHERE run_id IN
    (SELECT id FROM host_runs WHERE group_id = NEW.group_id AND requested_by = NEW.user_id);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER group_member_departure_purges_suggestion_sources AFTER UPDATE OF left_at ON group_members
  FOR EACH ROW WHEN (NEW.left_at IS NOT NULL) EXECUTE FUNCTION purge_departed_suggestion_sources();
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION purge_departed_suggestion_sources() FROM PUBLIC;
