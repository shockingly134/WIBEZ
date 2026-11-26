-- Over-fetch once: a suggestion run keeps up to eight checked options
-- (SUGGESTION_MAX_OPTIONS in @wibez/core). The card shows three and holds the
-- rest for "Show more", so follow-ups need no new search. Positions were
-- 0..4; existing rows all fit the wider range, so the new check validates
-- immediately.
ALTER TABLE "suggestions" DROP CONSTRAINT "suggestions_position_bounded";
--> statement-breakpoint
ALTER TABLE "suggestions" ADD CONSTRAINT "suggestions_position_bounded" CHECK (position BETWEEN 0 AND 7);
