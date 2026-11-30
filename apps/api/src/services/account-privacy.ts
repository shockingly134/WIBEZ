import type postgres from "postgres";
import { purgeSuggestionPersonalData } from "./plan-suggestions";
import { purgeContactsForUser } from "./booking-contacts";

/** Purge personal working data in the account-deletion transaction. Financial
 * expenses, shares, settlements, immutable receipts, attendance and host audit
 * rows deliberately remain attached to the tombstoned user. */
export async function purgeAccountPrivateData(tx:postgres.TransactionSql,userId:string) {
  const [connection]=await tx`SELECT refresh_token_cipher FROM calendar_connections WHERE user_id=${userId}`;
  await tx`DELETE FROM durable_jobs j WHERE j.payload->>'user_id'=${userId} OR j.payload->>'userId'=${userId}
    OR j.payload->>'notificationId' IN(SELECT id::text FROM notifications WHERE user_id=${userId})
    OR j.payload->>'message_id' IN(SELECT m.id::text FROM assistant_messages m JOIN assistant_conversations c ON c.id=m.conversation_id WHERE c.user_id=${userId})`;
  await tx`DELETE FROM assistant_actions WHERE user_id=${userId}`;
  await tx`DELETE FROM assistant_conversations WHERE user_id=${userId}`;
  await tx`DELETE FROM assistant_memory WHERE user_id=${userId}`;
  await tx`DELETE FROM assistant_settings WHERE user_id=${userId}`;
  await tx`DELETE FROM calendar_managed_events WHERE user_id=${userId}`;
  await tx`DELETE FROM calendar_oauth_states WHERE user_id=${userId}`;
  await tx`DELETE FROM calendar_connections WHERE user_id=${userId}`;
  await tx`DELETE FROM notifications WHERE user_id=${userId}`;
  await tx`DELETE FROM push_devices WHERE user_id=${userId}`;
  await tx`DELETE FROM notification_settings WHERE user_id=${userId}`;
  await tx`DELETE FROM notification_daily_usage WHERE user_id=${userId}`;
  await tx`DELETE FROM wallet_drafts WHERE user_id=${userId}`;
  await tx`DELETE FROM wallet_recurring WHERE user_id=${userId}`;
  await tx`DELETE FROM wallet_imports WHERE user_id=${userId}`;
  await tx`DELETE FROM wallet_budgets WHERE user_id=${userId}`;
  await tx`DELETE FROM wallet_split_templates WHERE user_id=${userId}`;
  await tx`DELETE FROM wallet_receipts WHERE user_id=${userId}`;
  await tx`DELETE FROM wallet_receipt_usage WHERE user_id=${userId}`;
  // Also deleted by the 0027 trigger when the memberships are ended below; explicit
  // here so the purge does not depend on statement order.
  await tx`DELETE FROM member_planning_constraints WHERE user_id=${userId}`;
  await tx`DELETE FROM user_planning_profiles WHERE user_id=${userId}`;
  // Suggestion prompts and queries are the creator's words; shared options stay as group content.
  await purgeSuggestionPersonalData(tx,userId);
  // The plan conversation stays as the admin's record of who asked for what, but
  // the account's own words are removed (migration 0043 allows only this edit).
  await tx`UPDATE plan_change_suggestions SET status='withdrawn', decided_at=now(), updated_at=now() WHERE author_id=${userId} AND status='awaiting_admin'`;
  await tx`UPDATE plan_change_suggestions SET note='', updated_at=now() WHERE author_id=${userId} AND note IS NOT NULL AND note<>''`;
  // AI text about a request may repeat the note.
  await tx`UPDATE plan_change_advice a SET reason=NULL, device_reason=NULL, updated_at=now()
    FROM plan_change_suggestions s WHERE s.id=a.suggestion_id AND s.author_id=${userId}`;
  await tx`UPDATE plan_messages SET body='', redacted_at=now() WHERE author_id=${userId} AND redacted_at IS NULL`;
  // Contact details given to a venue; the consent sentence (no values) stays.
  await purgeContactsForUser(tx,userId);
  await tx`DELETE FROM sessions WHERE user_id=${userId}`;
  await tx`DELETE FROM payout_proxies WHERE user_id=${userId}`;
  await tx`DELETE FROM personality WHERE user_id=${userId}`;
  await tx`DELETE FROM profiles WHERE user_id=${userId}`;
  return {googleTokenCipher:connection?.refresh_token_cipher as string|undefined};
}
