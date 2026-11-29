-- Votes survive a confirmed-plan change (docs/PLAN-LIFECYCLE.md, "Headcount and
-- the booking note": votes keep showing who is going).
--
-- A material edit while voting still supersedes every vote (0016): people said
-- yes to something else. Two changes are not that kind of edit, and the API
-- marks them with the transaction-local setting wibez.carry_votes = 'on':
--   * the organiser naming the venue when confirming at Review (/decide);
--   * an organiser's quote change of time or number after Review.
-- The plan still gets a new version and a plan_revisions row, so the history
-- shows the change; the votes are moved onto the new version instead of being
-- deleted, and the "in" count is kept.
CREATE OR REPLACE FUNCTION plan_before_update() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  -- Writing `version` is a compare-and-set: the caller says which version it
  -- read. It is never how a new version is chosen; that is below.
  IF NEW.version IS DISTINCT FROM OLD.version THEN
    RAISE EXCEPTION 'Plan % is at version %, not %', OLD.id, OLD.version, NEW.version
      USING ERRCODE = 'P0015',
            HINT = 'Reload the plan and apply the change to the current version.';
  END IF;

  IF NEW.organiser_id IS DISTINCT FROM OLD.organiser_id
     AND NOT is_active_member(NEW.group_id, NEW.organiser_id) THEN
    RAISE EXCEPTION 'The organiser of a plan must be an active member of its group'
      USING ERRCODE = 'P0017';
  END IF;

  IF plan_material_changed(OLD, NEW) THEN
    NEW.version := OLD.version + 1;
    -- Superseded votes leave nobody confirmed for the new version; carried
    -- votes keep the count they had.
    IF coalesce(current_setting('wibez.carry_votes', true), '') <> 'on' THEN
      NEW.headcount_confirmed := 0;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION plan_record_revision() RETURNS TRIGGER LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO plan_revisions (request_id, version, snapshot)
  VALUES (NEW.id, NEW.version, plan_snapshot(NEW));
  IF TG_OP = 'UPDATE' THEN
    IF coalesce(current_setting('wibez.carry_votes', true), '') = 'on' THEN
      UPDATE request_votes SET plan_version = NEW.version
      WHERE request_id = NEW.id AND plan_version < NEW.version;
    ELSE
      -- Supersede every answer given to an earlier version. log_request_vote()
      -- files each one in the history as 'superseded'.
      DELETE FROM request_votes WHERE request_id = NEW.id AND plan_version < NEW.version;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
