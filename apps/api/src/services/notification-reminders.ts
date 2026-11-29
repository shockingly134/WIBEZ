import { createHash } from "node:crypto";
import { CONFIRMED_STATUSES } from "@wibez/core";
import { sql } from "../db";
import { enqueueNotification, getNotificationSettings } from "./notification-delivery";

export async function cancelPlanReminders(requestId: string) {
  await sql`UPDATE durable_jobs SET status='cancelled',lease_owner=NULL,lease_until=NULL WHERE status IN ('queued','running') AND kind='notification.deliver' AND payload->>'notificationId' IN(SELECT id::text FROM notifications WHERE request_id=${requestId} AND dedupe_key LIKE 'plan-reminder:%' AND delivered_at IS NULL)`;
  await sql`DELETE FROM notifications WHERE request_id=${requestId} AND dedupe_key LIKE 'plan-reminder:%' AND delivered_at IS NULL`;
}
export async function schedulePlanReminders(requestId: string) {
  const [plan] = await sql`SELECT id,title,group_id,status,preferred_windows,selected_window_index FROM activity_requests WHERE id=${requestId}`;
  if (!plan) return;
  const voters = await sql`SELECT v.user_id,gm.notifications_muted FROM request_votes v JOIN group_members gm ON gm.user_id=v.user_id AND gm.group_id=${plan.group_id} WHERE v.request_id=${requestId} AND v.vote='in' AND gm.left_at IS NULL ORDER BY v.user_id`;
  const eligible = await Promise.all(voters.map(async voter => ({ id: voter.user_id as string, muted: !!voter.notifications_muted, settings: await getNotificationSettings(voter.user_id) })));
  const first = Array.isArray(plan.preferred_windows) ? plan.preferred_windows[plan.selected_window_index ?? 0] as { start?: string } | undefined : undefined;
  const start = first?.start ? new Date(first.start) : null;
  const confirmed = CONFIRMED_STATUSES.has(plan.status) && start && Number.isFinite(start.getTime()) && start.getTime() > Date.now();
  const signature = createHash("sha256").update(JSON.stringify({ status: plan.status, first, voters: eligible.map(person => [person.id, person.muted, person.settings.reminder_minutes, person.settings.categories.plan]) })).digest("hex");
  const [old] = await sql`SELECT signature FROM plan_reminder_snapshots WHERE request_id=${requestId}`;
  if (old?.signature === signature) return;
  await cancelPlanReminders(requestId);
  if (confirmed && start) {
    const date = start.toLocaleString("en-SG", { timeZone: "Asia/Singapore", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    for (const person of eligible) for (const offset of person.settings.reminder_minutes) {
      const at = new Date(start.getTime() - offset * 60_000);
      if (at.getTime() <= Date.now()) continue;
      await enqueueNotification({ userId: person.id, category: "plan", title: "Your plan is coming up", body: `${plan.title} · ${date} SGT`, groupId: plan.group_id, requestId,
        dedupeKey: `plan-reminder:${requestId}:${signature}:${person.id}:${offset}`, scheduledFor: at, data: { url: `/requests/${requestId}` } });
    }
  }
  await sql`INSERT INTO plan_reminder_snapshots(request_id,signature) VALUES(${requestId},${signature}) ON CONFLICT(request_id) DO UPDATE SET signature=EXCLUDED.signature,updated_at=now()`;
}
export async function refreshPlanReminders() {
  // A database advisory lock prevents two replicas replacing each other's
  // reminder generations. The lock lives on one transaction connection.
  await sql.begin(async tx => {
    const [lock] = await tx`SELECT pg_try_advisory_xact_lock(18459373) AS acquired`;
    if (!lock?.acquired) return;
    const plans = await tx`SELECT r.id FROM activity_requests r LEFT JOIN plan_reminder_snapshots s ON s.request_id=r.id
      WHERE r.status::text = ANY(${[...CONFIRMED_STATUSES]}::text[]) OR s.request_id IS NOT NULL ORDER BY r.updated_at DESC LIMIT 1000`;
    for (const plan of plans) await schedulePlanReminders(plan.id);
  });
}

export async function enqueueChatNotifications(messageId: string) {
  const [message] = await sql`SELECT m.id,m.author_id,m.created_at,t.group_id FROM dev_messages m JOIN threads t ON t.id=m.thread_id WHERE m.id=${messageId} AND m.deleted_at IS NULL`;
  if (!message) return;
  const members = await sql`SELECT gm.user_id FROM group_members gm WHERE gm.group_id=${message.group_id} AND gm.left_at IS NULL AND NOT gm.notifications_muted AND gm.user_id<>${message.author_id}
    AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=gm.user_id AND b.blocked_id=${message.author_id}) OR (b.blocked_id=gm.user_id AND b.blocker_id=${message.author_id}))`;
  for (const member of members) await enqueueNotification({ userId: member.user_id, category: "chat", groupId: message.group_id,
    title: "New group message", body: "Someone sent a message in your group.", dedupeKey: `chat:${message.id}`, data: { url: `/groups/${message.group_id}` } });
}

export async function enqueueExpenseNotifications(expenseId: string) {
  const [expense] = await sql`SELECT id,group_id,created_by,voided_at FROM expenses WHERE id=${expenseId}`;
  if (!expense || expense.voided_at) return;
  const shares = await sql`SELECT user_id FROM expense_shares WHERE expense_id=${expenseId} AND user_id<>${expense.created_by}`;
  for (const share of shares) await enqueueNotification({ userId: share.user_id, category: "expense", groupId: expense.group_id,
    title: "A group expense was added", body: "Review your share in Wallet. Payments stay pending until the recipient confirms.", dedupeKey: `expense:${expense.id}`, data: { url: "/wallet" } });
}

export async function enqueueSettlementNotification(settlementId: string) {
  const [settlement] = await sql`SELECT id,group_id,from_user_id,to_user_id,status FROM settlements WHERE id=${settlementId}`;
  if (!settlement) return;
  const claimed = settlement.status === "claimed";
  const userId = claimed || settlement.status === "cancelled" ? settlement.to_user_id : settlement.from_user_id;
  const title = claimed ? "Payment needs your confirmation" : settlement.status === "confirmed" ? "Payment confirmed" : settlement.status === "disputed" ? "Payment needs a review" : "Payment claim cancelled";
  await enqueueNotification({ userId, category: "expense", groupId: settlement.group_id, title,
    body: claimed ? "Someone marked a payment as sent. Confirm only after you receive it." : "Open Wallet to review the latest settlement status.",
    dedupeKey: `settlement:${settlement.id}:${settlement.status}`, data: { url: "/wallet" } });
}
