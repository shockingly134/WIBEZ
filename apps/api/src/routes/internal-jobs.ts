import { createHash, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { HttpError, ok } from "../http";
import { runScheduledWorkerTick } from "../services/scheduled-worker";

export const internalJobRoutes = new Hono();
internalJobRoutes.post("/internal/jobs/tick", async c => {
  // Read at request time so secret rotation cannot leave a stale captured value.
  const expected = process.env.JOBS_TOKEN;
  if (!expected?.trim()) throw new HttpError(503, "jobs_not_configured", "Scheduled jobs are not configured.");
  const supplied = c.req.header("X-Jobs-Token") ?? "";
  // Fixed-length digests permit timingSafeEqual even for different input lengths.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(digest(supplied), digest(expected))) {
    throw new HttpError(401, "invalid_jobs_token", "Invalid scheduler credentials.");
  }
  try {
    const processed = await runScheduledWorkerTick();
    return ok(c, { processed });
  } catch {
    // Never expose provider/database messages or the scheduler credential.
    throw new HttpError(503, "jobs_tick_failed", "Scheduled jobs could not finish. Retry later.");
  }
});
internalJobRoutes.all("/internal/jobs/tick", c => {
  c.header("Allow", "POST");
  return c.json({ error: { code: "method_not_allowed", message: "Use POST for scheduled jobs." } }, 405);
});
