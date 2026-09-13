-- 0007_matchmaking.sql
--
-- Matchmaking is v0.2 and PRODUCT §8 makes the safety layer a hard precondition,
-- so everything here ships behind a flag that is off by default and gated on
-- checks the API enforces rather than documents.
--
-- Two columns and a status the model was missing.

-- The quiz answers themselves, not only the traits they resolve to. Re-scoring
-- a past answer set when the quiz changes is impossible without them.
ALTER TABLE personality
  ADD COLUMN answers JSONB NOT NULL DEFAULT '{}';--> statement-breakpoint

-- A matched group's first meet has rules a self-made group does not: group-only,
-- minimum four, public venue. Recording which meet is the first one is what
-- makes those enforceable.
ALTER TABLE groups
  ADD COLUMN first_meet_done BOOLEAN NOT NULL DEFAULT FALSE;--> statement-breakpoint

-- A run needs to record why it produced nothing, or every empty run looks broken.
ALTER TABLE match_runs
  ADD COLUMN unmatched INT NOT NULL DEFAULT 0,
  ADD COLUMN note TEXT;--> statement-breakpoint

CREATE INDEX match_pool_waiting_idx ON match_pool (status, joined_at);
