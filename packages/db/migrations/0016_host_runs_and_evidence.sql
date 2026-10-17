-- 0016_host_runs_and_evidence.sql
--
-- Storage for the planned AI host (TEAM-HACKATHON-PLAN-CURRENT WP4,
-- TEAM-DECISION-TREES §6 and §7). The host itself is not built yet; this is
-- what it will persist to, so that its guarantees do not depend on the worker
-- getting every edge case right:
--
--   * one explicit trigger is one run, however often it is retried
--     (host_runs_idempotency_key on group + trigger identity)
--   * a worker claims a run with a lease; a crashed worker's lease expires and
--     another worker reclaims it, up to max_attempts, after which it fails
--   * publishing re-checks what may have changed while the model was thinking:
--     a requester who has left cancels the run, a plan edited since the run
--     read it makes the run stale. Both are decided here, in the trigger, so a
--     direct UPDATE cannot skip them
--   * a finished run is final; a follow-up is a new run
--   * a run, its evidence and its target plan always belong to one group
--   * a factual claim is `supported` only with a source and a checked time,
--     and live availability is never `supported`: nothing in this build can
--     see a venue's bookings
--
-- Error codes:
--   P0020 this worker does not hold the run's lease
--   P0021 illegal change to a host run
--   P0016 (from 0015) requester is not an active member
--   P0018 (from 0015) evidence is append-only

CREATE TYPE host_run_mode AS ENUM ('create', 'update');
--> statement-breakpoint
CREATE TYPE host_run_status AS ENUM
  ('queued', 'running', 'clarifying', 'succeeded', 'failed', 'stale', 'cancelled');
--> statement-breakpoint

-- ── RUNS ─────────────────────────────────────────────────────────────────────
CREATE TABLE host_runs (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id           UUID NOT NULL,
  request_id         UUID,
  mode               host_run_mode NOT NULL,
  requested_by       UUID NOT NULL,
  trigger_message_id UUID,
  idempotency_key    VARCHAR(64) NOT NULL,
  input_version      INTEGER,
  context_cutoff     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status             host_run_status NOT NULL DEFAULT 'queued',
  attempts           INTEGER NOT NULL DEFAULT 0,
  max_attempts       INTEGER NOT NULL DEFAULT 3,
  lease_owner        VARCHAR(100),
  lease_expires_at   TIMESTAMPTZ,
  model              VARCHAR(100),
  result             JSONB,
  error_code         VARCHAR(50),
  error_message      TEXT,
  input_tokens       INTEGER,
  output_tokens      INTEGER,
  cost_microusd      BIGINT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at         TIMESTAMPTZ,
  finished_at        TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT host_runs_id_group_unique UNIQUE (id, group_id),
  CONSTRAINT host_runs_group_id_groups_id_fk
    FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
  CONSTRAINT host_runs_requested_by_users_id_fk
    FOREIGN KEY (requested_by) REFERENCES users(id),
  CONSTRAINT host_runs_trigger_message_id_dev_messages_id_fk
    FOREIGN KEY (trigger_message_id) REFERENCES dev_messages(id) ON DELETE SET NULL,
  -- The target plan is in the run's own group, never another one.
  CONSTRAINT host_runs_request_group_fk
    FOREIGN KEY (request_id, group_id) REFERENCES activity_requests(id, group_id) ON DELETE CASCADE,

  -- An update names the plan and the version it read; a create has neither
  -- until it succeeds and records the plan it made.
  CONSTRAINT host_runs_mode_shape CHECK (
    (mode = 'update' AND request_id IS NOT NULL AND input_version IS NOT NULL) OR
    (mode = 'create' AND input_version IS NULL)
  ),
  CONSTRAINT host_runs_attempts_bounded CHECK (attempts BETWEEN 0 AND max_attempts),
  CONSTRAINT host_runs_max_attempts_positive CHECK (max_attempts BETWEEN 1 AND 10),
  CONSTRAINT host_runs_running_has_lease CHECK (
    status <> 'running' OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)
  ),
  CONSTRAINT host_runs_result_present CHECK (
    status NOT IN ('succeeded', 'clarifying') OR result IS NOT NULL
  ),
  CONSTRAINT host_runs_usage_non_negative CHECK (
    coalesce(input_tokens, 0) >= 0 AND coalesce(output_tokens, 0) >= 0
    AND coalesce(cost_microusd, 0) >= 0
  )
);
--> statement-breakpoint

