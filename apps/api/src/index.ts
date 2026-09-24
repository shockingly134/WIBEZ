import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { env } from "./env";
import { startCron } from "./services/cron";

const app = createApp();

serve({ fetch: app.fetch, port: env.PORT }, () => {
  console.log(`API running on http://localhost:${env.PORT}`);
  // Safe to start in every instance: the tick takes an advisory lock, so extra
  // instances are no-ops rather than duplicate writers.
  startCron();
});

export default app;
