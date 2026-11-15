-- 0027_member_planning_constraints.sql
--
-- The private limits a member tells WIBEZ for planning in one group: halal,
-- budget, car, a coarse home station, travel comfort, weekday-late and the
-- factor that matters most. They feed the planning solver
-- (docs/PLANNING-ENGINE.md) and nobody else. There is deliberately no route
-- that returns another member's row, to anybody, the console included.
--
-- Personal data, not ledger history: the row must not outlive the membership.
--   * leaving, removal and account deletion all set group_members.left_at; the
--     AFTER UPDATE trigger below deletes the row in the same transaction, so
--     no code path can forget to (0018 records removal on the membership row,
--     and this keys off that same column);
--   * a hard delete of the membership, the group or the user cascades through
--     the foreign keys;
--   * the BEFORE INSERT/UPDATE guard refuses a row for anybody who is not a
--     current member, and locks the membership row FOR SHARE so a write racing
--     a departure either commits first and is then purged, or fails.
-- Account deletion also deletes these rows explicitly in
-- purgeAccountPrivateData(); the trigger is the backstop.
--
-- Row-level security follows 0001: the policy states the intended rule (only
-- the member themself, with no app_is_admin() bypass, unlike the group tables)
-- but is not load-bearing while the API connects as the owner, and
-- grant_app_role() adds its usual unrestricted policy for the application
-- role. Authorisation lives in the API, and the tests cover it.

CREATE TABLE "member_planning_constraints" (
  "group_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "halal_required" boolean DEFAULT false NOT NULL,
  "budget_limit_cents" integer,
  "budget_comfort_cents" integer,
  "has_car" boolean DEFAULT false NOT NULL,
  "home_station" varchar(40),
  "travel_comfort_min" integer DEFAULT 30 NOT NULL,
  "weekday_late_ok" boolean DEFAULT true NOT NULL,
  "priority_factor" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "member_planning_constraints_group_id_user_id_pk" PRIMARY KEY("group_id","user_id"),
  CONSTRAINT "member_planning_constraints_budget_limit_nonnegative" CHECK (budget_limit_cents >= 0),
  CONSTRAINT "member_planning_constraints_budget_comfort_nonnegative" CHECK (budget_comfort_cents >= 0),
  CONSTRAINT "member_planning_constraints_comfort_within_limit" CHECK (
    budget_comfort_cents IS NULL OR budget_limit_cents IS NULL OR budget_comfort_cents <= budget_limit_cents),
  CONSTRAINT "member_planning_constraints_travel_comfort_range" CHECK (travel_comfort_min BETWEEN 5 AND 180),
  CONSTRAINT "member_planning_constraints_priority_factor_known" CHECK (
    priority_factor IN ('budget','travel','time','workload')),
  -- A station code or planning-area name ("EW12", "Tampines"), never an
  -- address: short, no unit-number '#', no run of five or more digits.
  CONSTRAINT "member_planning_constraints_home_station_coarse" CHECK (
    home_station ~ '^[A-Za-z0-9][A-Za-z0-9 .''()/&-]{0,39}$' AND home_station !~ '[0-9]{5}')
);
--> statement-breakpoint
ALTER TABLE "member_planning_constraints" ADD CONSTRAINT "member_planning_constraints_group_id_groups_id_fk"
  FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "member_planning_constraints" ADD CONSTRAINT "member_planning_constraints_user_id_users_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "member_planning_constraints" ADD CONSTRAINT "member_planning_constraints_membership_fk"
  FOREIGN KEY ("group_id","user_id") REFERENCES "public"."group_members"("group_id","user_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "member_planning_constraints_user_idx" ON "member_planning_constraints" USING btree ("user_id");
--> statement-breakpoint

-- Same live-owner guard as every other private table (0022).
CREATE TRIGGER live_private_owner BEFORE INSERT ON member_planning_constraints
  FOR EACH ROW EXECUTE FUNCTION require_live_private_owner('user_id');
--> statement-breakpoint

CREATE FUNCTION require_live_planning_member() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.group_id <> OLD.group_id OR NEW.user_id <> OLD.user_id) THEN
    RAISE EXCEPTION 'Planning constraints cannot move to another member or group' USING ERRCODE = 'P0023';
  END IF;
  PERFORM 1 FROM group_members
   WHERE group_id = NEW.group_id AND user_id = NEW.user_id AND left_at IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Planning constraints belong to a current member of the group' USING ERRCODE = 'P0023';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER planning_constraints_live_member BEFORE INSERT OR UPDATE ON member_planning_constraints
  FOR EACH ROW EXECUTE FUNCTION require_live_planning_member();
--> statement-breakpoint

CREATE FUNCTION purge_departed_planning_constraints() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM member_planning_constraints WHERE group_id = NEW.group_id AND user_id = NEW.user_id;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER group_member_departure_purges_planning AFTER UPDATE OF left_at ON group_members
  FOR EACH ROW WHEN (NEW.left_at IS NOT NULL)
  EXECUTE FUNCTION purge_departed_planning_constraints();
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION require_live_planning_member() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION purge_departed_planning_constraints() FROM PUBLIC;
--> statement-breakpoint

ALTER TABLE member_planning_constraints ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY member_planning_constraints_self_only ON member_planning_constraints FOR ALL
  USING      (user_id = app_current_user())
  WITH CHECK (user_id = app_current_user());
