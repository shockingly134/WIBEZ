import { sql } from "./db";
import { runJobs } from "./services/jobs";
import { checkPushReceipts, registerNotificationJobs } from "./services/notification-delivery";
import { refreshPlanReminders } from "./services/notification-reminders";

type WorkerHooks = { assistant?: () => Promise<unknown>; calendar?: () => Promise<unknown>; wallet?: () => Promise<unknown> };
let stopped = false;

/** Exported for a one-shot operational check. Each subsystem owns a database
 * lease/advisory lock; the generic queue is safe with multiple replicas. */
export async function workerTick(hooks: WorkerHooks = {}) {
  const results = await Promise.allSettled([
    refreshPlanReminders(), checkPushReceipts(),
    hooks.assistant?.(), hooks.calendar?.(), hooks.wallet?.(),
  ]);
  for (let i = 0; i < results.length; i++) if (results[i]?.status === "rejected") {
    // Never log provider bodies, private chat or receipt contents.
    console.error(`Worker subsystem ${i} failed; next tick will retry`);
  }
  return runJobs(25);
}

export async function startWorker(hooks: WorkerHooks = {}, options: { signal?: AbortSignal } = {}) {
  registerNotificationJobs();
  stopped = false;
  const sleepers = new Set<() => void>();
  const stop = () => { stopped = true; for (const finish of [...sleepers]) finish(); };
  process.once("SIGTERM", stop); process.once("SIGINT", stop);
  options.signal?.addEventListener("abort", stop, { once: true });
  if (options.signal?.aborted) stop();
  console.info("WIBEZ background worker is ready");
  async function wait(ms: number) {
    if (stopped || !ms) return;
    await new Promise<void>(resolve => {
      const finish = () => { clearTimeout(timeout); sleepers.delete(finish); resolve(); };
      const timeout = setTimeout(finish, ms);
      sleepers.add(finish);
    });
  }
  async function lane(name: string, task: () => Promise<unknown>, interval: number) {
    while (!stopped) {
      let result: unknown;
      try { result = await task(); }
      catch { console.error(`Worker ${name} failed; retrying without exposing private payloads`); await wait(5000); }
      await wait(interval || (result === 0 ? 1000 : 0));
    }
  }
  // Independent lanes keep a slow OCR or model response from delaying push
  // delivery. Each database lease still protects concurrent worker replicas.
  await Promise.all([
    lane("queue-1", () => runJobs(1), 0), lane("queue-2", () => runJobs(1), 0), lane("queue-3", () => runJobs(1), 0),
    lane("reminders", refreshPlanReminders, 15_000), lane("push receipts", checkPushReceipts, 60_000),
    ...(hooks.assistant ? [lane("assistant", hooks.assistant, 15_000)] : []),
    ...(hooks.calendar ? [lane("calendar", hooks.calendar, 60_000)] : []),
    ...(hooks.wallet ? [lane("wallet", hooks.wallet, 15_000)] : []),
  ]);
  process.off("SIGTERM", stop); process.off("SIGINT", stop);
  options.signal?.removeEventListener("abort", stop);
  await sql.end({ timeout: 5 });
}

// Main's entrypoint wires assistant/calendar/wallet hooks before calling
// startWorker. This module does not start an extra process when tests import it.
