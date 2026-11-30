import { recomputeOpenRequests } from "@wibez/db";
import { sql } from "../db";
import { expirePastWindows, expireStaleQuotes } from "./expiry";
import { purgeBookingContacts } from "./booking-contacts";
import { checkLedgerDrift } from "./expenses";

/**
 * The 15-minute tick — ARCHITECTURE §4.
 *
 * Two of the six priority components move with the clock alone: `staleness`
 * climbs while a request waits and `urgency` climbs as its earliest window
 * approaches. Nothing writes to the request when that happens, so without this
 * the queue would rank by how recently each row was touched rather than by how
 * much each one needs working. That is the failure mode the ranking exists to
 * prevent.
 *
 * Expiries run before the rescore: a request that has just expired should not
 * be handed a fresh staleness bump on the way out.
 */
export const CRON_INTERVAL_MS = 15 * 60 * 1000;

/**
 * One 64-bit key, chosen once. Any two processes that pick the same number are
 * serialised against each other, which is the entire point — this must hold
 * across API instances, not just within one.
 */
const TICK_LOCK_KEY = 0x5749_425a; // "WIBZ"

export type CronTickResult = {
  /** true when another instance held the lock and this call did nothing */
  skipped: boolean;
  quotes_expired: number;
  windows_expired: number;
  recomputed: number;
  /** Expenses that would break the ledger's zero-sum property. Always empty. */
  ledger_drift: string[];
  /** Venue contact requests closed and emptied because the event passed. */
  contacts_deleted: number;
  duration_ms: number;
};

const SKIPPED: Omit<CronTickResult, "duration_ms"> = {
  skipped: true, quotes_expired: 0, windows_expired: 0, recomputed: 0, ledger_drift: [], contacts_deleted: 0,
};

/**
 * Idempotent and safe to run concurrently.
 *
 * Idempotent because it derives every score from the current row rather than
 * adjusting it: running twice in a row writes the same numbers the second time.
 * Concurrency-safe because a Postgres advisory lock makes a second caller a
 * no-op rather than a second writer — two instances racing would not corrupt a
 * score, but they would double the expiry transitions, and the loser of that
 * race gets `illegal_transition` on a request the winner already moved.
 *
 * The lock is session-scoped on a reserved connection, not transaction-scoped,
 * because the expiries and the rescore are separate statements that have to sit
 * inside one lock without sharing one transaction.
 */
export async function cronTick(now = new Date()): Promise<CronTickResult> {
  const started = Date.now();
  const reserved = await sql.reserve();
  try {
    const [lock] = await reserved`
      SELECT pg_try_advisory_lock(${TICK_LOCK_KEY}::bigint) AS locked`;
    if (!lock?.locked) {
      console.log("[cron] tick skipped — another instance holds the lock");
      return { ...SKIPPED, duration_ms: Date.now() - started };
    }

    try {
      // First, so nothing later in the tick can keep personal details past their time.
      const contacts = await purgeBookingContacts(now);
      const quotes = await expireStaleQuotes(now);
      const windows = await expirePastWindows(now);
      const recomputed = await recomputeOpenRequests(sql, now);

      /**
       * The ledger's assumptions, watched rather than enforced.
       *
       * Zero-sum follows by construction, so summing the balances would prove
       * nothing. What this looks for is the two states that would break it, both
       * of which Postgres already makes unreachable — which is the point: if one
       * appears, a guarantee the whole feature rests on has been removed.
       * Alarming beats blocking; a drifted row is a bug to find, not a reason to
       * stop the cron.
       */
      const drift = await checkLedgerDrift();
      if (drift.length > 0) {
        console.error(
          `[cron] LEDGER DRIFT: ${drift.length} expense(s) break zero-sum: ${drift.join(", ")}`,
        );
      }

      const duration_ms = Date.now() - started;

      console.log(
        `[cron] tick: rescored ${recomputed} request(s), ` +
        `expired ${quotes.length} quote(s) and ${windows.length} past window(s) ` +
        `in ${duration_ms}ms`,
      );

      return {
        skipped: false,
        quotes_expired: quotes.length,
        windows_expired: windows.length,
        recomputed,
        ledger_drift: drift,
        contacts_deleted: contacts,
        duration_ms,
      };
    } finally {
      await reserved`SELECT pg_advisory_unlock(${TICK_LOCK_KEY}::bigint)`;
    }
  } finally {
    reserved.release();
  }
}

/**
 * Starts the interval. Called from the server entrypoint, never from tests —
 * `cronTick()` is the unit under test and a background timer in a test process
 * would rescore fixtures out from under other tests.
 *
 * `unref()` so the timer never holds the process open on its own: a server
 * shutting down should not wait up to fifteen minutes for a tick.
 */
export function startCron(intervalMs = CRON_INTERVAL_MS) {
  const run = () => {
    cronTick().catch(() => {
      // A failed tick must not take the API down with it. The next one is
      // fifteen minutes away and recomputes from scratch, so a transient
      // failure heals itself.
      console.error("[cron] tick failed; retrying next interval");
    });
  };

  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  run();
  return () => clearInterval(timer);
}