CREATE UNIQUE INDEX host_runs_idempotency_key ON host_runs (group_id, idempotency_key);
--> statement-breakpoint
CREATE INDEX host_runs_claim_idx   ON host_runs (status, lease_expires_at, created_at);
--> statement-breakpoint
CREATE INDEX host_runs_group_idx   ON host_runs (group_id, created_at);
--> statement-breakpoint
CREATE INDEX host_runs_request_idx ON host_runs (request_id);
--> statement-breakpoint

CREATE FUNCTION host_run_before_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_version INTEGER;
BEGIN
  -- Every run starts at the beginning, whatever the caller sent.
  NEW.status := 'queued';
  NEW.attempts := 0;
  NEW.lease_owner := NULL;
  NEW.lease_expires_at := NULL;
  NEW.result := NULL;
  NEW.started_at := NULL;
  NEW.finished_at := NULL;

  IF NOT is_active_member(NEW.group_id, NEW.requested_by) THEN
    RAISE EXCEPTION 'Only active members of the group can ask its host for a plan'
      USING ERRCODE = 'P0016';
  END IF;

  IF NEW.mode = 'update' AND NEW.request_id IS NOT NULL THEN
    SELECT version INTO v_version FROM activity_requests
    WHERE id = NEW.request_id AND group_id = NEW.group_id;
    IF FOUND THEN
      -- Omitted means "the version that is current now"; a stale one is refused
      -- here rather than discovered after a paid model call.
      IF NEW.input_version IS NULL THEN
        NEW.input_version := v_version;
      ELSIF NEW.input_version <> v_version THEN
        RAISE EXCEPTION 'Plan % is at version %, not %', NEW.request_id, v_version, NEW.input_version
          USING ERRCODE = 'P0015';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION host_run_before_update() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_version INTEGER;
BEGIN
  IF (NEW.id, NEW.group_id, NEW.mode, NEW.requested_by, NEW.idempotency_key,
      NEW.input_version, NEW.context_cutoff, NEW.max_attempts, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.group_id, OLD.mode, OLD.requested_by, OLD.idempotency_key,
      OLD.input_version, OLD.context_cutoff, OLD.max_attempts, OLD.created_at)
     OR (OLD.mode = 'update' AND NEW.request_id IS DISTINCT FROM OLD.request_id) THEN
    RAISE EXCEPTION 'What a run was asked to do cannot change; start a new run'
      USING ERRCODE = 'P0021';
  END IF;

  -- Finished is final. Usage (model, tokens, cost) may still be recorded: a
  -- failed call still cost money.
  IF OLD.status NOT IN ('queued', 'running') THEN
    IF (NEW.status, NEW.result, NEW.request_id, NEW.attempts, NEW.error_code)
       IS DISTINCT FROM (OLD.status, OLD.result, OLD.request_id, OLD.attempts, OLD.error_code) THEN
      RAISE EXCEPTION 'Run % has finished as %; start a new run instead', OLD.id, OLD.status
        USING ERRCODE = 'P0021';
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'queued'  AND NEW.status IN ('running', 'cancelled')) OR
       (OLD.status = 'running' AND NEW.status IN
          ('queued', 'succeeded', 'clarifying', 'failed', 'stale', 'cancelled'))
     ) THEN
    RAISE EXCEPTION 'A run cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'P0021';
  END IF;

  -- Publishing: is the answer still wanted, and still about the same plan?
  IF NEW.status IN ('succeeded', 'clarifying') THEN
    IF NOT is_active_member(NEW.group_id, NEW.requested_by) THEN
      NEW.status := 'cancelled';
      NEW.error_code := 'requester_not_member';
    ELSIF NEW.mode = 'update' THEN
      -- FOR SHARE holds off a concurrent edit until this transaction, which is
      -- where the caller applies the draft, has committed.
      SELECT version INTO v_version FROM activity_requests
      WHERE id = NEW.request_id FOR SHARE;
      IF v_version IS DISTINCT FROM NEW.input_version THEN
        NEW.status := 'stale';
        NEW.error_code := 'plan_changed';
      END IF;
    END IF;
    -- A create that is not published did not make a plan.
    IF NEW.status NOT IN ('succeeded', 'clarifying') AND NEW.mode = 'create' THEN
      NEW.request_id := OLD.request_id;
    END IF;
  END IF;

  IF NEW.status NOT IN ('queued', 'running') THEN
    NEW.finished_at := coalesce(NEW.finished_at, NOW());
    NEW.lease_owner := NULL;
    NEW.lease_expires_at := NULL;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;
