import { describe, expect, it, vi } from "vitest";
vi.mock("../worker", () => ({ workerTick: vi.fn(async () => 2) }));
vi.mock("../services/assistant", () => ({ registerAssistantJobs: vi.fn() }));
vi.mock("../services/plan-suggestions", () => ({ registerPlanSuggestionJobs: vi.fn() }));
vi.mock("../services/notification-delivery", () => ({ registerNotificationJobs: vi.fn() }));
vi.mock("../services/calendar", () => ({ syncChangedCalendarEvents: vi.fn() }));
vi.mock("../services/wallet-jobs", () => ({ processWalletJobs: vi.fn() }));
import { workerTick } from "../worker";
import { registerAssistantJobs } from "../services/assistant";
import { registerPlanSuggestionJobs } from "../services/plan-suggestions";
import { registerNotificationJobs } from "../services/notification-delivery";
import { syncChangedCalendarEvents } from "../services/calendar";
import { processWalletJobs } from "../services/wallet-jobs";
import { runScheduledWorkerTick } from "../services/scheduled-worker";

describe("scheduled worker wiring", () => {
  it("registers queue handlers before one tick and includes calendar/wallet without a proactive assistant", async () => {
    expect(await runScheduledWorkerTick()).toBe(2);
    expect(workerTick).toHaveBeenCalledTimes(1);
    expect(workerTick).toHaveBeenCalledWith({ calendar: syncChangedCalendarEvents, wallet: processWalletJobs });
    for (const register of [registerAssistantJobs, registerPlanSuggestionJobs, registerNotificationJobs]) {
      expect(register).toHaveBeenCalledTimes(1);
      expect(vi.mocked(register).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(workerTick).mock.invocationCallOrder[0]!);
    }
  });
});
