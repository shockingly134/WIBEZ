-- 0029_group_host_default_off.sql
--
-- New groups start with the AI host off; an owner or admin turns it on in
-- group settings (PATCH /groups/:id { host_enabled }). Existing groups keep
-- whatever value they have: this changes only the column default, and no row
-- is updated.

ALTER TABLE "groups" ALTER COLUMN "host_enabled" SET DEFAULT false;