--> statement-breakpoint

CREATE TRIGGER host_run_insert BEFORE INSERT ON host_runs
  FOR EACH ROW EXECUTE FUNCTION host_run_before_insert();
--> statement-breakpoint
CREATE TRIGGER host_run_update BEFORE UPDATE ON host_runs
  FOR EACH ROW EXECUTE FUNCTION host_run_before_update();
--> statement-breakpoint

-- Claims the oldest available run. SKIP LOCKED means two workers never take the
-- same run; an expired lease makes a run available again until its attempts
-- are spent, and then it fails rather than retrying forever.
CREATE FUNCTION claim_host_run(p_worker TEXT, p_lease_seconds INTEGER DEFAULT 120)
RETURNS SETOF host_runs LANGUAGE plpgsql AS $$
DECLARE
  v_id UUID;
BEGIN
  UPDATE host_runs
  SET status = 'failed', error_code = 'attempts_exhausted',
      error_message = 'The run was not finished within its allowed attempts.'
  WHERE status = 'running' AND lease_expires_at <= NOW() AND attempts >= max_attempts;

  SELECT id INTO v_id FROM host_runs
  WHERE status = 'queued'
     OR (status = 'running' AND lease_expires_at <= NOW() AND attempts < max_attempts)
  ORDER BY created_at, id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF v_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE host_runs
  SET status = 'running', attempts = attempts + 1, lease_owner = p_worker,
      lease_expires_at = NOW() + make_interval(secs => p_lease_seconds),
      started_at = coalesce(started_at, NOW())
  WHERE id = v_id
  RETURNING *;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION assert_host_run_lease(p_run_id UUID, p_worker TEXT) RETURNS host_runs
LANGUAGE plpgsql AS $$
DECLARE
  r host_runs;
BEGIN
  SELECT * INTO r FROM host_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'running' OR r.lease_owner IS DISTINCT FROM p_worker
     OR r.lease_expires_at <= NOW() THEN
    RAISE EXCEPTION 'Worker % does not hold run %', p_worker, p_run_id
      USING ERRCODE = 'P0020',
            HINT = 'The lease expired or another worker reclaimed the run. Discard this result.';
  END IF;
  RETURN r;
END;
$$;
--> statement-breakpoint

CREATE FUNCTION extend_host_run_lease(p_run_id UUID, p_worker TEXT, p_lease_seconds INTEGER DEFAULT 120)
RETURNS SETOF host_runs LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_host_run_lease(p_run_id, p_worker);
  RETURN QUERY
  UPDATE host_runs SET lease_expires_at = NOW() + make_interval(secs => p_lease_seconds)
  WHERE id = p_run_id RETURNING *;
END;
$$;
--> statement-breakpoint

-- Ends a run the worker holds. Asking for 'succeeded' or 'clarifying' may come
-- back 'stale' or 'cancelled' — read the returned row, and publish only if it
-- says 'succeeded'. Call it in the same transaction that applies the draft.
CREATE FUNCTION finish_host_run(
  p_run_id        UUID,
  p_worker        TEXT,
  p_outcome       host_run_status,
  p_result        JSONB DEFAULT NULL,
  p_request_id    UUID  DEFAULT NULL,
  p_error_code    TEXT  DEFAULT NULL,
  p_error_message TEXT  DEFAULT NULL
) RETURNS SETOF host_runs LANGUAGE plpgsql AS $$
DECLARE
  r host_runs;
