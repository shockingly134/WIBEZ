import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../worker", () => ({ workerTick: vi.fn(async () => 2) }));
vi.mock("../services/assistant", () => ({ registerAssistantJobs: vi.fn() }));
vi.mock("../services/plan-suggestions", () => ({ registerPlanSuggestionJobs: vi.fn() }));
vi.mock("../services/notification-delivery", () => ({ registerNotificationJobs: vi.fn() }));
vi.mock("../services/calendar", () => ({ syncChangedCalendarEvents: vi.fn() }));
vi.mock("../services/wallet-jobs", () => ({ processWalletJobs: vi.fn() }));
vi.mock("../services/cron", () => ({ cronTick: vi.fn(async () => ({})) }));
import { workerTick } from "../worker";
import { registerAssistantJobs } from "../services/assistant";
import { registerPlanSuggestionJobs } from "../services/plan-suggestions";
import { registerNotificationJobs } from "../services/notification-delivery";
import { syncChangedCalendarEvents } from "../services/calendar";
import { processWalletJobs } from "../services/wallet-jobs";
import { runScheduledWorkerTick } from "../services/scheduled-worker";
import { cronTick } from "../services/cron";

beforeEach(() => { vi.clearAllMocks(); });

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
  it("awaits expiry and rescoring before draining jobs or acknowledging the request", async () => {
    let finish!: () => void;
    vi.mocked(cronTick).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({} as Awaited<ReturnType<typeof cronTick>>);
    }));
    const pending = runScheduledWorkerTick();
    expect(cronTick).toHaveBeenCalledTimes(1);
    expect(workerTick).not.toHaveBeenCalled();
    finish();
    expect(await pending).toBe(2);
    expect(workerTick).toHaveBeenCalledTimes(1);
  });
  it("propagates cron failures so the protected route can return a retryable 503", async () => {
    vi.mocked(cronTick).mockRejectedValueOnce(new Error("database unavailable"));
    await expect(runScheduledWorkerTick()).rejects.toThrow("database unavailable");
    expect(workerTick).not.toHaveBeenCalled();
  });
});
