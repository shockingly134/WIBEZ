import { CONFIRMED_STATUSES, type NotificationCategory, type NotificationSettings } from "@wibez/core";
import { sql } from "../db";
import { enqueueJob, registerJobHandler } from "./jobs";
import { nextDigest, notificationAllowed, pushCopy, quietUntil, settingsOrDefault, singaporeDay } from "./notification-policy";

export type NotificationInput = {
  userId: string; category: NotificationCategory; title: string; body: string;
  groupId?: string; requestId?: string; dedupeKey: string; scheduledFor?: Date;
  proactive?: boolean; bypassQuietHours?: boolean; data?: { url?: string };
};
export async function getNotificationSettings(userId: string) {
  const [row] = await sql`SELECT settings FROM notification_settings WHERE user_id=${userId}`;
  return settingsOrDefault(row?.settings);
}
export function safeNotificationUrl(url: string | undefined): string | null {
  if (!url || url.length > 300 || !url.startsWith("/") || url.includes("..")) return null;
  try {
    const parsed = new URL(url, "https://wibez.invalid");
    if (parsed.origin !== "https://wibez.invalid" || parsed.hash || !/^\/(?:groups|requests|wallet|discover|feed|settings)(?:\/[A-Za-z0-9/_-]*)?$/.test(parsed.pathname)) return null;
    for (const [key, value] of parsed.searchParams) if (!["receipt", "draft"].includes(key) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return null;
    return parsed.pathname + parsed.search;
  } catch { return null; }
}

/** Inbox insertion, opt-in cap and job creation commit together. Dedupe is
 * permanent per person. Internal callers cannot bypass saved quiet hours. */
export async function enqueueNotification(input: NotificationInput): Promise<string | null> {
  if (!input.dedupeKey || input.dedupeKey.length > 240 || !input.title.trim()) throw new Error("Invalid notification");
  return await sql.begin(async tx => {
    const [user] = await tx`SELECT id FROM users WHERE id=${input.userId} AND deleted_at IS NULL FOR UPDATE`;
    if (!user) return null;
    const [saved] = await tx`SELECT settings FROM notification_settings WHERE user_id=${input.userId}`;
    const settings = settingsOrDefault(saved?.settings);
    let muted = false;
    if (input.groupId) {
      const [member] = await tx`SELECT notifications_muted FROM group_members WHERE group_id=${input.groupId} AND user_id=${input.userId} AND left_at IS NULL`;
      if (!member) return null;
      muted = member.notifications_muted;
    }
    const [existing] = await tx`SELECT id FROM notifications WHERE user_id=${input.userId} AND dedupe_key=${input.dedupeKey}`;
    if (existing) return existing.id as string;
    if (!notificationAllowed(settings, input.category, !!input.proactive, muted)) return null;
    const now = new Date();
    if (input.proactive) {
      const day = singaporeDay(now);
      const [usage] = await tx`INSERT INTO notification_daily_usage(user_id,day,proactive_count) VALUES(${input.userId},${day},1)
        ON CONFLICT(user_id,day) DO UPDATE SET proactive_count=notification_daily_usage.proactive_count+1
        WHERE notification_daily_usage.proactive_count<${settings.proactive_daily_cap} RETURNING proactive_count`;
      if (!usage) return null;
    }
    const [row] = await tx`INSERT INTO notifications(user_id,category,title,body,group_id,request_id,url,dedupe_key,proactive,scheduled_for)
      VALUES(${input.userId},${input.category},${input.title.slice(0, 140)},${input.body.slice(0, 700)},${input.groupId ?? null},${input.requestId ?? null},${safeNotificationUrl(input.data?.url)},${input.dedupeKey},${!!input.proactive},${(input.scheduledFor ?? now).toISOString()}) RETURNING id`;
    await tx`INSERT INTO durable_jobs(kind,payload,idempotency_key,run_at) VALUES('notification.deliver',${JSON.stringify({ notificationId: row!.id })}::jsonb,${`notification:${row!.id}`},${(input.scheduledFor ?? now).toISOString()}) ON CONFLICT DO NOTHING`;
    return row!.id as string;
  }) as string | null;
}

type PushContent = { id: string; user_id: string; title: string; body: string; url: string | null };
async function sendPush(notification: PushContent, settings: NotificationSettings) {
  if (process.env.EXPO_PUSH_ENABLED !== "true") return;
  const devices = await sql`SELECT d.id,d.token FROM push_devices d JOIN users u ON u.id=d.user_id WHERE d.user_id=${notification.user_id} AND d.enabled AND u.deleted_at IS NULL ORDER BY d.updated_at DESC LIMIT 10`;
  const [count] = await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id=${notification.user_id} AND read_at IS NULL AND scheduled_for<=now()`;
  for (const device of devices) {
    const [delivery] = await sql`INSERT INTO notification_deliveries(notification_id,device_id,status) VALUES(${notification.id},${device.id},'sending')
      ON CONFLICT(notification_id,device_id) DO UPDATE SET status='sending',updated_at=now()
      WHERE notification_deliveries.status='failed' AND notification_deliveries.error_code='MessageRateExceeded' RETURNING id`;
    if (!delivery) continue;
    try {
      const copy = pushCopy(settings, notification);
      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST", signal: AbortSignal.timeout(10_000),
        headers: { "Content-Type": "application/json", ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) },
        body: JSON.stringify({ to: device.token, ...copy, data: { notification_id: notification.id, url: "/settings/notifications" },
          sound: settings.sound ? "default" : null,
          channelId: settings.sound ? settings.vibration ? "wibez-alerts" : "wibez-sound" : settings.vibration ? "wibez-vibrate" : "wibez-silent",
          ...(settings.badges ? { badge: count?.n ?? 0 } : {}), ttl: 3600 }),
      });
      if (response.status === 429) {
        await sql`UPDATE notification_deliveries SET status='failed',error_code='MessageRateExceeded',updated_at=now() WHERE id=${delivery.id}`;
        throw new Error("PushRateLimited");
      }
      if (!response.ok) {
        // Ambiguous acceptance is deliberately not retried: inbox remains
        // available and avoids a duplicate lock-screen alert after timeout.
        await sql`UPDATE notification_deliveries SET status='unknown',error_code='ProviderHttpError',updated_at=now() WHERE id=${delivery.id}`;
        continue;
      }
      const result = await response.json() as { data?: { status?: string; id?: string; details?: { error?: string } } };
      const ticket = result.data;
      if (ticket?.status === "ok" && ticket.id) {
        await sql`UPDATE notification_deliveries SET status='accepted',ticket_id=${ticket.id},updated_at=now() WHERE id=${delivery.id}`;
      } else {
        const code = ticket?.details?.error ?? "ProviderRejected";
        await sql`UPDATE notification_deliveries SET status='failed',error_code=${code.slice(0, 80)},updated_at=now() WHERE id=${delivery.id}`;
        if (code === "DeviceNotRegistered") await sql`UPDATE push_devices SET enabled=false WHERE id=${device.id}`;
        if (code === "MessageRateExceeded") throw new Error("PushRateLimited");
      }
    } catch (error) {
      await sql`UPDATE notification_deliveries SET status='unknown',error_code='AcceptanceUnknown',updated_at=now() WHERE id=${delivery.id} AND status='sending'`;
      if (error instanceof Error && error.message === "PushRateLimited") throw error;
    }
  }
}
async function deliverNotification(id: string) {
  const [row] = await sql`SELECT n.* FROM notifications n JOIN users u ON u.id=n.user_id WHERE n.id=${id} AND u.deleted_at IS NULL`;
  if (!row || row.delivered_at || row.read_at) return;
  const settings = await getNotificationSettings(row.user_id);
  let muted = false;
  if (row.group_id) {
    const [member] = await sql`SELECT notifications_muted FROM group_members WHERE user_id=${row.user_id} AND group_id=${row.group_id} AND left_at IS NULL`;
    if (!member) return;
    muted = member.notifications_muted;
  }
  if (!notificationAllowed(settings, row.category, row.proactive, muted)) return;
  if (row.category === "chat" && row.dedupe_key.startsWith("chat:")) {
    const [message] = await sql`SELECT m.id FROM dev_messages m WHERE m.id::text=${String(row.dedupe_key).split(":")[1]!} AND m.deleted_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM blocks b WHERE(b.blocker_id=${row.user_id} AND b.blocked_id=m.author_id) OR(b.blocked_id=${row.user_id} AND b.blocker_id=m.author_id))
      AND NOT EXISTS(SELECT 1 FROM thread_reads tr WHERE tr.thread_id=m.thread_id AND tr.user_id=${row.user_id} AND tr.last_read_at>=m.created_at)`;
    if (!message) return;
  }
  if (row.request_id && row.dedupe_key.startsWith("plan-reminder:")) {
    const [request] = await sql`SELECT r.id,r.preferred_windows,r.selected_window_index FROM activity_requests r JOIN request_votes v ON v.request_id=r.id
      WHERE r.id=${row.request_id} AND v.user_id=${row.user_id} AND v.vote='in' AND r.status::text = ANY(${[...CONFIRMED_STATUSES]}::text[])`;
    const first = Array.isArray(request?.preferred_windows) ? request.preferred_windows[request.selected_window_index ?? 0] as { start?: string } | undefined : undefined;
    if (!request || !first?.start || new Date(first.start).getTime() <= Date.now()) return;
  }
  const now = new Date();
  const quiet = quietUntil(settings, row.category, now);
  if (quiet) {
    await enqueueJob("notification.deliver", { notificationId: id }, { key: `notification:${id}:quiet:${quiet.toISOString()}`, runAt: quiet }); return;
  }
  if (settings.categories[row.category as NotificationCategory] === "digest") {
    const at = nextDigest(now);
    await enqueueJob("notification.digest", { userId: row.user_id, before: at.toISOString() }, { key: `digest:${row.user_id}:${singaporeDay(at)}`, runAt: at }); return;
  }
  await sendPush(row as PushContent, settings);
  await sql`UPDATE notifications SET delivered_at=now() WHERE id=${id}`;
}

export function registerNotificationJobs() {
  registerJobHandler("notification.deliver", async job => { await deliverNotification(String(job.payload.notificationId)); });
  registerJobHandler("notification.digest", async job => {
    const userId = String(job.payload.userId);
    const settings = await getNotificationSettings(userId);
    const categories = Object.entries(settings.categories).filter(([, mode]) => mode === "digest").map(([key]) => key);
    if (!categories.length) return;
    const rows = await sql`SELECT n.* FROM notifications n WHERE n.user_id=${userId} AND n.read_at IS NULL AND n.delivered_at IS NULL
      AND n.category=ANY(${categories}) AND n.scheduled_for<=${String(job.payload.before)}::timestamptz
      AND (n.group_id IS NULL OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=n.group_id AND gm.user_id=n.user_id AND gm.left_at IS NULL AND NOT gm.notifications_muted))
      AND (n.category<>'chat' OR n.dedupe_key NOT LIKE 'chat:%' OR EXISTS(SELECT 1 FROM dev_messages m WHERE m.id::text=split_part(n.dedupe_key,':',2) AND m.deleted_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM blocks b WHERE(b.blocker_id=${userId} AND b.blocked_id=m.author_id) OR(b.blocked_id=${userId} AND b.blocker_id=m.author_id))))
      AND (n.request_id IS NULL OR n.dedupe_key NOT LIKE 'plan-reminder:%' OR EXISTS(SELECT 1 FROM activity_requests r JOIN request_votes v ON v.request_id=r.id WHERE r.id=n.request_id AND r.status::text = ANY(${[...CONFIRMED_STATUSES]}::text[]) AND v.user_id=n.user_id AND v.vote='in'))
      ORDER BY n.created_at LIMIT 1000`;
    if (!rows.length) return;
    const eligible = rows.filter(row => !quietUntil(settings, row.category, new Date()));
    const paused = rows.filter(row => !eligible.includes(row));
    if (paused.length) {
      const at = paused.map(row => quietUntil(settings, row.category, new Date())!).sort((a, b) => a.getTime() - b.getTime())[0]!;
      await enqueueJob("notification.digest", job.payload, { key: `digest:${userId}:${singaporeDay(new Date(String(job.payload.before)))}:quiet:${at.toISOString()}`, runAt: at });
    }
    if (!eligible.length) return;
    // Use the first inbox ID as a stable delivery key; retries cannot duplicate.
    await sendPush({ id: eligible[0]!.id, user_id: userId, title: "Your WIBEZ daily digest", body: `${eligible.length} updates are ready to view.`, url: "/settings/notifications" }, settings);
    await sql`UPDATE notifications SET delivered_at=now() WHERE id IN ${sql(eligible.map(row => row.id))}`;
  });
}

export async function checkPushReceipts() {
  if (process.env.EXPO_PUSH_ENABLED !== "true") return;
  const rows = await sql`SELECT id,ticket_id,device_id FROM notification_deliveries WHERE status='accepted' AND updated_at<now()-interval '15 minutes' ORDER BY updated_at LIMIT 300`;
  if (!rows.length) return;
  const response = await fetch("https://exp.host/--/api/v2/push/getReceipts", { method: "POST", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json", ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) }, body: JSON.stringify({ ids: rows.map(row => row.ticket_id) }) });
  if (!response.ok) throw new Error("PushReceiptProviderError");
  const result = await response.json() as { data?: Record<string, { status: string; details?: { error?: string } }> };
  for (const row of rows) {
    const receipt = result.data?.[row.ticket_id];
    if (!receipt) continue;
    const error = receipt.details?.error;
    await sql`UPDATE notification_deliveries SET status=${receipt.status === "ok" ? "delivered" : "failed"},error_code=${error?.slice(0, 80) ?? null},updated_at=now() WHERE id=${row.id}`;
    if (error === "DeviceNotRegistered") await sql`UPDATE push_devices SET enabled=false WHERE id=${row.device_id}`;
  }
  await sql`UPDATE notification_deliveries SET status='unknown',error_code='ReceiptExpired' WHERE status='accepted' AND updated_at<now()-interval '24 hours'`;
  await sql`UPDATE notification_deliveries SET status='unknown',error_code='WorkerInterrupted' WHERE status='sending' AND updated_at<now()-interval '10 minutes'`;
}
