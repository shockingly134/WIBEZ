# Backend release handoff — 28 November 2026

Scope: Chetan's API/backend, retrieval/cost controls, Firebase API identity,
private clash endpoint and deployment preparation. Shan's frontend files are
unchanged. Based on current main `1ab762c` (PRs 22, 25, 26 and 27 merged; main
CI passed). Work is on `codex/backend-release-preflight-nov28`.

## Confirmed container defect recorded before fixing

**High / release blocker:** `Dockerfile:3,18-19` and the matching preparation/
`USER node`/pnpm startup lines in `deploy/api.Dockerfile`, `deploy/worker.Dockerfile`,
`deploy/web.Dockerfile` and `deploy/mobile.Dockerfile`.

Corepack prepares pnpm as root at image build time. Runtime executes as `node`,
whose default Corepack cache is different. In a private Docker network, the
built API image's `pnpm --filter @wibez/db db:migrate` tried to download pnpm
9.14.4 from npm and failed before connecting to the disposable database. API
startup uses the same launcher. A build/typecheck pass does not prove startup.

Fix: prepare pnpm in an explicit shared, readable cache in all image definitions,
then verify the non-root image can run migrations, health/readiness, auth/CORS
and a protected Scheduler tick without public-network access. No real credentials
or application data are required.

## Offline release configuration check

`pnpm release:check` validates a production configuration snapshot without
contacting Firebase, Tavily, Postgres or any model. It prints fixed status/code/
message fields, never values or parser exceptions. Local `.env` is loaded only
for this command's process; use `--no-local-env` in secret-injected environments.
Checks include project alignment, actual service-account email project, RSA key
parsing, exact HTTPS CORS origins, separate long auth/Scheduler secrets,
production/development flags and Tavily cap/key availability. Key parsing does
not prove key ownership, validity or remote permissions.

The local snapshot remains development configuration. It has development flags,
local DB/CORS and insufficient/missing production auth/Scheduler secrets, as
expected. More importantly, its Admin project/service-account email do not match
`wibezhackathon`. The complete public web config and CLI alias now match. Nothing
was relabelled or replaced; proper target credentials still require the owner.

## Verification

- Baseline current main: **2,172 passed, 6 TODOs** across the full workspace.
  Tests used isolated local PostgreSQL and mocked providers. Current main CI
  was green before this branch; this new branch has not been published.
- Final API suite after changes: **843 passed, 5 TODOs** across 63 files,
  including 15 new offline-preflight cases. All workspace typechecks passed;
  final API typecheck passed again after adding the rollback regression.
- Closed the suggestion-choice rollback TODO with a real-database regression:
  inject failure at the vote boundary after the real plan INSERT, assert no
  plan/audit survives, the set remains ready, and retry creates one plan/vote.
  The existing production transaction already satisfies this guarantee; no
  plan-lifecycle rewrite was needed. The other five TODOs remain unverified
  future atomicity guarantees, not passing tests.
- Fresh, historical `e5f4b8e` and `44e9c99`, repeat and concurrent migrations
  passed at **40 migrations**, including the new eight-option migration.
- Fresh/repeat demo seeding passed in a dedicated local database, followed by
  **86/86 invariants**. Five accounts, two groups and demo dates were generated
  using only synthetic credentials; no generated password was displayed.
- API Docker image built on Node 22. Non-root `pnpm --version` now returns
  `9.14.4` with `--network none`. The pre-fix image reproduced a registry fetch
  failure instead. CI now builds the image and checks this exact offline
  non-root behavior. All five Docker definitions use the shared cache; only
  the root API target was built/run in this follow-up.
- In an **internal-only Docker network**, migrated a separate PostgreSQL 16
  container and passed **86/86 invariants**. Seeded synthetic demo accounts,
  then passed **14 actual API runtime checks**: health/readiness/no-store,
  unauthenticated rejection, production dev-auth rejection, allowed/denied
  CORS origins, Scheduler wrong-secret/method rejection and awaited empty
  tick, password sign-in, seeded group listing, private clash response,
  identity-override rejection and logout/session invalidation.
- Paused the disposable database: `/ready` returned 503 in about 3.1 seconds
  while `/health` stayed 200. Resuming the database restored readiness to 200.
- Offline image inspection found no local env/IDE/credential directories in
  application source; runtime UID was 1000. The image was not pushed.
- `git diff --check` passed. No frontend source, local credentials, remote
  Firebase settings, application database or provider budget was changed.
- Temporary containers/internal network were removed and the audit-only local
  PostgreSQL cluster stopped. The fixed `wibez-backend-audit:nov28` image remains
  local for review; Docker Desktop was started for these checks and remains on.

The first smoke harness expected 401 for production dev impersonation; the
documented contract is 403 `dev_auth_disabled`, which was verified explicitly.
Host-to-container requests are blocked by the internal-only network; checks
ran against loopback inside the API container. Neither was an application bug.

## What remains on Chetan's side

1. **Actual target credentials:** obtain an authorized `wibezhackathon` service
   account (or deliberately implement a reviewed ADC-based alternative).
   Replace credentials as a complete matching set through the intended secret
   mechanism; never relabel the old key. This work did not create/download keys,
   modify `.env`, or change IAM/remote Firebase settings.
2. **Production environment:** supply independent random `AUTH_SECRET` and
   `JOBS_TOKEN`, production mode, exact hosted HTTPS CORS origins, intended DB,
   a dedicated Tavily key/cap, and disabled dev/fixture flags. Run
   `pnpm release:check --no-local-env` with the intended injected values.
   The development snapshot's failures are not evidence about deployed config.
3. **Live Auth acceptance:** prove verified-email link registration/recovery
   on the intended origin. If enabling Firebase Bearer sign-in, also verify
   real issuer/disabled-user/revoked-token behavior and safe linking. Existing
   WIBEZ password/session sign-in was verified locally in production mode.
4. **Bearer recovery decision:** WIBEZ logout-everywhere/password reset revoke
   database sessions only. Complete the reviewed Firebase cutoff/revocation
   design before claiming unified Firebase recovery. This need not delay a
   demo explicitly using the current legacy-session path.
5. **After separate deployment authorization:** validate real secret bindings,
   staging migrations, Scheduler delivery/retries/timeouts and rollback revision.
   Local containers cannot prove Cloud Run/IAM/SSL/DNS or database backups.
6. **Provider dashboard check:** choose the Tavily cap below actual remaining
   allowance and check project-side Gemini controls. Offline reservations are
   not a live balance or project-wide Gemini spending limit. No live Tavily or
   Gemini call was made here.

The private-clash API, shared contract, authorization and database behavior are
ready for Shan's integration. Clash UI, Firebase client lifecycle, fit-check,
privacy UI, browser/Nano and final judge walkthrough remain Shan's frontend
work; none of those files was edited. No merge, push or deployment was performed
in this follow-up; changes are local on the named branch.
