-- 0032_plan_suggestions.sql
--
-- AI-suggested plan options (docs/PLAN-SUGGESTIONS.md). A member asks W for
-- options; the server searches the web, the model drafts 3-5 options, a pure
-- gate (packages/ai) checks every claim against the search results, and only
-- what survives is stored here. The creator reviews privately, shares one chat
-- card, members react, and the creator turns one option into an ordinary plan.
--
-- What Postgres guarantees, so no code path can skip it:
--   * a set is created only by a live, current member of the group (P0024);
--   * a reaction is only from a live, current member, and only on a shared
--     set (P0024 / P0025);
--   * a set's group and creator never change (P0025);
--   * prices are integer cents, non-negative, min <= max, and over_budget
--     needs a sourced price;
--   * availability is 'not_checked' or 'hours_listed' — there is no value
--     that claims a slot is free — and 'hours_listed' needs a snippet of at
--     most 200 characters;
--   * stored copy never contains "booked", "reserved", "confirmed" or
--     "available";
--   * an unshared set is the creator's private draft: it is deleted in the
--     same transaction that ends their membership (leaving, removal and
--     account deletion all set group_members.left_at). A shared set is group
--     content like a plan and stays; reactions stay like votes and only
--     current members are counted.
--
-- The creator's description and refine prompt are personal data. Account
-- deletion nulls them (purgeAccountPrivateData), and the shared options stay.
--
-- The Drizzle snapshot for this migration (meta/0032_snapshot.json) also
-- records the payment and receipt columns 0030/0031 added by hand without a
-- snapshot, so `db:generate` diffs against reality again. That SQL already
-- ran in 0030/0031 and is not repeated here.
--
-- Error codes:
--   P0024 not a live, current member of the group
--   P0025 illegal change to a suggestion set or reaction