BEGIN
  IF p_outcome NOT IN ('succeeded', 'clarifying', 'failed') THEN
    RAISE EXCEPTION 'A worker finishes a run as succeeded, clarifying or failed, not %', p_outcome
      USING ERRCODE = 'P0021';
  END IF;
  r := assert_host_run_lease(p_run_id, p_worker);

  RETURN QUERY
  UPDATE host_runs
  SET status        = p_outcome,
      result        = coalesce(p_result, result),
      request_id    = CASE WHEN r.mode = 'create' THEN coalesce(p_request_id, request_id)
                           ELSE request_id END,
      error_code    = p_error_code,
      error_message = p_error_message
  WHERE id = p_run_id
  RETURNING *;
END;
$$;
--> statement-breakpoint

-- ── ACTIONS BELONG TO A RUN ──────────────────────────────────────────────────
ALTER TABLE host_actions ADD COLUMN run_id UUID;
--> statement-breakpoint
ALTER TABLE host_actions ADD CONSTRAINT host_actions_run_id_host_runs_id_fk
  FOREIGN KEY (run_id) REFERENCES host_runs(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX host_actions_run_idx ON host_actions (run_id);
--> statement-breakpoint

-- ── EVIDENCE ─────────────────────────────────────────────────────────────────
CREATE TABLE plan_evidence (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id     UUID NOT NULL,
  run_id       UUID NOT NULL,
  request_id   UUID,
  plan_version INTEGER,
  claim_kind   VARCHAR(20) NOT NULL,
  claim        TEXT NOT NULL,
  support      VARCHAR(12) NOT NULL,
  source_url   TEXT,
  source_title VARCHAR(300),
  excerpt      VARCHAR(1000),
  retrieved_at TIMESTAMPTZ,
  amount_cents INTEGER,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT plan_evidence_run_group_fk
    FOREIGN KEY (run_id, group_id) REFERENCES host_runs(id, group_id) ON DELETE CASCADE,
  CONSTRAINT plan_evidence_request_group_fk
    FOREIGN KEY (request_id, group_id) REFERENCES activity_requests(id, group_id) ON DELETE CASCADE,

  CONSTRAINT plan_evidence_kind CHECK (claim_kind IN
    ('venue', 'price', 'opening_hours', 'availability', 'location', 'other')),
  CONSTRAINT plan_evidence_support CHECK (support IN ('supported', 'unknown', 'unsupported')),
  -- A link alone does not make a claim true, but no link certainly does not.
  CONSTRAINT plan_evidence_supported_has_source CHECK (
    support <> 'supported' OR (source_url IS NOT NULL AND retrieved_at IS NOT NULL)
  ),
  -- Decision tree §7: without authorised live booking evidence — which this
  -- build does not have — availability is unknown. Revisit with ADR12.
  CONSTRAINT plan_evidence_availability_never_supported CHECK (
    claim_kind <> 'availability' OR support <> 'supported'
  ),
  CONSTRAINT plan_evidence_amount_is_price CHECK (
    amount_cents IS NULL OR (claim_kind = 'price' AND amount_cents >= 0)
  ),
  CONSTRAINT plan_evidence_version_with_plan CHECK (
    (request_id IS NULL) = (plan_version IS NULL)
  )
);
--> statement-breakpoint
CREATE INDEX plan_evidence_run_idx     ON plan_evidence (run_id);
--> statement-breakpoint
CREATE INDEX plan_evidence_request_idx ON plan_evidence (request_id, plan_version);
--> statement-breakpoint
CREATE TRIGGER plan_evidence_append_only BEFORE UPDATE ON plan_evidence
  FOR EACH ROW EXECUTE FUNCTION guard_history_append_only();
