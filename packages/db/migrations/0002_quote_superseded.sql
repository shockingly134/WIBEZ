-- 0002_quote_superseded.sql
--
-- An admin re-quoting used to leave the previous quote sitting at 'sent', so a
-- request could have two live prices at once and the expiry cron would kill the
-- request off the back of the older one. A replaced quote is not "expired" (the
-- group never had the chance to answer it) and not "rejected" (nobody turned it
-- down), so it needs its own word.
ALTER TYPE quote_status ADD VALUE IF NOT EXISTS 'superseded';
