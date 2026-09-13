-- 0005_commitment.sql
--
-- Two findings from how group plans actually die, made structural.
--
-- 1. Plans that happen skip negotiation: one person decides and the plan exists.
--    `decided_by` records that a request was set rather than voted into being,
--    so the queue and the group can both tell the difference.
--
-- 2. Saying yes is free, so responsibility stays diffuse until money or a date
--    makes it real. Nudges are recorded rather than fired and forgotten, so the
--    group can see who has been asked and nobody gets pestered twice.
ALTER TABLE activity_requests
  ADD COLUMN decided_by UUID REFERENCES users(id),
  ADD COLUMN decided_at TIMESTAMPTZ;--> statement-breakpoint

CREATE TABLE request_nudges (
  request_id UUID        NOT NULL REFERENCES activity_requests(id) ON DELETE CASCADE,
  user_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nudged_by  UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  nudged_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (request_id, user_id)
);--> statement-breakpoint

-- Streaks are computed from attendance, but the current run is read on every
-- profile load, so it is stored alongside the score.
ALTER TABLE wibez_scores
  ADD COLUMN current_streak INT NOT NULL DEFAULT 0,
  ADD COLUMN best_streak INT NOT NULL DEFAULT 0;
