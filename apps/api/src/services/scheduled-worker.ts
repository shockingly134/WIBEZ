import { registerAssistantJobs } from "./assistant";
import { syncChangedCalendarEvents } from "./calendar";
import { registerNotificationJobs } from "./notification-delivery";
import { registerPlanSuggestionJobs } from "./plan-suggestions";
import { processWalletJobs } from "./wallet-jobs";
import { workerTick } from "../worker";

/** One awaited tick: Cloud Run must not acknowledge work and continue after responding. */
export async function runScheduledWorkerTick(): Promise<number> {
  // Queue registrations are idempotent. The HTTP process does not import worker-entry.
  registerAssistantJobs();
  registerPlanSuggestionJobs();
  registerNotificationJobs();
  // No proactive assistant hook: scheduling does not enable additional model calls.
  // Existing queue leases and subsystem locks protect concurrent replicas/retries.
  return workerTick({ calendar: syncChangedCalendarEvents, wallet: processWalletJobs });
}
