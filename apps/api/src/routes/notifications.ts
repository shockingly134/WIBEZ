import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { notificationSettingsSchema } from "@wibez/core";
import { sql } from "../db";
import { badRequest, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { enqueueNotification, getNotificationSettings } from "../services/notification-delivery";

export const notificationRoutes = new Hono();
notificationRoutes.use("/me/notifications/*", requireAuth);
notificationRoutes.use("/me/notifications", requireAuth);
const uuid = (value: string) => { if (!z.string().uuid().safeParse(value).success) throw badRequest("invalid_id", "Invalid ID"); return value; };

notificationRoutes.get("/me/notifications/settings", async c => {
  const id = c.get("actor").id;
  const [settings, groups, devices] = await Promise.all([
    getNotificationSettings(id),
    sql`SELECT g.id,g.name,gm.notifications_muted AS muted FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=${id} AND gm.left_at IS NULL ORDER BY g.name`,
    sql`SELECT installation_id,platform,updated_at FROM push_devices WHERE user_id=${id} AND enabled ORDER BY updated_at DESC`,
  ]);
  return ok(c, { settings, groups, devices, delivery: { push_configured: process.env.EXPO_PUSH_ENABLED === "true", timezone: "Asia/Singapore" } });
});
notificationRoutes.put("/me/notifications/settings", async c => {
  const parsed = notificationSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequest("invalid_settings", parsed.error.issues.map(issue => issue.message).join("; "));
  const settings = { ...parsed.data, quiet_bypass: [...new Set(parsed.data.quiet_bypass)], reminder_minutes: [...new Set(parsed.data.reminder_minutes)].sort((a, b) => b - a) };
  await sql`INSERT INTO notification_settings(user_id,settings) VALUES(${c.get("actor").id},${JSON.stringify(settings)}::jsonb) ON CONFLICT(user_id) DO UPDATE SET settings=EXCLUDED.settings,updated_at=now()`;
  // Re-evaluate alerts deferred by old quiet-hour settings. Future plan
  // reminders retain their actual scheduled time.
  await sql`UPDATE durable_jobs j SET run_at=now() WHERE j.status='queued' AND j.kind='notification.deliver' AND j.run_at>now()
    AND j.payload->>'notificationId' IN(SELECT id::text FROM notifications WHERE user_id=${c.get("actor").id} AND scheduled_for<=now() AND delivered_at IS NULL)`;
  return ok(c, settings);
});
notificationRoutes.put("/me/notifications/groups/:id", async c => {
  const body = z.object({ muted: z.boolean() }).strict().safeParse(await c.req.json().catch(() => null));
  if (!body.success) throw badRequest("invalid_body", "Choose a mute setting");
  const [row] = await sql`UPDATE group_members SET notifications_muted=${body.data.muted} WHERE group_id=${uuid(c.req.param("id"))} AND user_id=${c.get("actor").id} AND left_at IS NULL RETURNING notifications_muted AS muted`;
  if (!row) throw notFound("group_not_found", "No such group");
  return ok(c, row);
});
notificationRoutes.get("/me/notifications", async c => {
  const userId = c.get("actor").id;
  const visible = sql`n.user_id=${userId} AND n.scheduled_for<=now() AND (n.group_id IS NULL OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.user_id=${userId} AND gm.group_id=n.group_id AND gm.left_at IS NULL))
    AND (n.category<>'chat' OR n.dedupe_key NOT LIKE 'chat:%' OR EXISTS(SELECT 1 FROM dev_messages m WHERE m.id::text=split_part(n.dedupe_key,':',2) AND m.deleted_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM blocks b WHERE(b.blocker_id=${userId} AND b.blocked_id=m.author_id) OR(b.blocked_id=${userId} AND b.blocker_id=m.author_id))))`;
  const [items, count] = await Promise.all([
    sql`SELECT n.id,n.category,n.title,n.body,n.group_id,n.request_id,n.url,n.read_at,n.created_at FROM notifications n WHERE ${visible} ORDER BY n.created_at DESC LIMIT 100`,
    sql`SELECT count(*)::int AS n FROM notifications n WHERE ${visible} AND n.read_at IS NULL`,
  ]);
  return ok(c, { items, unread_count: count[0]?.n ?? 0 });
});
notificationRoutes.post("/me/notifications/:id/read", async c => {
  const id = c.req.param("id");
  const rows = await sql`UPDATE notifications SET read_at=now() WHERE user_id=${c.get("actor").id} AND read_at IS NULL AND scheduled_for<=now() ${id === "all" ? sql`` : sql`AND id=${uuid(id)}`} RETURNING id`;
  return ok(c, { updated: rows.length });
});
notificationRoutes.post("/me/notifications/devices", async c => {
  const parsed = z.object({ installation_id: z.string().uuid(), token: z.string().regex(/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/), platform: z.enum(["ios", "android"]) }).strict().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequest("invalid_device", "A valid native Expo push token is required");
  const input = parsed.data;
  await sql.begin(async tx => {
    // Possession of the unguessable device token binds this installation to
    // its current authenticated account. Old accounts cannot receive private
    // alerts on a shared phone after a successful account switch.
    await tx`SELECT id FROM users WHERE id=${c.get("actor").id} FOR UPDATE`;
    await tx`DELETE FROM push_devices WHERE (installation_id=${input.installation_id} OR token=${input.token}) AND user_id<>${c.get("actor").id}`;
    await tx`DELETE FROM push_devices WHERE token=${input.token} AND installation_id<>${input.installation_id}`;
    await tx`INSERT INTO push_devices(user_id,installation_id,token,platform) VALUES(${c.get("actor").id},${input.installation_id},${input.token},${input.platform}) ON CONFLICT(installation_id) DO UPDATE SET token=EXCLUDED.token,platform=EXCLUDED.platform,enabled=true,updated_at=now()`;
    await tx`DELETE FROM push_devices WHERE user_id=${c.get("actor").id} AND id IN(SELECT id FROM push_devices WHERE user_id=${c.get("actor").id} ORDER BY updated_at DESC OFFSET 10)`;
  });
  return ok(c, { registered: true });
});
notificationRoutes.delete("/me/notifications/devices/:id", async c => {
  await sql`DELETE FROM push_devices WHERE installation_id=${uuid(c.req.param("id"))} AND user_id=${c.get("actor").id}`;
  return ok(c, { removed: true });
});
notificationRoutes.post("/me/notifications/test", async c => {
  const userId = c.get("actor").id;
  // Serialize rate check and insert, including concurrent test requests.
  await sql.begin(async tx => {
    await tx`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
    const [recent] = await tx`SELECT id FROM notifications WHERE user_id=${userId} AND dedupe_key LIKE 'test:%' AND created_at>now()-interval '1 minute' LIMIT 1`;
    if (recent) throw badRequest("rate_limited", "Wait a minute before sending another test");
    const [row] = await tx`INSERT INTO notifications(user_id,category,title,body,dedupe_key) VALUES(${userId},'plan','Notifications are connected','Your WIBEZ notifications are ready.',${`test:${randomUUID()}`}) RETURNING id`;
    await tx`INSERT INTO durable_jobs(kind,payload,idempotency_key) VALUES('notification.deliver',${JSON.stringify({ notificationId: row!.id })}::jsonb,${`notification:${row!.id}`})`;
  });
  // Test is visible in the inbox; enqueue its existing ID rather than create
  // another message. Preferences and quiet hours still apply.
  return ok(c, { queued: true });
});

// Imported here intentionally so providers can use the same publication path.
export { enqueueNotification };
