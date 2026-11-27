import { registerAssistantJobs } from "./assistant";
import { syncChangedCalendarEvents } from "./calendar";
import { registerNotificationJobs } from "./notification-delivery";
import { registerPlanSuggestionJobs } from "./plan-suggestions";
import { processWalletJobs } from "./wallet-jobs";
import { workerTick } from "../worker";
import { cronTick } from "./cron";

/** One awaited tick: Cloud Run must not acknowledge work and continue after responding. */
export async function runScheduledWorkerTick(): Promise<number> {
  // Queue registrations are idempotent. The HTTP process does not import worker-entry.
  registerAssistantJobs();
  registerPlanSuggestionJobs();
  registerNotificationJobs();
  // Expiry/rescoring must run while Cloud Run is serving a request. An API
  // interval alone cannot make progress at zero instances or between requests.
  // cronTick owns an advisory lock shared with the legacy interval/replicas.
  await cronTick();
  // No proactive assistant hook: scheduling does not enable additional model calls.
  // Existing queue leases and subsystem locks protect concurrent replicas/retries.
  return workerTick({ calendar: syncChangedCalendarEvents, wallet: processWalletJobs });
}
