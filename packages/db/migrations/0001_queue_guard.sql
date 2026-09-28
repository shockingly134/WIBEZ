-- 0001_queue_guard.sql
--
-- Postgres owns the request state machine (DECISIONS.md, 2026-08-25).
--   * transition_request() holds the legal-transition table and the actor rules.
--   * guard_request_status() rejects any status write that did not come through it.
--   * apps/api/src/services/request-queue.ts is a thin wrapper with no rules of its own.
--
-- Error codes are stable and are mapped to API error codes by that wrapper:
--   P0001 direct status write   P0002 request not found   P0003 actor not permitted
--   P0004 illegal transition    P0005 admin required

-- ── GUARD TRIGGER ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION guard_request_status()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF current_setting('wibez.transition_in_progress', true) = 'true' THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION
      'Direct update to activity_requests.status is forbidden. Use transition_request().'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER activity_request_status_guard
  BEFORE UPDATE ON activity_requests
  FOR EACH ROW
  EXECUTE FUNCTION guard_request_status();
--> statement-breakpoint

-- ── LEGAL TRANSITIONS ────────────────────────────────────────────────────────
-- One row per legal move. Kept as a table rather than a CASE block so the
-- admin console and the tests can both read the rules instead of restating them.
--
--   actor_scope 'member' → any active member of the group, or a platform admin
--   actor_scope 'admin'  → platform admin only (users.role = 'admin')
--   actor_scope 'system' → cron only; call with p_actor_id = NULL

CREATE TABLE request_transitions (
  from_status  request_status NOT NULL,
  to_status    request_status NOT NULL,
  actor_scope  VARCHAR(10)    NOT NULL CHECK (actor_scope IN ('member', 'admin', 'system')),
  note         TEXT,
  PRIMARY KEY (from_status, to_status)
);
--> statement-breakpoint

INSERT INTO request_transitions (from_status, to_status, actor_scope, note) VALUES
  -- the group composes and decides
  ('draft',        'voting',       'member', 'host opens the vote'),
  ('draft',        'queued',       'member', 'manual submit, no vote needed'),
  ('draft',        'self_serve',   'member', 'needs_booking = false'),
  ('draft',        'cancelled',    'member', NULL),
  ('voting',       'queued',       'member', 'confirmed headcount reached 50%'),
  ('voting',       'self_serve',   'member', 'group decided it needs no booking'),
  ('voting',       'declined',     'admin',  'too_late auto-decline'),
  ('voting',       'expired',      'system', 'vote never reached quorum'),
  ('voting',       'cancelled',    'member', NULL),
  -- the console works the queue
  ('queued',       'under_review', 'admin',  NULL),
  ('queued',       'held',         'admin',  'unresolved report on the group'),
  ('queued',       'declined',     'admin',  NULL),
  ('queued',       'expired',      'system', 'earliest window passed'),
  ('queued',       'cancelled',    'member', NULL),
  ('under_review', 'quoted',       'admin',  NULL),
  ('under_review', 'info_needed',  'admin',  NULL),
  ('under_review', 'queued',       'admin',  'put back without a decision'),
  ('under_review', 'held',         'admin',  NULL),
  ('under_review', 'declined',     'admin',  NULL),
  ('under_review', 'cancelled',    'member', NULL),
  ('info_needed',  'under_review', 'admin',  'group answered'),
  ('info_needed',  'queued',       'admin',  NULL),
  ('info_needed',  'declined',     'admin',  NULL),
  ('info_needed',  'expired',      'system', 'group never answered'),
  ('info_needed',  'cancelled',    'member', NULL),
  ('held',         'queued',       'admin',  'report resolved'),
  ('held',         'declined',     'admin',  NULL),
  ('held',         'cancelled',    'member', NULL),
  -- money
  ('quoted',       'accepted',     'member', 'group accepts the quote'),
  ('quoted',       'declined',     'admin',  'admin withdraws'),
  ('quoted',       'expired',      'system', 'unanswered past quotes.expires_at'),
  ('quoted',       'cancelled',    'member', NULL),
  ('accepted',     'booked',       'admin',  'bookings.status = confirmed'),
  ('accepted',     'declined',     'admin',  'booking fell through'),
  ('accepted',     'cancelled',    'member', NULL),
  ('booked',       'cancelled',    'admin',  'cancelled after booking; refund path'),
  ('self_serve',   'cancelled',    'member', NULL);
--> statement-breakpoint

