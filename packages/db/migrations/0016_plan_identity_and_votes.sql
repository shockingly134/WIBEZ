-- 0016_plan_identity_and_votes.sql
--
-- Several plans in one group chat (docs/audit-main-app/MULTIPLE-PLANS.md,
-- docs/architecture/adr/ADR08-plan-versions.md).
--
-- An activity request IS the plan. Quotes, bookings, payments, expenses and
-- attendance already hang off it, and the queue state machine already moves
-- it, so a second "plan" table would only split one thing in two. What it was
-- missing is per-plan identity beyond its id:
--
--   * organiser_id  who finalises this plan. Starts as the creator and moves
--                   independently of group ownership. Must be an active member
--                   whenever it is assigned.
--   * version       the material version. The database bumps it when time,
--                   price, place, activity or booking need changes. A caller
--                   that writes it is asserting the version it read; a
--                   mismatch is P0015 rather than a silent overwrite.
--   * votes are about a version. A material edit supersedes them: they move to
--                   request_vote_history and the plan needs fresh answers, so
--                   nobody is counted in for an evening they did not see.
--   * client_intent_id  one create intent is one plan however often it retries,
--                   while two genuinely separate creates still make two plans.
--
-- And money association that until now was only an application convention:
--   * a booking's quote belongs to that booking's plan
--   * a receipt's booking and quote agree
--   * a WIBEZ-collected share's payment is that member's payment for that plan
--
-- The snapshot beside this file also records migrations 0012-0015, which were
-- hand-written without one; until now `db:generate` re-emitted all of them.
--
-- Error codes, mapped to API errors in apps/api/src/app.ts:
--   P0015 stale plan version            P0016 voter is not an active member
--   P0017 organiser is not an active member
--   P0018 history rows are append-only  P0019 money belongs to another plan

-- ── HELPERS ──────────────────────────────────────────────────────────────────
CREATE FUNCTION is_active_member(p_group_id UUID, p_user_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id AND user_id = p_user_id AND left_at IS NULL
  );
$$;
--> statement-breakpoint

-- ── PLAN IDENTITY ────────────────────────────────────────────────────────────
ALTER TABLE activity_requests
  ADD COLUMN organiser_id     UUID,
  ADD COLUMN version          INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN client_intent_id UUID;
--> statement-breakpoint

-- Every existing plan was organised by whoever created it. Status is not
-- touched, so the queue guard has nothing to say about this.
UPDATE activity_requests SET organiser_id = created_by;
--> statement-breakpoint

ALTER TABLE activity_requests
  ALTER COLUMN organiser_id SET NOT NULL,
  ADD CONSTRAINT activity_requests_organiser_id_users_id_fk
    FOREIGN KEY (organiser_id) REFERENCES users(id),
  ADD CONSTRAINT activity_requests_version_positive CHECK (version >= 1);
--> statement-breakpoint

CREATE INDEX activity_requests_organiser_idx ON activity_requests (organiser_id);
--> statement-breakpoint
CREATE UNIQUE INDEX activity_requests_intent_key
  ON activity_requests (group_id, created_by, client_intent_id)
  WHERE client_intent_id IS NOT NULL;
--> statement-breakpoint

-- What makes an edit material. Copy (title, description, notes) is not: fixing
-- a typo must not make six people vote again. The headcount target is not
-- either — `decide` raises it to the confirmed count, and that is not a new
-- plan. Everything a person agreed to when they said yes is.
CREATE FUNCTION plan_material_changed(o activity_requests, n activity_requests)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT (o.activity_type, o.preferred_windows, o.budget_per_head_cents,
          o.venue_preference, o.needs_booking)
         IS DISTINCT FROM
         (n.activity_type, n.preferred_windows, n.budget_per_head_cents,
          n.venue_preference, n.needs_booking);
$$;
--> statement-breakpoint

CREATE FUNCTION plan_snapshot(r activity_requests) RETURNS JSONB
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'activity_type',         r.activity_type,
    'title',                 r.title,
    'description',           r.description,
    'preferred_windows',     r.preferred_windows,
    'headcount_requested',   r.headcount_requested,
    'budget_per_head_cents', r.budget_per_head_cents,
    'venue_preference',      r.venue_preference,
    'notes',                 r.notes,
    'needs_booking',         r.needs_booking,
    'organiser_id',          r.organiser_id
  );
$$;
--> statement-breakpoint

CREATE FUNCTION plan_before_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.organiser_id := COALESCE(NEW.organiser_id, NEW.created_by);
  -- A plan starts at version 1 whatever the caller sent.
  NEW.version := 1;
  IF NOT is_active_member(NEW.group_id, NEW.organiser_id) THEN
    RAISE EXCEPTION 'The organiser of a plan must be an active member of its group'
      USING ERRCODE = 'P0017';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION plan_before_update() RETURNS TRIGGER LANGUAGE plpgsql AS $$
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
    -- The votes are about to be superseded (plan_after_update), so nobody is
    -- confirmed for the new version yet.
    NEW.headcount_confirmed := 0;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER plan_identity_insert BEFORE INSERT ON activity_requests
  FOR EACH ROW EXECUTE FUNCTION plan_before_insert();
