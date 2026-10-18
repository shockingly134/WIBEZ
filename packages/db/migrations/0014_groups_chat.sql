-- Promote the existing PostgreSQL chat store to the authenticated production transport.
-- Historical dev_* table names remain for migration compatibility; no development auth is required.
ALTER TABLE dev_messages ADD COLUMN client_nonce UUID;
--> statement-breakpoint
CREATE UNIQUE INDEX dev_messages_client_nonce_key ON dev_messages(thread_id, author_id, client_nonce) WHERE client_nonce IS NOT NULL;
--> statement-breakpoint
CREATE INDEX dev_messages_cursor_idx ON dev_messages(thread_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX group_members_one_owner ON group_members(group_id) WHERE role = 'owner' AND left_at IS NULL;
--> statement-breakpoint
-- Enforce archive write protection even when a request races the archive transaction.
CREATE FUNCTION protect_archived_chat() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_group UUID; archived TIMESTAMPTZ;
BEGIN
  IF TG_TABLE_NAME = 'dev_message_reactions' THEN
    SELECT th.group_id INTO target_group FROM dev_messages m JOIN threads th ON th.id = m.thread_id WHERE m.id = NEW.message_id;
  ELSE
    SELECT group_id INTO target_group FROM threads WHERE id = NEW.thread_id;
  END IF;
  SELECT archived_at INTO archived FROM groups WHERE id = target_group FOR SHARE;
  IF archived IS NOT NULL THEN RAISE EXCEPTION 'This group is archived and read-only' USING ERRCODE = 'P0014'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER chat_archive_guard BEFORE INSERT OR UPDATE ON dev_messages FOR EACH ROW EXECUTE FUNCTION protect_archived_chat();
--> statement-breakpoint
CREATE TRIGGER reaction_archive_guard BEFORE INSERT OR UPDATE ON dev_message_reactions FOR EACH ROW EXECUTE FUNCTION protect_archived_chat();
--> statement-breakpoint
CREATE TRIGGER typing_archive_guard BEFORE INSERT OR UPDATE ON dev_typing FOR EACH ROW EXECUTE FUNCTION protect_archived_chat();
--> statement-breakpoint
-- Direct anonymous database access is never part of the chat API contract.
REVOKE ALL ON dev_messages, dev_message_reactions, dev_typing, thread_reads FROM PUBLIC;