-- ── TRANSITION FUNCTION ──────────────────────────────────────────────────────
-- p_actor_id NULL means the system (cron). Only 'system'-scope moves accept it.
CREATE OR REPLACE FUNCTION transition_request(
  p_request_id UUID,
  p_new_status request_status,
  p_actor_id   UUID,
  p_reason     TEXT DEFAULT NULL
) RETURNS activity_requests LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_req      activity_requests;
  v_scope    VARCHAR(10);
  v_is_admin BOOLEAN := FALSE;
  v_is_member BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_req FROM activity_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'activity_request % not found', p_request_id USING ERRCODE = 'P0002';
  END IF;

  SELECT actor_scope INTO v_scope
  FROM request_transitions
  WHERE from_status = v_req.status AND to_status = p_new_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Illegal status transition: % -> %', v_req.status, p_new_status
      USING ERRCODE = 'P0004';
  END IF;

  IF p_actor_id IS NULL THEN
    -- Only the system may act without an actor, and only on system-scope moves.
    IF v_scope <> 'system' THEN
      RAISE EXCEPTION 'Transition % -> % requires an actor', v_req.status, p_new_status
        USING ERRCODE = 'P0003';
    END IF;
  ELSE
    SELECT (role = 'admin') INTO v_is_admin FROM users
    WHERE id = p_actor_id AND deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Actor % not found', p_actor_id USING ERRCODE = 'P0003';
    END IF;

    SELECT TRUE INTO v_is_member FROM group_members
    WHERE group_id = v_req.group_id AND user_id = p_actor_id AND left_at IS NULL;
    v_is_member := COALESCE(v_is_member, FALSE);

    IF v_scope = 'admin' AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Transition % -> % requires a platform admin',
        v_req.status, p_new_status USING ERRCODE = 'P0005';
    END IF;

    -- 'system' moves may also be forced by an admin (manual expiry in the console).
    IF v_scope = 'system' AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Transition % -> % is system-only', v_req.status, p_new_status
        USING ERRCODE = 'P0005';
    END IF;

    IF v_scope = 'member' AND NOT v_is_member AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Actor % is not an active member of this group', p_actor_id
        USING ERRCODE = 'P0003';
    END IF;
  END IF;

  PERFORM set_config('wibez.transition_in_progress', 'true', true);

  UPDATE activity_requests
  SET
    status           = p_new_status,
    admin_id         = CASE WHEN v_scope = 'admin' THEN p_actor_id ELSE admin_id END,
    decline_reason   = CASE WHEN p_new_status = 'declined' THEN p_reason ELSE decline_reason END,
    held_reason      = CASE WHEN p_new_status = 'held'     THEN p_reason ELSE held_reason END,
    queued_at        = CASE WHEN p_new_status = 'queued' AND queued_at IS NULL
                            THEN NOW() ELSE queued_at END,
    first_touched_at = CASE WHEN p_new_status = 'under_review' AND first_touched_at IS NULL
                            THEN NOW() ELSE first_touched_at END,
    resolved_at      = CASE WHEN p_new_status IN
                              ('booked','declined','expired','self_serve','cancelled')
                            THEN NOW() ELSE resolved_at END,
    updated_at       = NOW()
  WHERE id = p_request_id;

  PERFORM set_config('wibez.transition_in_progress', 'false', true);

  SELECT * INTO v_req FROM activity_requests WHERE id = p_request_id;
  RETURN v_req;
END;
$$;
--> statement-breakpoint

-- ── RECEIPTS ARE IMMUTABLE (ARCHITECTURE §9 rule 7) ──────────────────────────
-- A correction is a new receipt whose `supersedes` points at the old one.
CREATE OR REPLACE FUNCTION guard_receipt_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Receipts are immutable once issued. Issue a new receipt with supersedes = %.',
    OLD.id USING ERRCODE = 'P0006';
END;
$$;
--> statement-breakpoint

CREATE TRIGGER receipts_immutable
  BEFORE UPDATE OR DELETE ON receipts
  FOR EACH ROW
  EXECUTE FUNCTION guard_receipt_immutable();
--> statement-breakpoint

-- ── ROW-LEVEL SECURITY ───────────────────────────────────────────────────────
-- These policies are correct but are NOT yet load-bearing. The API connects as
-- the tables' owner, and an owner bypasses its own policies unless
-- FORCE ROW LEVEL SECURITY is set, so authorisation today lives entirely in
-- application code (see apps/api/src/db.ts for what closing that gap needs).
-- The intended runtime contract, once a non-owner role exists: the API sets
-- `app.current_user_id` per request via SET LOCAL, and `app.is_admin` for
-- console requests, after checking users.role server-side.
--
-- Policies are FOR ALL, not FOR SELECT: a table with RLS on and only a SELECT
-- policy silently rejects every INSERT and UPDATE.

CREATE OR REPLACE FUNCTION app_current_user() RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::UUID;
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_is_admin() RETURNS BOOLEAN
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('app.is_admin', true) = 'true', FALSE);
$$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_in_group(p_group_id UUID) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT app_is_admin() OR EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id
      AND user_id  = app_current_user()
      AND left_at IS NULL
  );
$$;
--> statement-breakpoint

ALTER TABLE groups             ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE group_members      ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE threads            ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE activity_requests  ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE request_votes      ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE host_actions       ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- A group is visible to its members; a new group is insertable by its creator.
CREATE POLICY groups_member_all ON groups FOR ALL
  USING      (app_in_group(id))
  WITH CHECK (app_in_group(id) OR created_by = app_current_user());
--> statement-breakpoint

-- Membership rows are visible to fellow members; you may insert your own
-- (that is what accepting an invite does).
CREATE POLICY group_members_all ON group_members FOR ALL
  USING      (app_in_group(group_id) OR user_id = app_current_user())
  WITH CHECK (app_in_group(group_id) OR user_id = app_current_user());
--> statement-breakpoint

CREATE POLICY threads_member_all ON threads FOR ALL
  USING (app_in_group(group_id)) WITH CHECK (app_in_group(group_id));
--> statement-breakpoint

CREATE POLICY activity_requests_member_all ON activity_requests FOR ALL
  USING (app_in_group(group_id)) WITH CHECK (app_in_group(group_id));
--> statement-breakpoint

CREATE POLICY request_votes_member_all ON request_votes FOR ALL
  USING (EXISTS (SELECT 1 FROM activity_requests r
                 WHERE r.id = request_id AND app_in_group(r.group_id)))
  WITH CHECK (user_id = app_current_user() OR app_is_admin());
--> statement-breakpoint

CREATE POLICY host_actions_member_all ON host_actions FOR ALL
  USING (app_in_group(group_id)) WITH CHECK (app_in_group(group_id));
