# Protected scheduled worker tick

`POST /internal/jobs/tick` authenticates the `X-Jobs-Token` header against server-only `JOBS_TOKEN`, comparing SHA-256 digests with `timingSafeEqual`. No user login, admin session, query parameter or bearer header substitutes for this secret. Empty/whitespace-only configuration disables the endpoint with 503; missing/incorrect headers return 401. Other HTTP methods return 405 without running work.

An authenticated request registers the existing queue handlers, awaits the advisory-locked `cronTick` (quote/window expiry, priority rescoring and ledger checks), then awaits one `workerTick` with calendar and wallet hooks, reminders, push receipt checks and up to 25 queued jobs. It does not start a continuous worker or add a proactive assistant hook. Existing queued jobs may call configured external services; do not invoke this against production as a harmless health check. Use `/health` for liveness and `/ready` for bounded database connectivity checks.

Success: `{ "data": { "processed": 0 } }` (number of queue jobs attempted, not necessarily successfully completed). Existing job failures follow durable-queue retry/dead-letter behavior. Existing worker subsystem failures are logged safely and retried on a future tick; a 200 is not a guarantee that every subsystem succeeded. An uncaught tick failure returns 503 with a generic error for Scheduler retries. Existing subsystem locks, job leases and idempotent handlers protect retries/concurrent replicas; this endpoint does not promise exactly-once execution.

Deployment preparation:

1. Generate a strong random secret privately and store it in Secret Manager. Do not commit it, put it in a URL, or expose it through frontend environment variables. No real token is shipped with this change.
2. Bind it to `JOBS_TOKEN` on the intended Cloud Run API service.
3. Configure Cloud Scheduler to POST to that service's HTTPS `/internal/jobs/tick` every minute, with `X-Jobs-Token` containing the same secret. Restrict who can read/edit the Scheduler job and secret. Never paste the token into logs or PRs.
4. Configure the request timeout and Scheduler attempt deadline to accommodate the slowest bounded tick; monitor retries/backlogs. Queue processing is bounded by count, not a wall-clock deadline. Min instances can remain 0 because the response is sent only after the tick finishes.
5. Use separate tokens and database targets for staging and production. Rotate both the service secret and Scheduler header together.

This prepares application code only; it does not create Cloud Run services, Scheduler jobs or secrets. The existing in-process API cron and separate local worker remain available. Cloud Run no longer needs the timer to execute expiries between requests: the protected tick now awaits them. A cron failure returns 503 before queue processing so Scheduler can retry. `/ready` does not check migration completeness or provider availability; run `pnpm db:verify` and the staged acceptance steps in [the release runbook](RELEASE-DEPLOYMENT.md).