--> statement-breakpoint
CREATE TRIGGER plan_identity_update BEFORE UPDATE ON activity_requests
  FOR EACH ROW EXECUTE FUNCTION plan_before_update();
--> statement-breakpoint

-- ── REVISIONS ────────────────────────────────────────────────────────────────
CREATE TABLE plan_revisions (
  request_id UUID        NOT NULL,
  version    INTEGER     NOT NULL,
  snapshot   JSONB       NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT plan_revisions_request_id_version_pk PRIMARY KEY (request_id, version),
  CONSTRAINT plan_revisions_request_id_activity_requests_id_fk
    FOREIGN KEY (request_id) REFERENCES activity_requests(id) ON DELETE CASCADE
);
--> statement-breakpoint

INSERT INTO plan_revisions (request_id, version, snapshot, created_at)
SELECT r.id, r.version, plan_snapshot(r), r.created_at FROM activity_requests r;
--> statement-breakpoint

-- SECURITY DEFINER so that history is written by this trigger and nothing else:
-- the application role gets SELECT on plan_revisions and request_vote_history,
-- never INSERT (packages/db/sql/app-role.sql).
CREATE FUNCTION plan_record_revision() RETURNS TRIGGER LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  INSERT INTO plan_revisions (request_id, version, snapshot)
  VALUES (NEW.id, NEW.version, plan_snapshot(NEW));
  IF TG_OP = 'UPDATE' THEN
    -- Supersede every answer given to an earlier version. log_request_vote()
    -- files each one in the history as 'superseded'.
    DELETE FROM request_votes WHERE request_id = NEW.id AND plan_version < NEW.version;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER plan_revision_insert AFTER INSERT ON activity_requests
  FOR EACH ROW EXECUTE FUNCTION plan_record_revision();
--> statement-breakpoint
CREATE TRIGGER plan_revision_update AFTER UPDATE ON activity_requests
  FOR EACH ROW WHEN (NEW.version <> OLD.version)
  EXECUTE FUNCTION plan_record_revision();
--> statement-breakpoint

-- ── VERSION-SCOPED VOTES ─────────────────────────────────────────────────────
ALTER TABLE request_votes ADD COLUMN plan_version INTEGER;
--> statement-breakpoint
UPDATE request_votes v SET plan_version = r.version
FROM activity_requests r WHERE r.id = v.request_id;
--> statement-breakpoint
ALTER TABLE request_votes ALTER COLUMN plan_version SET NOT NULL;
--> statement-breakpoint

CREATE FUNCTION vote_before_write() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_version INTEGER;
  v_group   UUID;
BEGIN
  -- FOR SHARE waits out a concurrent material edit, so a vote can never be
  -- stamped with the version that edit is in the middle of superseding.
  SELECT version, group_id INTO v_version, v_group
  FROM activity_requests WHERE id = NEW.request_id FOR SHARE;
  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing plan
  END IF;

  IF TG_OP = 'INSERT' AND NEW.plan_version IS NULL THEN
    NEW.plan_version := v_version;
  ELSIF TG_OP = 'UPDATE' AND NEW.plan_version IS NOT DISTINCT FROM OLD.plan_version THEN
    -- A re-vote that did not name a version is about the current one.
    NEW.plan_version := v_version;
  END IF;

  IF NEW.plan_version <> v_version THEN
    RAISE EXCEPTION 'This vote is for version % of the plan, which is now at version %',
      NEW.plan_version, v_version
      USING ERRCODE = 'P0015',
            HINT = 'Reload the plan and vote on what it says now.';
  END IF;

  IF NOT is_active_member(v_group, NEW.user_id) THEN
    RAISE EXCEPTION 'Only active members of the group can vote on its plans'
      USING ERRCODE = 'P0016';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER request_vote_scope BEFORE INSERT OR UPDATE ON request_votes
  FOR EACH ROW EXECUTE FUNCTION vote_before_write();
--> statement-breakpoint

-- ── VOTE HISTORY ─────────────────────────────────────────────────────────────
CREATE TABLE request_vote_history (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id   UUID        NOT NULL,
  user_id      UUID        NOT NULL,
  plan_version INTEGER     NOT NULL,
  vote         vote        NOT NULL,
  window_prefs JSONB       NOT NULL DEFAULT '[]'::jsonb,
  action       VARCHAR(12) NOT NULL,
  recorded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT request_vote_history_request_id_activity_requests_id_fk
    FOREIGN KEY (request_id) REFERENCES activity_requests(id) ON DELETE CASCADE,
  CONSTRAINT request_vote_history_action_check
    CHECK (action IN ('cast', 'changed', 'withdrawn', 'superseded'))
);
--> statement-breakpoint
CREATE INDEX request_vote_history_request_idx
  ON request_vote_history (request_id, recorded_at);
