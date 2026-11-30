# Firebase hybrid planning release runbook

Instructions cross-checked against repository source on 30 November 2026.
This is a preparation/acceptance runbook, not evidence of deployment. This
documentation pass did not inspect private configuration, change Firebase
remotely, deploy services or call live Tavily/Gemini. For dated prior checks,
see the [27 November audit](RELEASE-READINESS-2026-11-27.md),
[28 November backend follow-up](BACKEND-RELEASE-HANDOFF-2026-11-28.md) and
[30 November judge handoff](hackathon/JUDGE-POLISH-2026-11-30.md).
Start with [Firebase setup](FIREBASE-SETUP.md) for service provisioning and the
default/Auth/AI/App Check/Remote Config project map.
> 30 November update: explicit keyless ADC support is prepared in this change. Use the [current identity handoff](CLOUD-RUN-IDENTITY-PREPARATION.md#30-november-release-handoff); earlier local certificate observations below are historical, not the intended Cloud Run configuration. Production DB/origins, IAM and hosted acceptance remain unresolved.

# 28 November release runbook

Status refreshed on 28 November 2026. See the [backend follow-up](BACKEND-RELEASE-HANDOFF-2026-11-28.md)
for current-main/container checks and Chetan's remaining tasks. This is a preparation/acceptance runbook,
not evidence of deployment. Nothing in this audit changed Firebase remotely,
deployed a service, pushed a branch or called live Tavily/Gemini. See the
[audit](RELEASE-READINESS-2026-11-27.md) for precise findings and validation.

## Release scope and project identity

Target **`wibezhackathon`**. `.firebaserc` now points there; always include the
project explicitly in an owner-approved Firebase command. This alias selects
a deployment destination, not credentials or runtime authentication.

`packages/core/src/firebase-config.ts` contains the public `wibezhackathon` web
configuration. Verify that the intended server Admin project and credentials
actually match it before release; never change a project label on another
project's key or service account. The November audit recorded a mismatch in
its then-local configuration. That is dated evidence, not a claim about the
current operator environment, which this documentation pass did not inspect.

API Bearer verification reads the Admin project's configured identity; email
link verification reads the shared web config. Browser AI can select a named,
separate app using its three AI-only variables. Remote Config still uses the
default app. All of these paths must be intentional and tested together.
The generic `EXPO_PUBLIC_FIREBASE_*` and `NEXT_PUBLIC_FIREBASE_*` placeholders
do not override the shared configuration. The current Admin verifier requires
its explicit certificate tuple; Cloud Run identity alone does not configure it.

The current frontend signs in with WIBEZ passwords/Postgres sessions after
Firebase email-link registration. `setFirebaseToken` has no login/refresh
integration. Choose that supported legacy session journey for the immediate
demo, or finish the Bearer lifecycle with Shan before claiming Firebase Auth
end to end. Logout-everywhere/password reset currently revoke only Postgres
sessions, not Firebase refresh sessions. No new auth migration was added here.

## Local verification and setup

Run `pnpm release:check` against the intended server environment before release.
It makes no external calls and prints only fixed pass/fail/warning messages.
It exits nonzero for production configuration blockers. By default it loads
missing variables from root `.env`; use `pnpm release:check --no-local-env`
when checking an environment with injected secrets. It never changes the file.
This is a configuration check, not credential, migration or live acceptance.

Use Node 20+ and pinned pnpm `9.14.4`; CI uses Node 20, Docker uses Node 22.
The audit ran on Node 24.16.0, then restored and reverified dependencies using
the pinned pnpm version and unchanged frozen lockfile. A new
machine should run `corepack pnpm@9.14.4 install --frozen-lockfile` first.

`./dev setup` provisions ignored local configuration, migrates and creates a
development-only account; it preserves existing groups/messages. It was
inspected, not run against the user's application database during this audit.
See [local development](LOCAL-DEVELOPMENT.md). Never deploy that local account.

For isolated tests, use a local `TEST_DATABASE_URL` ending in `_test`. The test
runner migrates this database and refuses an explicit non-test database name.
It loads missing values from local `.env`, so a credential-free test shell or
clean checkout is preferable. The audit used a temporary PostgreSQL 16 cluster
on localhost port 55439, blanked local variable values, and supplied synthetic
PayNow details and the public Nebius base URL to tests whose fakes expect them.
All provider responses remained mocks. Treat those versions and counts as
historical validation; record the revision and results of the candidate being
released separately.

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter @wibez/db db:check-merge  # temporary LOCAL databases only
pnpm db:verify
pnpm build
```

`db:check-merge` needs the two historical commits in local Git history; a shallow
clone may need those refs before running it. Never run `db:reset`, development
seeds, or destructive tests against staging/production data. `pnpm build`
exports Expo web/iOS/Android bundles and builds Next/API; it does not sign native
apps or prove on-device inference. Next's build fetches public Google Fonts.

## Hosted topology and configuration

Smallest intended topology: Firebase Hosting serves Expo's `apps/mobile/dist`;
a public HTTPS Hono API on Cloud Run owns Postgres access; protected Scheduler
requests execute awaited background ticks. Next marketing/admin is optional
for the core judge journey. Use the root API Dockerfile or `deploy/api.Dockerfile`.
No Cloud Run service, database, Scheduler job or secret has been provisioned by
this audit. The Railway continuous-worker alternative remains documented in
[RAILWAY-DEPLOYMENT.md](RAILWAY-DEPLOYMENT.md).

| Server setting | Required behavior |
| --- | --- |
| `NODE_ENV=production`, `ALLOW_DEV_AUTH=false` | Never accept development impersonation. |
| `DATABASE_URL` | Separate staging/production target, TLS/network access appropriate to provider; inject as secret. |
| `CORS_ORIGINS` | Exact deployed client origin(s), comma-separated, no trailing slash. Empty production list denies cross-origin browser access. |
| `FIREBASE_PROJECT_ID`, `FIREBASE_AUTH_CREDENTIAL_MODE` | Cloud Run: select `adc`, attach the reviewed runtime identity, and omit legacy email/private-key/file overrides. Certificate mode remains supported with complete matching credentials. See [identity preparation](CLOUD-RUN-IDENTITY-PREPARATION.md) and [auth guide](FIREBASE-API-AUTH.md). |
| Auth ticket/session/mail variables | Follow [authentication](AUTHENTICATION.md); verify registration/recovery on the hosted origin. Do not log secrets or real email bodies. |
| `PLAN_SUGGESTIONS_ENABLED=true`, `PLANNING_LIMITS_ENABLED=true` | Enable only the paths reviewed for the demo. Group `host_enabled` must also permit suggestions. |
| `TAVILY_API_KEY`, `TAVILY_MONTHLY_CREDIT_LIMIT` | Server-only key and conservative explicit cap; `0` stops live retrieval. Accounting is per key and database, not provider-wide billing. |
| `SEARCH_FIXTURES_ENABLED=false` | Fixtures are intentionally disabled in production even if this flag is accidentally true. An offline fixture demo is a separate development build, not a hosted production fallback. |
| `JOBS_TOKEN` | Strong server-only Scheduler secret; separate staging and production values. Never place in URL, client bundle, CLI transcript or docs. |
| Optional integrations | Leave Nebius, calendar, payments, OCR and push unavailable unless separately configured and accepted. They are not prerequisites for the narrow suggestion demo. |

No global Gemini cost cap is enforced by the API: browser AI usage needs
project/provider controls. App Check success is not proof of budget enforcement.
Current per-set retries and Tavily reservations are only part of cost control.

Public Expo values are compiled into the bundle; rebuild after changing them.
For direct Firebase Hosting exports, set these in the build environment. For
the mobile Docker target, the corresponding build args are now declared.

| Public build input | Purpose |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | Deployed API HTTPS origin. |
| `EXPO_PUBLIC_AUTH_WEB_URL`, `EXPO_PUBLIC_INVITE_BASE_URL` | Correct hosted email/invite continuation origin. |
| `EXPO_PUBLIC_AI_FIREBASE_API_KEY`, `EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID`, `EXPO_PUBLIC_AI_FIREBASE_APP_ID` | Optional separate AI app; supply all three from the actual registered web app, or none. Not Auth overrides. |
| `EXPO_PUBLIC_AI_RECAPTCHA_SITE_KEY` | App Check site key for a separate AI app. |
| `EXPO_PUBLIC_RECAPTCHA_SITE_KEY` | App Check site key when AI uses the default app. |
| `EXPO_PUBLIC_APPCHECK_PROVIDER`, `EXPO_PUBLIC_APPCHECK_LIMITED_USE` | Match the actual App Check provider/replay-protection configuration; defaults must be verified on hosted origin. |
| `EXPO_PUBLIC_AI_BACKEND` | Default `GoogleAIBackend`; exact value `agent` selects `AgentPlatformBackend`. Verify backend/model access and billing in the selected project. |
| `EXPO_PUBLIC_PLANNING_LIMITS_ENABLED` | Match the API's planning-limits feature flag. |

Docker forces dev auth/App Check debugging off. Never supply an App Check debug
token or Admin secret as a build arg. `.dockerignore` now excludes nested env,
IDE settings, local tooling, credentials, docs and artifacts before `COPY . .`.
The original audit had no Docker daemon. The 28 November backend follow-up
subsequently built and exercised the API image with isolated Postgres, fixed
non-root Corepack startup, and verified health/auth/CORS/Scheduler behavior.
This is local container evidence; hosted deployment remains unverified.

## Staging, migrations and acceptance

These are future owner-authorized actions, not commands executed by this audit.

1. Record the actual candidate revision and review the dated handoffs above.
   Recheck fit-check evidence/error behavior, privacy display, private clash
   warnings and final browser acceptance against that revision. Old PR state
   and an owner's prior task list do not establish current readiness. Preserve
   fixture labels and manual fallbacks.
2. Confirm target Firebase app/Auth configuration, authorized domains and
   App Check settings. Build from a clean context and record exact Git/image
   digests and public build inputs without secrets.
3. Back up the intended database and test restore access. Run
   `pnpm --filter @wibez/db db:migrate` once as the release/predeploy task,
   followed by `pnpm db:verify`. The migration runner uses an advisory lock,
   hash validation and compatibility handling; do not rewrite released SQL.
4. Start staging API against staging Postgres. `/health` is liveness; `/ready`
   returns 200 only when `SELECT 1` completes, with a three-second HTTP deadline.
   One outstanding probe is shared per process; its query may outlive the
   response timeout. Readiness does not validate migrations or providers.
5. Configure the protected [Scheduler tick](SCHEDULED-JOBS.md). It now awaits
   expiry/rescoring before worker work. Set compatible request/deadline limits,
   inspect queued/dead jobs and retries, and monitor subsystem failure logs.
   A `processed` count measures attempts, not successful business outcomes.
   Use dummy jobs for setup; a real tick can invoke configured providers.
6. Export Expo web using the verified public variables. Hosting's SPA rewrite
   handles `/groups/...`, `/suggestions/...` and invite links. After explicit
   deployment authorization, use Hosting-only deployment to the explicit
   `wibezhackathon` project; do not use a blanket Firebase deploy that can also
   change Auth or Remote Config. First test a staging/preview origin with its
   own exact CORS and authorized-domain settings. From the root, after building
   with the intended public inputs, the scoped command is:

   ```sh
   corepack pnpm@9.14.4 --filter @wibez/mobile build:web
   firebase deploy --only hosting --project wibezhackathon
   ```

   Use the explicitly chosen staging project when preparing staging; the
   command above names the agreed release project. Remote Config publication
   is a separate reviewed operation against the default app's project. Hosting
   deployment does not enable Auth providers or App Check enforcement.
7. Run the full synthetic two-member journey: verify email, sign in/reload,
   create/join group, chat, compose, request options, await search, claim/run
   browser model, review sources, share, react, refine, reject stale work,
   choose once, verify vote and own-member clash state. Exercise wrong-group
   access, revoked credentials, provider failure/retry, and unknown times.
8. Shan verifies Chrome/Nano setup, explicit device-only private tasks, cloud
   mode labels, unsupported-browser manual fallback, narrow viewport, keyboard
   focus and screen-reader announcements. Only synthetic content in recordings.
9. Record the [Firebase evidence fields](FIREBASE-SETUP.md#6-verify-local-and-cloud-inference-independently)
   for successful local and cloud tasks, including reported versus derived
   source. A ledger badge, deterministic fit check or fixture is not model
   execution proof. Replace judge URL placeholders after acceptance; distribute judge access
   securely. State which paths were live, mocked, unavailable or open-PR only.
   The 26 November App Check cloud-Gemini pass is one narrow live observation.

## Rollback

Record the previous Cloud Run revision/image and Hosting release before changing
traffic. Stop/disable failing entry points or feature flags, pause scheduled
work if it is causing damage, and restore the previous application revision
and Hosting release through the owner's normal release process. Keep secret
versions and project bindings consistent with that revision. Do not reset the
database or run old migrations backwards. This documentation update adds no migration; for
incompatible schema changes, use a reviewed forward fix or tested backup
restore with an explicit data-loss/recovery decision. Recheck `/ready`, schema
verification, sign-in and one synthetic group flow after rollback.
