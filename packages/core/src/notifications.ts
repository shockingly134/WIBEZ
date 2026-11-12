import { z } from "zod";

export const notificationCategories = ["plan", "chat", "expense", "assistant"] as const;
export type NotificationCategory = typeof notificationCategories[number];
const category = z.enum(notificationCategories);
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const notificationSettingsSchema = z.object({
  categories: z.object({ plan: z.enum(["immediate", "digest", "off"]), chat: z.enum(["immediate", "digest", "off"]), expense: z.enum(["immediate", "digest", "off"]), assistant: z.enum(["immediate", "digest", "off"]) }),
  preview: z.enum(["full", "title_only"]),
  sound: z.boolean(), vibration: z.boolean(), badges: z.boolean(),
  quiet_enabled: z.boolean(), quiet_start: clock, quiet_end: clock,
  quiet_bypass: z.array(category).max(4),
  reminder_minutes: z.array(z.number().int().min(5).max(10080)).max(5),
  proactive_enabled: z.boolean(), proactive_daily_cap: z.number().int().min(1).max(5),
}).strict();
export type NotificationSettings = z.infer<typeof notificationSettingsSchema>;
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  categories: { plan: "immediate", chat: "immediate", expense: "immediate", assistant: "immediate" },
  preview: "title_only", sound: true, vibration: true, badges: true,
  quiet_enabled: true, quiet_start: "22:00", quiet_end: "08:00", quiet_bypass: [],
  reminder_minutes: [1440, 60], proactive_enabled: false, proactive_daily_cap: 1,
};
export type NotificationRow = {
  id: string; category: NotificationCategory; title: string; body: string;
  group_id: string | null; request_id: string | null; url: string | null;
  read_at: string | null; created_at: string;
};
export type NotificationsSettingsResponse = {
  settings: NotificationSettings;
  groups: { id: string; name: string; muted: boolean }[];
  devices: { installation_id: string; platform: string; updated_at: string }[];
  delivery: { push_configured: boolean; timezone: "Asia/Singapore" };
};
type Request = <T>(method: string, path: string, body?: unknown) => Promise<T>;
export function createNotificationsClient(request: Request) {
  return {
    settings: () => request<NotificationsSettingsResponse>("GET", "/me/notifications/settings"),
    updateSettings: (settings: NotificationSettings) => request<NotificationSettings>("PUT", "/me/notifications/settings", settings),
    muteGroup: (id: string, muted: boolean) => request<{ muted: boolean }>("PUT", `/me/notifications/groups/${id}`, { muted }),
    inbox: () => request<{ items: NotificationRow[]; unread_count: number }>("GET", "/me/notifications"),
    markRead: (id: string | "all") => request<{ updated: number }>("POST", `/me/notifications/${id}/read`),
    registerDevice: (input: { installation_id: string; token: string; platform: "ios" | "android" }) => request<{ registered: true }>("POST", "/me/notifications/devices", input),
    removeDevice: (id: string) => request<{ removed: true }>("DELETE", `/me/notifications/devices/${id}`),
    testNotification: () => request<{ queued: true }>("POST", "/me/notifications/test"),
  };
}
