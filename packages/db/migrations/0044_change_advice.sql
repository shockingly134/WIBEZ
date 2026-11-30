-- AI advice on change requests (docs/PLAN-LIFECYCLE.md, "Change suggestions").
-- It lives beside plan_change_suggestions, not in it: no status, index or guard
-- of a request depends on AI, so a request can never wait on or be refused by it.
-- Table first (drizzle-kit), then the checks drizzle cannot express.
CREATE TABLE IF NOT EXISTS "plan_change_advice" (
	"suggestion_id" uuid PRIMARY KEY NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"claim" uuid,
	"claimed_at" timestamp with time zone,
	"evidence" jsonb,
	"evidence_fetched_at" timestamp with time zone,
	"reason" text,
	"citations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model_name" text,
	"checked_at" timestamp with time zone,
	"device_verdict" text,
	"device_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "plan_change_advice" ADD CONSTRAINT "plan_change_advice_suggestion_id_plan_change_suggestions_id_fk" FOREIGN KEY ("suggestion_id") REFERENCES "public"."plan_change_suggestions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- No state rejects. A concern is "verified" only when Postgres holds a citation for it.
ALTER TABLE plan_change_advice
  ADD CONSTRAINT plan_change_advice_state_known CHECK (state IN ('pending','off','unavailable','looks_possible','concern_verified','concern_unverified')),
  ADD CONSTRAINT plan_change_advice_citations_array CHECK (jsonb_typeof(citations) = 'array'),
  ADD CONSTRAINT plan_change_advice_verified_has_evidence CHECK ((state = 'concern_verified') = (jsonb_array_length(citations) > 0)),
  ADD CONSTRAINT plan_change_advice_reason_bounded CHECK (char_length(reason) <= 300),
  ADD CONSTRAINT plan_change_advice_device_verdict_known CHECK (device_verdict IN ('looks_possible','concern')),
  ADD CONSTRAINT plan_change_advice_device_reason_bounded CHECK (char_length(device_reason) <= 140);
