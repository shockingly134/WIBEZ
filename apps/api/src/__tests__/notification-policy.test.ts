import { describe, expect, it } from "vitest";
import { DEFAULT_NOTIFICATION_SETTINGS } from "@wibez/core";
import { nextDigest, notificationAllowed, pushCopy, quietUntil, singaporeDay } from "../services/notification-policy";
import { retryDelayMs } from "../services/jobs";
import { safeNotificationUrl } from "../services/notification-delivery";

const settings = () => structuredClone(DEFAULT_NOTIFICATION_SETTINGS);
describe("notification privacy and quiet hours", () => {
  it("defers overnight hours across midnight in Singapore", () => {
    const now = new Date("2026-10-18T15:20:30Z");
    expect(quietUntil(settings(), "chat", now)?.toISOString()).toBe("2026-10-19T00:00:00.000Z");
    expect(quietUntil(settings(), "chat", new Date("2026-10-18T23:59:59Z"))?.toISOString()).toBe("2026-10-19T00:00:00.000Z");
    expect(quietUntil(settings(), "chat", new Date("2026-10-19T00:00:00Z"))).toBeNull();
  });
  it("respects daytime quiet hours and explicit category bypass only", () => {
    const s = { ...settings(), quiet_start: "12:00", quiet_end: "14:00", quiet_bypass: ["plan" as const] };
    expect(quietUntil(s, "chat", new Date("2026-10-19T05:00:00Z"))?.toISOString()).toBe("2026-10-19T06:00:00.000Z");
    expect(quietUntil(s, "plan", new Date("2026-10-19T05:00:00Z"))).toBeNull();
  });
  it("turns proactive suggestions off until opted in, and obeys group mute", () => {
    expect(notificationAllowed(settings(), "assistant", true, false)).toBe(false);
    expect(notificationAllowed({ ...settings(), proactive_enabled: true }, "assistant", true, false)).toBe(true);
    expect(notificationAllowed(settings(), "plan", false, true)).toBe(false);
  });
  it("does not leak a title, balance, or body with title-only previews", () => {
    const copy = pushCopy(settings(), { title: "Medical visit", body: "$120 owed to Alex" });
    expect(JSON.stringify(copy)).not.toMatch(/Medical|120|Alex/);
  });
  it("schedules one daily digest at 7pm Singapore and rolls to tomorrow", () => {
    expect(nextDigest(new Date("2026-10-19T10:00:00Z")).toISOString()).toBe("2026-10-19T11:00:00.000Z");
    expect(nextDigest(new Date("2026-10-19T12:00:00Z")).toISOString()).toBe("2026-10-20T11:00:00.000Z");
    expect(singaporeDay(new Date("2026-10-19T18:00:00Z"))).toBe("2026-10-20");
  });
  it("bounds retry backoff", () => { expect(retryDelayMs(1)).toBe(5000); expect(retryDelayMs(3)).toBe(20000); expect(retryDelayMs(999)).toBeLessThanOrEqual(3600000); });
  it("only opens internal destinations with a known draft ID", () => {
    expect(safeNotificationUrl("/wallet/compose?draft=1ac37ffa-7bca-4583-83a3-3bf2f47c3c22")).toContain("/wallet/compose");
    for (const value of ["https://evil.test", "//evil.test/wallet", "/wallet/../admin", "/wallet?redirect=https://evil.test", "/wallet?draft=bad"]) expect(safeNotificationUrl(value)).toBeNull();
  });
});
