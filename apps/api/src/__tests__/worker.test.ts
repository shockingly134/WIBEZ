import { describe, expect, it, vi } from "vitest";
vi.mock("../db", () => ({ sql: { end: vi.fn(async () => undefined) } }));
vi.mock("../services/jobs", () => ({ runJobs: vi.fn(async () => 0) }));
vi.mock("../services/notification-delivery", () => ({ checkPushReceipts: vi.fn(async () => undefined), registerNotificationJobs: vi.fn() }));
vi.mock("../services/notification-reminders", () => ({ refreshPlanReminders: vi.fn(async () => undefined) }));
import { startWorker } from "../worker";

describe("worker shutdown", () => {
  it("uses one process listener per signal and removes it after all lanes stop", async () => {
    const beforeTerm = process.listenerCount("SIGTERM"), beforeInt = process.listenerCount("SIGINT");
    const stop = new AbortController();
    const done = startWorker({ assistant: async () => undefined, calendar: async () => undefined, wallet: async () => undefined }, { signal: stop.signal });
    await Promise.resolve(); await Promise.resolve();
    expect(process.listenerCount("SIGTERM")).toBe(beforeTerm + 1);
    expect(process.listenerCount("SIGINT")).toBe(beforeInt + 1);
    stop.abort(); await done;
    expect(process.listenerCount("SIGTERM")).toBe(beforeTerm);
    expect(process.listenerCount("SIGINT")).toBe(beforeInt);
  });
});
