import { pgTable, uuid, varchar, text, integer, timestamp, jsonb, boolean, date, primaryKey, uniqueIndex } from "drizzle-orm/pg-core";
// Foreign keys and checks are owned by the hand-written migration.
export const durableJobs = pgTable("durable_jobs", {
  id: uuid("id").primaryKey().defaultRandom(), kind: varchar("kind", { length: 80 }).notNull(),
  idempotency_key: varchar("idempotency_key", { length: 240 }).notNull().unique(), payload: jsonb("payload").notNull().default({}),
  status: varchar("status", { length: 16 }).notNull().default("queued"), run_at: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0), max_attempts: integer("max_attempts").notNull().default(5),
  lease_until: timestamp("lease_until", { withTimezone: true }), lease_owner: uuid("lease_owner"), last_error: varchar("last_error", { length: 500 }),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(), completed_at: timestamp("completed_at", { withTimezone: true }),
});
export const notificationSettings = pgTable("notification_settings", {
  user_id: uuid("user_id").primaryKey(), settings: jsonb("settings").notNull(), updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const pushDevices = pgTable("push_devices", {
  id: uuid("id").primaryKey().defaultRandom(), user_id: uuid("user_id").notNull(), installation_id: uuid("installation_id").notNull().unique(),
  token: text("token").notNull().unique(), platform: varchar("platform", { length: 10 }).notNull(), enabled: boolean("enabled").notNull().default(true), updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(), user_id: uuid("user_id").notNull(), category: varchar("category", { length: 20 }).notNull(), title: varchar("title", { length: 140 }).notNull(), body: varchar("body", { length: 700 }).notNull(),
  group_id: uuid("group_id"), request_id: uuid("request_id"), url: varchar("url", { length: 300 }), dedupe_key: varchar("dedupe_key", { length: 240 }).notNull(), proactive: boolean("proactive").notNull().default(false),
  scheduled_for: timestamp("scheduled_for", { withTimezone: true }).notNull().defaultNow(), read_at: timestamp("read_at", { withTimezone: true }), delivered_at: timestamp("delivered_at", { withTimezone: true }), created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({ dedupe: uniqueIndex("notifications_user_id_dedupe_key_key").on(t.user_id, t.dedupe_key) }));
export const notificationDeliveries = pgTable("notification_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(), notification_id: uuid("notification_id").notNull(), device_id: uuid("device_id").notNull(), status: varchar("status", { length: 20 }).notNull(), ticket_id: text("ticket_id"), error_code: varchar("error_code", { length: 80 }), updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => ({ dedupe: uniqueIndex("notification_deliveries_notification_id_device_id_key").on(t.notification_id, t.device_id) }));
export const notificationDailyUsage = pgTable("notification_daily_usage", {
  user_id: uuid("user_id").notNull(), day: date("day").notNull(), proactive_count: integer("proactive_count").notNull().default(0),
}, t => ({ pk: primaryKey({ columns: [t.user_id, t.day] }) }));
export const planReminderSnapshots = pgTable("plan_reminder_snapshots", {
  request_id: uuid("request_id").primaryKey(), signature: text("signature").notNull(), updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
