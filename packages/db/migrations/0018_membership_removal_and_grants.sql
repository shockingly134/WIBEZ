-- 0018_membership_removal_and_grants.sql
--
-- 1. Removal is not leaving (ADR06).
--
--    Both used to be `left_at` and nothing else, so a member an owner had
--    removed could walk straight back in through any invite link that was
--    still live — including the one they were removed for sharing. The
--    decision tree says a removed member must not silently regain membership;
--    `removed_at` is what lets the invite acceptance tell the two apart. A
--    removed member rejoins through an invite created after the removal, which
--    is an owner or admin deliberately asking them back.
--
-- 2. SECURITY DEFINER functions are not for everyone (scaffold audit B05).
--
--    Postgres grants EXECUTE on new functions to PUBLIC. transition_request()
--    runs as its owner and trusts the actor id it is given, so any role that
--    can connect could move any request as any admin. The API connects as the
--    owner today and keeps working; packages/db/sql/app-role.sql grants
--    EXECUTE to the application role explicitly.

ALTER TABLE group_members
  ADD COLUMN removed_at TIMESTAMPTZ,
  ADD COLUMN removed_by UUID;
--> statement-breakpoint
ALTER TABLE group_members
  ADD CONSTRAINT group_members_removed_by_users_id_fk
    FOREIGN KEY (removed_by) REFERENCES users(id),
  -- Removed means gone, and a removal always says who did it.
  ADD CONSTRAINT group_members_removed_has_left CHECK (removed_at IS NULL OR left_at IS NOT NULL),
  ADD CONSTRAINT group_members_removed_by_with_at CHECK ((removed_at IS NULL) = (removed_by IS NULL));
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION transition_request(UUID, request_status, UUID, TEXT) FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_in_group(UUID) FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION log_request_vote() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION plan_record_revision() FROM PUBLIC;
--> statement-breakpoint

-- 3. A least-privilege application role (backlog F04).
--
--    The API connects as the tables' owner, which can do anything — including
--    disabling the very triggers that guard the queue and the ledger. This
--    grants a role exactly what the API uses, so that connecting as it makes
--    these rules something the application cannot switch off:
--
--      * no DDL: it owns nothing, so it cannot ALTER, DISABLE TRIGGER or DROP
--      * no direct status writes: it may INSERT and UPDATE every column of
--        activity_requests except `status`, which only transition_request()
--        (SECURITY DEFINER) can move. This closes scaffold audit B06, where a
--        caller could set wibez.transition_in_progress and skip the guard.
--      * history is read-only: plan_revisions and request_vote_history are
--        written by SECURITY DEFINER triggers, never by the application
--      * receipts and evidence are insert-only; request_transitions read-only
--
--    Create the role first (CREATE ROLE wibez_app LOGIN PASSWORD '...', or in
--    the Neon console), then run SELECT grant_app_role('wibez_app'). Re-run it
--    after any migration that adds a table or function; it converges.
--
--    Row-level security is not load-bearing yet (apps/api/src/db.ts): the API
--    does not set app.current_user_id, so the policies would hide every row.
--    Rather than BYPASSRLS, which needs a superuser, each policied table gets
--    an explicit unrestricted policy for this role. Dropping those is part of
--    making RLS real.
CREATE FUNCTION grant_app_role(p_role NAME) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  t    RECORD;
  cols TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p_role) THEN
    RAISE EXCEPTION 'Role % does not exist. Create it first: CREATE ROLE % LOGIN PASSWORD ''...''',
      p_role, p_role;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p_role AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Role % is a superuser or bypasses RLS; privileges would not constrain it', p_role;
  END IF;
  IF p_role = current_user THEN
    RAISE EXCEPTION 'Grant to a separate role, not to the owner running migrations';
  END IF;

  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', p_role);
  -- From nothing, so that re-running converges. Revoking a table privilege
  -- also revokes the column privileges granted below on a previous run.
  EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', p_role);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', p_role);

  EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON request_transitions, plan_revisions, request_vote_history FROM %I', p_role);
  EXECUTE format('REVOKE UPDATE, DELETE ON receipts, plan_evidence FROM %I', p_role);

  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'activity_requests' AND column_name <> 'status';
  EXECUTE format('REVOKE INSERT, UPDATE ON activity_requests FROM %I', p_role);
  EXECUTE format('GRANT INSERT (%s), UPDATE (%s) ON activity_requests TO %I', cols, cols, p_role);

  EXECUTE format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', p_role);
  EXECUTE format('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO %I', p_role);
  EXECUTE format('REVOKE EXECUTE ON FUNCTION grant_app_role(NAME) FROM %I', p_role);

  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', p_role || '_unrestricted', t.relname);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO %I USING (true) WITH CHECK (true)',
      p_role || '_unrestricted', t.relname, p_role);
  END LOOP;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION grant_app_role(NAME) FROM PUBLIC;
