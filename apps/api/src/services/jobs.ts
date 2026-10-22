import { randomUUID } from "node:crypto";
import { sql } from "../db";

export type DurableJob = { id: string; kind: string; payload: Record<string, unknown>; idempotencyKey: string; attempt: number };
export type JobHandler = (job: DurableJob) => Promise<void>;
const handlers = new Map<string, JobHandler>();
export function registerJobHandler(kind: string, handler: JobHandler) { handlers.set(kind, handler); }

/** The unique key is permanent, including after completion. Handlers must also
 * use it for externally visible writes: a worker crash can replay a lease. */
export async function enqueueJob(kind: string, payload: Record<string, unknown>, options: { key: string; runAt?: Date; maxAttempts?: number }) {
  if (!/^[a-z][a-z0-9._-]{1,79}$/.test(kind) || options.key.length > 240 || Buffer.byteLength(JSON.stringify(payload)) > 65536) throw new Error("Invalid job");
  const [job] = await sql`
    INSERT INTO durable_jobs (kind,payload,idempotency_key,run_at,max_attempts)
    VALUES (${kind},${JSON.stringify(payload)}::jsonb,${options.key},${(options.runAt ?? new Date()).toISOString()},${options.maxAttempts ?? 5})
    ON CONFLICT (idempotency_key) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key RETURNING id,status`;
  return job!;
}
export function retryDelayMs(attempt: number) { return Math.min(3_600_000, 5000 * 2 ** Math.min(Math.max(attempt - 1, 0), 10)); }

/** SKIP LOCKED supports multiple replicas. A heartbeat keeps long OCR jobs
 * leased. Each write checks the lease token, so a stale worker cannot finish
 * another worker's job. The business handler still owns idempotency. */
export async function runJobs(limit = 10, kinds?: string[]): Promise<number> {
  let processed = 0;
  for (let i = 0; i < limit; i++) {
    const lease = randomUUID();
    const [row] = await sql`
      UPDATE durable_jobs SET status='running',attempts=attempts+1,lease_owner=${lease},lease_until=now()+interval '2 minutes'
      WHERE id=(SELECT id FROM durable_jobs WHERE
        (status='queued' AND run_at<=now() OR status='running' AND lease_until<now())
        AND attempts<max_attempts ${kinds ? sql`AND kind=ANY(${kinds})` : sql``} ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`;
    if (!row) break;
    const heartbeat = setInterval(() => {
      void sql`UPDATE durable_jobs SET lease_until=now()+interval '2 minutes' WHERE id=${row.id} AND lease_owner=${lease} AND status='running'`.catch(() => undefined);
    }, 30_000);
    heartbeat.unref();
    try {
      const handler = handlers.get(row.kind);
      if (!handler) throw new Error(`No handler registered: ${row.kind}`);
      await handler({ id: row.id, kind: row.kind, payload: row.payload, idempotencyKey: row.idempotency_key, attempt: row.attempts });
      await sql`UPDATE durable_jobs SET status='done',completed_at=now(),lease_until=NULL,lease_owner=NULL,last_error=NULL WHERE id=${row.id} AND lease_owner=${lease}`;
    } catch (error) {
      // Provider errors can contain credentials or receipt text. Persist a
      // bounded class/code only; use private operational logs for diagnostics.
      const name = error instanceof Error ? error.name : "JobError";
      await sql`UPDATE durable_jobs SET status=${row.attempts >= row.max_attempts ? "dead" : "queued"},
        run_at=${new Date(Date.now() + retryDelayMs(row.attempts)).toISOString()},last_error=${name.slice(0, 80)},lease_until=NULL,lease_owner=NULL
        WHERE id=${row.id} AND lease_owner=${lease}`;
    } finally { clearInterval(heartbeat); }
    processed++;
  }
  await sql`UPDATE durable_jobs SET status='dead',lease_until=NULL,lease_owner=NULL,last_error='LeaseExpiredAtRetryLimit' WHERE status='running' AND lease_until<now() AND attempts>=max_attempts`;
  return processed;
}