--> statement-breakpoint

-- Votes that already exist are history too, from the moment they were cast.
INSERT INTO request_vote_history
  (request_id, user_id, plan_version, vote, window_prefs, action, recorded_at)
SELECT request_id, user_id, plan_version, vote, window_prefs, 'cast', voted_at
FROM request_votes;
--> statement-breakpoint

CREATE FUNCTION log_request_vote() RETURNS TRIGGER LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_current INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT version INTO v_current FROM activity_requests WHERE id = OLD.request_id;
    IF NOT FOUND THEN
      RETURN NULL; -- the plan itself is being deleted, and its history with it
    END IF;
    INSERT INTO request_vote_history (request_id, user_id, plan_version, vote, window_prefs, action)
    VALUES (OLD.request_id, OLD.user_id, OLD.plan_version, OLD.vote, OLD.window_prefs,
            CASE WHEN OLD.plan_version < v_current THEN 'superseded' ELSE 'withdrawn' END);
    RETURN NULL;
  END IF;

  -- Tapping the same answer again moves voted_at and nothing else.
  IF TG_OP = 'UPDATE'
     AND (NEW.vote, NEW.window_prefs, NEW.plan_version)
         IS NOT DISTINCT FROM (OLD.vote, OLD.window_prefs, OLD.plan_version) THEN
    RETURN NULL;
  END IF;

  INSERT INTO request_vote_history (request_id, user_id, plan_version, vote, window_prefs, action)
  VALUES (NEW.request_id, NEW.user_id, NEW.plan_version, NEW.vote, NEW.window_prefs,
          CASE TG_OP WHEN 'INSERT' THEN 'cast' ELSE 'changed' END);
  RETURN NULL;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER request_vote_log AFTER INSERT OR UPDATE OR DELETE ON request_votes
  FOR EACH ROW EXECUTE FUNCTION log_request_vote();
--> statement-breakpoint

-- History is append-only. Deleting is left to ON DELETE CASCADE from the plan,
-- which only happens when a whole group is deleted.
CREATE FUNCTION guard_history_append_only() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'P0018';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER plan_revisions_append_only BEFORE UPDATE ON plan_revisions
  FOR EACH ROW EXECUTE FUNCTION guard_history_append_only();
--> statement-breakpoint
CREATE TRIGGER request_vote_history_append_only BEFORE UPDATE ON request_vote_history
  FOR EACH ROW EXECUTE FUNCTION guard_history_append_only();
--> statement-breakpoint

-- ── MONEY STAYS WITH ITS PLAN ────────────────────────────────────────────────
ALTER TABLE quotes ADD CONSTRAINT quotes_id_request_unique UNIQUE (id, request_id);
--> statement-breakpoint
ALTER TABLE bookings ADD CONSTRAINT bookings_id_quote_unique UNIQUE (id, quote_id);
--> statement-breakpoint
ALTER TABLE bookings ADD CONSTRAINT bookings_quote_request_fk
  FOREIGN KEY (quote_id, request_id) REFERENCES quotes(id, request_id) NOT VALID;
--> statement-breakpoint
ALTER TABLE receipts ADD CONSTRAINT receipts_booking_quote_fk
  FOREIGN KEY (booking_id, quote_id) REFERENCES bookings(id, quote_id) NOT VALID;
--> statement-breakpoint

CREATE FUNCTION guard_share_payment() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_payment_user    UUID;
  v_payment_request UUID;
  v_expense_request UUID;
BEGIN
  IF NEW.payment_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT user_id, request_id INTO v_payment_user, v_payment_request
  FROM payments WHERE id = NEW.payment_id;
  SELECT request_id INTO v_expense_request FROM expenses WHERE id = NEW.expense_id;
  IF v_payment_user IS DISTINCT FROM NEW.user_id
     OR v_payment_request IS DISTINCT FROM v_expense_request THEN
    RAISE EXCEPTION 'Payment % is not this member''s payment for this plan', NEW.payment_id
      USING ERRCODE = 'P0019';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER expense_share_payment_guard
  BEFORE INSERT OR UPDATE OF payment_id ON expense_shares
  FOR EACH ROW EXECUTE FUNCTION guard_share_payment();
--> statement-breakpoint

-- New writes are checked from here on regardless. Existing rows are validated
-- where they are clean; where they are not, the migration says so and leaves
-- the constraint NOT VALID rather than failing or discarding money records.
-- This also completes expenses_request_group_fk, which 0012 left NOT VALID.
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
    WHERE conname IN ('bookings_quote_request_fk', 'receipts_booking_quote_fk',
                      'expenses_request_group_fk')
      AND NOT convalidated
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', c.tbl, c.conname);
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE WARNING '% on % left NOT VALID: existing rows violate it. Reconcile them, then run ALTER TABLE % VALIDATE CONSTRAINT %.',
        c.conname, c.tbl, c.tbl, c.conname;
    END;
  END LOOP;
END $$;
