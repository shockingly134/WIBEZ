-- Soft-deletion retains users for financial and attendance history. Foreign
-- keys alone therefore cannot stop a request authorised before deletion from
-- recreating private working data afterward. Lock the live owner at INSERT.
-- No financial or audit table is guarded or deleted by this migration.
CREATE FUNCTION require_live_private_owner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_id uuid;
BEGIN
 owner_id := (to_jsonb(NEW)->>TG_ARGV[0])::uuid;
 PERFORM id FROM users WHERE id=owner_id AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'Private data owner is unavailable' USING ERRCODE='P0022';
 END IF;
 RETURN NEW;
END $$;
DO $$
DECLARE target_table text;
BEGIN
 FOREACH target_table IN ARRAY ARRAY[
  'assistant_settings','assistant_conversations','assistant_memory','assistant_actions',
  'calendar_oauth_states','calendar_connections','calendar_managed_events',
  'notification_settings','push_devices','notifications','notification_daily_usage',
  'wallet_receipts','wallet_budgets','wallet_split_templates','wallet_recurring',
  'wallet_drafts','wallet_imports','wallet_receipt_usage'
 ] LOOP
  EXECUTE format('CREATE TRIGGER live_private_owner BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION require_live_private_owner(''user_id'')',target_table);
 END LOOP;
END $$;