CREATE TABLE "suggestion_sets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "group_id" uuid NOT NULL,
  "created_by" uuid NOT NULL,
  "client_nonce" uuid,
  "status" varchar(12) DEFAULT 'generating' NOT NULL,
  "current_version" integer DEFAULT 0 NOT NULL,
  "generating_version" integer,
  "generating_since" timestamp with time zone,
  "refinements_used" integer DEFAULT 0 NOT NULL,
  "description" varchar(300),
  "refine_prompt" varchar(300),
  "budget_cap_cents" integer,
  "headcount" integer NOT NULL,
  "windows" jsonb NOT NULL,
  "candidate_dates" jsonb NOT NULL,
  "activity_hint" varchar(50),
  "failure_reason" varchar(200),
  "last_error" varchar(200),
  "shared_at" timestamp with time zone,
  "shared_message_id" uuid,
  "request_id" uuid,
  "chosen_suggestion_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "suggestion_sets_id_group_unique" UNIQUE("id","group_id"),
  CONSTRAINT "suggestion_sets_status_known" CHECK (status IN ('generating','ready','failed','shared','chosen')),
  CONSTRAINT "suggestion_sets_versions_valid" CHECK (
    current_version >= 0 AND (generating_version IS NULL OR generating_version > current_version)),
  CONSTRAINT "suggestion_sets_refinements_bounded" CHECK (refinements_used BETWEEN 0 AND 5),
  CONSTRAINT "suggestion_sets_budget_nonnegative" CHECK (budget_cap_cents IS NULL OR budget_cap_cents >= 0),
  CONSTRAINT "suggestion_sets_headcount_positive" CHECK (headcount > 0),
  CONSTRAINT "suggestion_sets_failed_has_reason" CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
  CONSTRAINT "suggestion_sets_shown_has_version" CHECK (status NOT IN ('ready','shared','chosen') OR current_version > 0),
  CONSTRAINT "suggestion_sets_shared_has_time" CHECK (status <> 'shared' OR shared_at IS NOT NULL),
  CONSTRAINT "suggestion_sets_chosen_has_option" CHECK (status <> 'chosen' OR chosen_suggestion_id IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "suggestions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "set_id" uuid NOT NULL,
  "version" integer NOT NULL,
  "position" integer NOT NULL,
  "run_id" uuid,
  "title" varchar(80) NOT NULL,
  "activity_type" varchar(40) NOT NULL,
  "venue_name" varchar(120) NOT NULL,
  "area" varchar(60),
  "price_min_cents" integer,
  "price_max_cents" integer,
  "over_budget" boolean DEFAULT false NOT NULL,
  "availability" varchar(12) DEFAULT 'not_checked' NOT NULL,
  "hours_snippet" varchar(200),
  "source_url" text NOT NULL,
  "source_title" varchar(300),
  "source_sha256" varchar(64) NOT NULL,
  "checked_at" timestamp with time zone NOT NULL,
  "why_it_fits" varchar(240) NOT NULL,
  "removed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "suggestions_version_positive" CHECK (version > 0),
  CONSTRAINT "suggestions_position_bounded" CHECK (position BETWEEN 0 AND 4),
  CONSTRAINT "suggestions_price_valid" CHECK (
    (price_min_cents IS NULL AND price_max_cents IS NULL) OR
    (price_min_cents IS NOT NULL AND price_max_cents IS NOT NULL
     AND price_min_cents >= 0 AND price_max_cents >= price_min_cents)),
  CONSTRAINT "suggestions_over_budget_needs_price" CHECK (NOT over_budget OR price_min_cents IS NOT NULL),
  CONSTRAINT "suggestions_availability_known" CHECK (availability IN ('not_checked','hours_listed')),
  CONSTRAINT "suggestions_hours_snippet_shape" CHECK (
    (availability = 'hours_listed') = (hours_snippet IS NOT NULL)
    AND (hours_snippet IS NULL OR char_length(hours_snippet) BETWEEN 1 AND 200)),
  CONSTRAINT "suggestions_no_booking_claims" CHECK (
    title !~* '(booked|reserved|confirmed|available)' AND why_it_fits !~* '(booked|reserved|confirmed|available)'),
  CONSTRAINT "suggestions_source_sha256_hex" CHECK (source_sha256 ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "suggestion_reactions" (
  "suggestion_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "reaction" varchar(4) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "suggestion_reactions_suggestion_id_user_id_pk" PRIMARY KEY("suggestion_id","user_id"),
  CONSTRAINT "suggestion_reactions_value_known" CHECK (reaction IN ('up','down'))
);
--> statement-breakpoint
ALTER TABLE "suggestion_sets" ADD CONSTRAINT "suggestion_sets_group_id_groups_id_fk"
  FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "suggestion_sets" ADD CONSTRAINT "suggestion_sets_created_by_users_id_fk"
  FOREIGN KEY ("created_by") REFERENCES "public"."users"("id");
--> statement-breakpoint
ALTER TABLE "suggestion_sets" ADD CONSTRAINT "suggestion_sets_shared_message_id_dev_messages_id_fk"
  FOREIGN KEY ("shared_message_id") REFERENCES "public"."dev_messages"("id") ON DELETE set null;
--> statement-breakpoint
-- The plan made from a set is in the set's own group.
ALTER TABLE "suggestion_sets" ADD CONSTRAINT "suggestion_sets_request_id_activity_requests_id_fk"
  FOREIGN KEY ("request_id") REFERENCES "public"."activity_requests"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_set_id_suggestion_sets_id_fk"
  FOREIGN KEY ("set_id") REFERENCES "public"."suggestion_sets"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_run_id_host_runs_id_fk"
  FOREIGN KEY ("run_id") REFERENCES "public"."host_runs"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "suggestion_sets" ADD CONSTRAINT "suggestion_sets_chosen_suggestion_id_suggestions_id_fk"
  FOREIGN KEY ("chosen_suggestion_id") REFERENCES "public"."suggestions"("id") ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "suggestion_reactions" ADD CONSTRAINT "suggestion_reactions_suggestion_id_suggestions_id_fk"
  FOREIGN KEY ("suggestion_id") REFERENCES "public"."suggestions"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "suggestion_reactions" ADD CONSTRAINT "suggestion_reactions_user_id_users_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE UNIQUE INDEX "suggestion_sets_client_nonce_key" ON "suggestion_sets" USING btree ("group_id","created_by","client_nonce") WHERE client_nonce IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "suggestion_sets_group_shared_idx" ON "suggestion_sets" USING btree ("group_id","shared_at");
--> statement-breakpoint
CREATE INDEX "suggestion_sets_creator_idx" ON "suggestion_sets" USING btree ("created_by");
--> statement-breakpoint
CREATE UNIQUE INDEX "suggestions_set_version_position_key" ON "suggestions" USING btree ("set_id","version","position");
--> statement-breakpoint
CREATE INDEX "suggestion_reactions_user_idx" ON "suggestion_reactions" USING btree ("user_id");
--> statement-breakpoint

-- ── LIVE-MEMBER GUARDS ───────────────────────────────────────────────────────
-- FOR SHARE on the membership and user rows: a write racing a departure or an
-- account deletion either commits first (and is then purged) or fails.
CREATE FUNCTION require_live_suggestion_creator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.group_id <> OLD.group_id OR NEW.created_by <> OLD.created_by THEN
      RAISE EXCEPTION 'A suggestion set cannot move to another group or creator' USING ERRCODE = 'P0025';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM users WHERE id = NEW.created_by AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Suggestion sets are started by a live account' USING ERRCODE = 'P0024';
  END IF;
  PERFORM 1 FROM group_members
   WHERE group_id = NEW.group_id AND user_id = NEW.created_by AND left_at IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Suggestion sets are started by a current member of the group' USING ERRCODE = 'P0024';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER suggestion_set_live_creator BEFORE INSERT OR UPDATE ON suggestion_sets
  FOR EACH ROW EXECUTE FUNCTION require_live_suggestion_creator();
--> statement-breakpoint

CREATE FUNCTION require_live_suggestion_reactor() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_group  uuid;
  v_shared timestamptz;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.suggestion_id <> OLD.suggestion_id OR NEW.user_id <> OLD.user_id) THEN
    RAISE EXCEPTION 'A reaction cannot move to another option or member' USING ERRCODE = 'P0025';
  END IF;
  SELECT st.group_id, st.shared_at INTO v_group, v_shared
    FROM suggestions s JOIN suggestion_sets st ON st.id = s.set_id
   WHERE s.id = NEW.suggestion_id;
  IF NOT FOUND THEN
    RETURN NEW; -- the foreign key reports the missing option
  END IF;
  IF v_shared IS NULL THEN
    RAISE EXCEPTION 'Only shared suggestions can be reacted to' USING ERRCODE = 'P0025';
  END IF;
  PERFORM 1 FROM users WHERE id = NEW.user_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reactions come from a live account' USING ERRCODE = 'P0024';
  END IF;
  PERFORM 1 FROM group_members
   WHERE group_id = v_group AND user_id = NEW.user_id AND left_at IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reactions come from current members of the group' USING ERRCODE = 'P0024';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER suggestion_reaction_live_member BEFORE INSERT OR UPDATE ON suggestion_reactions
  FOR EACH ROW EXECUTE FUNCTION require_live_suggestion_reactor();
--> statement-breakpoint

-- An unshared set is the creator's private draft and dies with the membership.
CREATE FUNCTION purge_departed_suggestion_drafts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM suggestion_sets
   WHERE group_id = NEW.group_id AND created_by = NEW.user_id AND shared_at IS NULL;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER group_member_departure_purges_suggestion_drafts AFTER UPDATE OF left_at ON group_members
  FOR EACH ROW WHEN (NEW.left_at IS NOT NULL)
  EXECUTE FUNCTION purge_departed_suggestion_drafts();
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION require_live_suggestion_creator() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION require_live_suggestion_reactor() FROM PUBLIC;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION purge_departed_suggestion_drafts() FROM PUBLIC;
--> statement-breakpoint

-- Row-level security follows 0001: the policies state the intended rule but
-- are not load-bearing while the API connects as the owner; grant_app_role()
-- adds its unrestricted policy for the application role. The API enforces
-- creator-only reads before sharing, and the tests cover it.
ALTER TABLE suggestion_sets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE suggestions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE suggestion_reactions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY suggestion_sets_member_all ON suggestion_sets FOR ALL
  USING (app_in_group(group_id) AND (shared_at IS NOT NULL OR created_by = app_current_user()))
  WITH CHECK (app_in_group(group_id) AND created_by = app_current_user());
--> statement-breakpoint
CREATE POLICY suggestions_member_all ON suggestions FOR ALL
  USING (EXISTS (SELECT 1 FROM suggestion_sets st WHERE st.id = set_id AND app_in_group(st.group_id)
                 AND (st.shared_at IS NOT NULL OR st.created_by = app_current_user())));
--> statement-breakpoint
CREATE POLICY suggestion_reactions_member_all ON suggestion_reactions FOR ALL
  USING (EXISTS (SELECT 1 FROM suggestions s JOIN suggestion_sets st ON st.id = s.set_id
                 WHERE s.id = suggestion_id AND app_in_group(st.group_id)))
  WITH CHECK (user_id = app_current_user());
