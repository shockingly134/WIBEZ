import { DEFAULT_NOTIFICATION_SETTINGS, type NotificationCategory, type NotificationSettings } from "@wibez/core";

export function singaporeDay(date: Date) { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit" }).format(date); }
export function quietUntil(settings: NotificationSettings, category: NotificationCategory, now: Date): Date | null {
  if (!settings.quiet_enabled || settings.quiet_bypass.includes(category) || settings.quiet_start === settings.quiet_end) return null;
  const sg = new Date(now.getTime() + 8 * 3_600_000);
  const minutes = sg.getUTCHours() * 60 + sg.getUTCMinutes();
  const parse = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  const start = parse(settings.quiet_start), end = parse(settings.quiet_end);
  const quiet = start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
  if (!quiet) return null;
  const remaining = (end - minutes + 1440) % 1440;
  return new Date(now.getTime() + remaining * 60_000 - now.getUTCSeconds() * 1000 - now.getUTCMilliseconds());
}
export function nextDigest(now: Date): Date {
  const sg = new Date(now.getTime() + 8 * 3_600_000);
  sg.setUTCHours(19, 0, 0, 0);
  if (sg.getTime() - 8 * 3_600_000 <= now.getTime()) sg.setUTCDate(sg.getUTCDate() + 1);
  return new Date(sg.getTime() - 8 * 3_600_000);
}
export function notificationAllowed(settings: NotificationSettings, category: NotificationCategory, proactive: boolean, muted: boolean) {
  return !muted && settings.categories[category] !== "off" && (!proactive || settings.proactive_enabled);
}
export function pushCopy(settings: NotificationSettings, input: { title: string; body: string }) {
  // Title-only protects details on lock screens. Titles must never contain
  // balances, private chat bodies, or other sensitive provider content.
  return settings.preview === "title_only" ? { title: "WIBEZ", body: "You have an update. Open WIBEZ to view it." } : input;
}
export function settingsOrDefault(value: unknown): NotificationSettings {
  const incoming = value && typeof value === "object" ? value as Partial<NotificationSettings> : {};
  return { ...DEFAULT_NOTIFICATION_SETTINGS, ...incoming, categories: { ...DEFAULT_NOTIFICATION_SETTINGS.categories, ...incoming.categories } };
}
