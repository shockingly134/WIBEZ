CREATE TABLE IF NOT EXISTS "user_planning_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"region" varchar(12) NOT NULL,
	"home_station" varchar(40),
	"travel_modes" text[] DEFAULT '{}'::text[] NOT NULL,
	"budget_comfort_cents" integer,
	"budget_limit_cents" integer,
	"halal_required" boolean DEFAULT false NOT NULL,
	"priorities" text[] DEFAULT '{}'::text[] NOT NULL,
	"weekday_late_ok" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "user_planning_profiles" ADD CONSTRAINT "user_planning_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- Hand-written: first-run planning profile (ranking engine and booking review plan).
-- Sealed like member_planning_constraints: the member and the ranking engine only.
-- Never an address: home_station matches the same coarse rule as group limits.
ALTER TABLE "user_planning_profiles"
  ADD CONSTRAINT "user_planning_profiles_region_known" CHECK (region IN ('south_west','north_west','central','north_east','south_east')),
  ADD CONSTRAINT "user_planning_profiles_home_station_coarse" CHECK (
    home_station IS NULL OR (home_station ~ '^[A-Za-z0-9][A-Za-z0-9 .''()/&-]{0,39}$' AND home_station !~ '[0-9]{5}')),
  ADD CONSTRAINT "user_planning_profiles_travel_modes_known" CHECK (travel_modes <@ ARRAY['transit','drive','ride_hail','walk_cycle']::text[]),
  ADD CONSTRAINT "user_planning_profiles_priorities_known" CHECK (priorities <@ ARRAY['budget','travel','time','workload']::text[]),
  ADD CONSTRAINT "user_planning_profiles_budget_comfort_range" CHECK (budget_comfort_cents IS NULL OR budget_comfort_cents BETWEEN 0 AND 1000000),
  ADD CONSTRAINT "user_planning_profiles_budget_limit_range" CHECK (budget_limit_cents IS NULL OR budget_limit_cents BETWEEN 0 AND 1000000),
  ADD CONSTRAINT "user_planning_profiles_comfort_within_limit" CHECK (
    budget_comfort_cents IS NULL OR budget_limit_cents IS NULL OR budget_comfort_cents <= budget_limit_cents);
--> statement-breakpoint
ALTER TABLE "user_planning_profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY user_planning_profiles_self_only ON user_planning_profiles FOR ALL
  USING      (user_id = app_current_user())
  WITH CHECK (user_id = app_current_user());
