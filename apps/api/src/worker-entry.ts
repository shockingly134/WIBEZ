import { registerAssistantJobs, processAssistantSuggestions } from "./services/assistant";
import { syncChangedCalendarEvents } from "./services/calendar";
import { processWalletJobs } from "./services/wallet-jobs";
import { startWorker } from "./worker";
import { registerPlanSuggestionJobs } from "./services/plan-suggestions";
import { createServer } from "node:http";
import { sql } from "./db";

// Local launcher readiness. Railway workers can run without an HTTP listener.
if (process.env.WORKER_HEALTH_PORT) {
  const server = createServer(async (request, response) => {
    response.setHeader("content-type", "application/json");
    response.setHeader("cache-control", "no-store");
    if (request.url !== "/health") { response.writeHead(404).end(); return; }
    try { await sql`SELECT 1`; response.end(JSON.stringify({ data: { status: "ok" } })); }
    catch { response.writeHead(503).end(JSON.stringify({ error: { code: "database_unavailable" } })); }
  });
  server.listen(Number(process.env.WORKER_HEALTH_PORT), "127.0.0.1");
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => server.close());
}

registerAssistantJobs();
registerPlanSuggestionJobs();
void startWorker({ assistant: processAssistantSuggestions, calendar: syncChangedCalendarEvents, wallet: processWalletJobs }).catch(() => {
  console.error("Background worker could not start. Check database connectivity and migrations.");
  process.exitCode = 1;
});
