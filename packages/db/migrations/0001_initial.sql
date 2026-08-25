-- 0001_initial.sql

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ── STATUS ENUM ──────────────────────────────────────────────────────────────
CREATE TYPE booking_request_status AS ENUM (
  'draft', 'submitted', 'quoted', 'confirmed', 'declined', 'cancelled'
);

-- ── GROUPS ───────────────────────────────────────────────────────────────────
CREATE TABLE groups (
  id            UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  name          VARCHAR(100) NOT NULL,
  avatar_url    TEXT,
  kind          VARCHAR(20) NOT NULL DEFAULT 'invite'
                CHECK (kind IN ('invite', 'matched')),
  created_by    UUID        NOT NULL,
  neighbourhood VARCHAR(100),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at   TIMESTAMPTZ
);

-- ── GROUP MEMBERS ─────────────────────────────────────────────────────────────
CREATE TABLE group_members (
  group_id      UUID        NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id       UUID        NOT NULL,
  role          VARCHAR(20) NOT NULL DEFAULT 'member'
                CHECK (role IN ('owner', 'admin', 'member')),
  verified_18   BOOLEAN     NOT NULL DEFAULT FALSE,
  joined_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at       TIMESTAMPTZ,
  PRIMARY KEY (group_id, user_id)
);

-- ── MESSAGES (anchor; Firestore holds content) ───────────────────────────────
CREATE TABLE messages (
  id            UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
  group_id      UUID        NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  firestore_path TEXT       NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── BOOKING REQUESTS ─────────────────────────────────────────────────────────
CREATE TABLE booking_requests (
  id              UUID                   PRIMARY KEY DEFAULT uuid_generate_v4(),
  group_id        UUID                   NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  created_by      UUID                   NOT NULL,
  payload         JSONB                  NOT NULL DEFAULT '{}',
  priority_score  NUMERIC(5, 4)          NOT NULL DEFAULT 0,
  status          booking_request_status NOT NULL DEFAULT 'draft',
  submitted_at    TIMESTAMPTZ,
  quoted_at       TIMESTAMPTZ,
  confirmed_at    TIMESTAMPTZ,
  declined_at     TIMESTAMPTZ,
  cancelled_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ            NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ            NOT NULL DEFAULT NOW()
);

-- ── TRIGGER: block direct status writes ──────────────────────────────────────
-- The guard checks a session variable set only by transition_request().
-- Any UPDATE that changes status without the session flag raises.
CREATE OR REPLACE FUNCTION guard_booking_request_status()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    IF current_setting('wibez.transition_in_progress', true) = 'true' THEN
      RETURN NEW;  -- called from transition_request(), allow it
    END IF;
    RAISE EXCEPTION
      'Direct update to booking_requests.status is forbidden. Use transition_request().'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER booking_request_status_guard
  BEFORE UPDATE ON booking_requests
  FOR EACH ROW
  EXECUTE FUNCTION guard_booking_request_status();

-- ── TRANSITION FUNCTION (SECURITY DEFINER) ────────────────────────────────────
-- Legal moves: draft→submitted, submitted→quoted, quoted→confirmed,
--              quoted→declined, any non-terminal→cancelled.
-- Past 'submitted' (i.e. quoted/confirmed/declined) requires role 'admin'|'owner'.
CREATE OR REPLACE FUNCTION transition_request(
  p_request_id  UUID,
  p_new_status  booking_request_status,
  p_actor_id    UUID
) RETURNS booking_requests LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_req         booking_requests;
  v_role        VARCHAR(20);
BEGIN
  SELECT * INTO v_req
  FROM booking_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking_request % not found', p_request_id
      USING ERRCODE = 'P0002';
  END IF;

  SELECT role INTO v_role
  FROM group_members
  WHERE group_id = v_req.group_id
    AND user_id  = p_actor_id
    AND left_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Actor % is not an active member of this group', p_actor_id
      USING ERRCODE = 'P0003';
  END IF;

  -- Legal transition table
  IF NOT (
    (v_req.status = 'draft'     AND p_new_status = 'submitted') OR
    (v_req.status = 'submitted' AND p_new_status = 'quoted'   ) OR
    (v_req.status = 'quoted'    AND p_new_status = 'confirmed') OR
    (v_req.status = 'quoted'    AND p_new_status = 'declined' ) OR
    (v_req.status NOT IN ('confirmed', 'declined', 'cancelled')
                        AND p_new_status = 'cancelled')
  ) THEN
    RAISE EXCEPTION 'Illegal status transition: % → %', v_req.status, p_new_status
      USING ERRCODE = 'P0004';
  END IF;

  -- Admin-only past submitted
  IF p_new_status IN ('quoted', 'confirmed', 'declined')
     AND v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only group owner/admin may transition to %', p_new_status
      USING ERRCODE = 'P0005';
  END IF;

  -- Set the session flag so the trigger allows this write
  PERFORM set_config('wibez.transition_in_progress', 'true', true);

  UPDATE booking_requests
  SET
    status       = p_new_status,
    submitted_at = CASE WHEN p_new_status = 'submitted' THEN NOW() ELSE submitted_at END,
    quoted_at    = CASE WHEN p_new_status = 'quoted'    THEN NOW() ELSE quoted_at    END,
    confirmed_at = CASE WHEN p_new_status = 'confirmed' THEN NOW() ELSE confirmed_at END,
    declined_at  = CASE WHEN p_new_status = 'declined'  THEN NOW() ELSE declined_at  END,
    cancelled_at = CASE WHEN p_new_status = 'cancelled' THEN NOW() ELSE cancelled_at END,
    updated_at   = NOW()
  WHERE id = p_request_id;

  PERFORM set_config('wibez.transition_in_progress', 'false', true);

  SELECT * INTO v_req FROM booking_requests WHERE id = p_request_id;
  RETURN v_req;
END;
$$;

-- ── ROW-LEVEL SECURITY ────────────────────────────────────────────────────────
-- The API sets `app.current_user_id` via SET LOCAL before each request.
-- Members see only rows belonging to their groups.
-- Admin console bypasses RLS by connecting as the admin DB role (handled in API).

ALTER TABLE groups          ENABLE ROW LEVEL SECURITY;
ALTER TABLE group_members   ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages        ENABLE ROW LEVEL SECURITY;
ALTER TABLE booking_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY groups_member_read ON groups
  FOR SELECT
  USING (
    id IN (
      SELECT group_id FROM group_members
      WHERE user_id  = current_setting('app.current_user_id', true)::UUID
        AND left_at IS NULL
    )
  );

CREATE POLICY group_members_member_read ON group_members
  FOR SELECT
  USING (
    group_id IN (
      SELECT group_id FROM group_members gm2
      WHERE gm2.user_id = current_setting('app.current_user_id', true)::UUID
        AND gm2.left_at IS NULL
    )
  );

CREATE POLICY messages_member_read ON messages
  FOR SELECT
  USING (
    group_id IN (
      SELECT group_id FROM group_members
      WHERE user_id = current_setting('app.current_user_id', true)::UUID
        AND left_at IS NULL
    )
  );

CREATE POLICY booking_requests_member_read ON booking_requests
  FOR SELECT
  USING (
    group_id IN (
      SELECT group_id FROM group_members
      WHERE user_id = current_setting('app.current_user_id', true)::UUID
        AND left_at IS NULL
    )
  );
