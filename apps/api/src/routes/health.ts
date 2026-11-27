import { Hono } from "hono";
import { sql } from "../db";

export const healthRoutes = new Hono();
let probe: Promise<unknown> | undefined;

// Liveness does not depend on the database or any paid provider.
healthRoutes.get("/health", c =>
  c.json({ data: { status: "ok", timestamp: new Date().toISOString() } }));

// Separate readiness: a dead pool/database must not pass deployment acceptance.
// This checks connectivity only; migrations still require db:verify. Share one
// outstanding query so a stalled pool cannot accumulate probes. The response
// is bounded; the query may finish later. Do not cancel through postgres-js:
// its cancellation connection can reject without exposing a catchable promise.
healthRoutes.get("/ready", async c => {
  const query = probe ??= Promise.resolve(sql`SELECT 1`).finally(() => { probe = undefined; });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      query,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("readiness timeout")), 3000);
      }),
    ]);
    return c.json({ data: { status: "ready" } });
  } catch {
    return c.json({ error: { code: "database_unavailable", message: "Database is not ready." } }, 503);
  } finally {
    clearTimeout(timer);
  }
});
