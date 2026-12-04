# WIBEZ

**Group chat and activity planning for Singapore, with Firebase hybrid inference.** Friends chat, review sourced venue options, vote and organise an outing. Private planning model tasks use Gemini Nano on a supported desktop Chrome device; public venue research can use cloud Gemini through Firebase AI Logic.

**Status:** invite-based beta. The repository implements groups/chat, browser hybrid planning tasks, source validation, deterministic ranking, booking-request and wallet tools. Provider configuration and live acceptance are separate requirements. The original group AI planning host (`/plan`), multiple-plan chat cards and generated receipts remain unfinished; suggestion cards and receipt OCR are separate implemented features.

Start with [Firebase setup](docs/FIREBASE-SETUP.md), the [hybrid inference specification](docs/hackathon/HYBRID-INFERENCE.md), or the [documentation index](docs/README.md). This README describes source behaviour; it does not certify a live deployment or successful provider calls.

## Firebase hybrid inference

The Expo **web build** is the hybrid planning app. Firebase AI Logic connects it to Chrome's on-device Gemini Nano and cloud Gemini. App Check configuration protects cloud access when enforced in the Firebase project; Remote Config supplies browser task settings. Native iOS/Android builds currently disable this hybrid adapter and use manual paths.

Firebase Hosting is configured to serve the exported Expo app. The Hono API and worker run separately and own application Postgres access. Firebase is not the application's chat database: authenticated chat uses Postgres and polling.

```mermaid
flowchart LR
  DB[(Postgres)] <-->|"chat, saved limits, plans"| API[Hono API + worker]
  API -->|"chat and own limits"| UI[Expo web app]
  UI -->|"private model tasks"| N[Gemini Nano on device]
  N -->|"editable draft"| UI
  UI -->|"reviewed public plan fields"| API
  API -->|"public search"| T[Tavily]
  T -->|"evidence"| API
  API -->|"claimed prompt and evidence"| UI
  UI -->|"Firebase AI Logic + App Check"| G[Cloud Gemini]
  G -->|"untrusted output"| UI
  UI -->|"output for server validation"| API
  API -->|"validated options"| DB
```

### Which task runs where

- **Draft from chat:** `only_on_device`. Uses a bounded recent transcript fetched from WIBEZ. The member reviews extracted plan fields before submitting them.
- **Personal-note fit check:** `only_on_device`. Budget and dietary checks run in code using saved limits; an optional personal note is checked with Nano. A code-only verdict does not establish model inference.
- **Fill limits from my words:** `only_on_device`. A local note prefills structured limits; the member reviews and explicitly saves the form to WIBEZ.
- **Public share note:** `prefer_on_device`, with cloud permitted for option titles.
- **Compose options:** `prefer_in_cloud`, or `only_in_cloud` above the configured character budget.
- **Refine options and booking review:** `only_in_cloud` by policy.

Data classification constrains the allowed routes. Connection state, model readiness, prompt size and feature switches then select an available route. Private tasks have no cloud fallback; unavailable private inference leaves the manual form available. Public tasks can use device/cloud alternatives where their policy allows. See the [routing and retry specification](docs/hackathon/HYBRID-INFERENCE.md).

### Privacy and validation boundaries

**Device-only refers to model execution, not all app storage or traffic.** Chat and structured planning limits already use the WIBEZ backend. The selected hybrid private tasks do not send their inputs to cloud models. Public plan fields and retrieval queries reach the API/Tavily, and public prompts may reach cloud Gemini. Review public free text: the field allow-list checks declared field names, not every word for personal information.

The [router](apps/mobile/src/ai/router.ts) and [task runner](apps/mobile/src/ai/run-task.ts) enforce task policy, guard model calls and validate output structure. Draft/limits extraction checks source phrases; fit checks combine deterministic restrictions with an evidence-checked optional model verdict. The API validates cloud venue output against its stored source evidence before publishing it. Source grounding is bounded validation, not a guarantee that a venue's information is complete or still current.

**You → What left your device** shows local hybrid-task metadata, including retries and unknown failed attempts. It stores declared field names and character counts, not prompt contents. The SDK adapter can derive a source label from the requested mode if the response omits one, so a ledger label alone is not proof of execution location. It is not a complete network, token or billing audit.

Remote Config controls this browser hybrid layer, not every external integration. It is fetched during initialization with caching/timeouts; switches do not cancel an already-started request. Model defaults are configuration values, not evidence of live model access. See [Firebase setup](docs/FIREBASE-SETUP.md) for project selection, model precedence and operational checks.

The separate **W Assistant** calls Nebius from the server and has its own context/consent path. Receipt OCR, calendar and push are also separate integrations; they are outside the Firebase hybrid task router and ledger.

## Quick start

Use Node.js 20+ with Corepack and a running local PostgreSQL. The launcher uses pinned pnpm `9.14.4`.

```sh
createdb wibez_dev   # once, if needed
./dev setup          # dependencies, ignored root .env, migrations, local test admin
./dev                # API, worker, Next web/admin and Expo web
```

Open the app at **http://localhost:8081**, the Next admin console at **http://localhost:3000/admin**, and API liveness at **http://localhost:3001/health**. Worker liveness is on port **3002**. `/ready` is the API's bounded database connectivity check; neither health route validates providers or migrations.

Local test login: `admin@wibez.test` / `WibezLocal!2026`, unless customized in the ignored `.env`. The local account and development account switcher require development auth and are rejected in production. Setup preserves existing groups/messages.

Use `./dev doctor` to diagnose setup, and `./dev stop` to stop this checkout's services. Restart after `.env` changes. See [local development](docs/LOCAL-DEVELOPMENT.md).

Local manual planning needs no model key. To exercise real hybrid inference, continue with [Firebase setup](docs/FIREBASE-SETUP.md): configure AI Logic/App Check, retrieval and group feature controls, then verify local and cloud paths independently. An owner/admin enables W from step 3 of **Plan something** using **Enable W for this group**. Keys alone do not enable every feature. Fixtures are a separate development mode, not proof of live retrieval or inference.

## Verify the planning flow

1. Sign in, create/join a group and exchange synthetic chat.
2. In a compatible desktop Chrome profile, use **Plan something → Draft from chat**. Complete device setup when offered; otherwise use the manual composer. Review all public fields.
3. Request venue options. The API retrieves evidence, the creator's browser claims and runs inference, and the server validates output before it can be shared.
4. Inspect sources, share options and react. Use **Would this work for me?** to compare saved limits and optionally a local personal note.
5. Review venue terms where available, then create a plan or booking request. A request is not a confirmed booking.
6. Inspect ledger attempts alongside actual runtime evidence. Test unsupported-device, provider-failure and manual paths as well as success.

The [judge guide](docs/hackathon/JUDGE-TESTING.md) gives the short walkthrough. The [recording checklist](docs/hackathon/video/RECORDING-CHECKLIST.md) explains evidence needed before claiming successful inference. A configured mode, fixture or deterministic fit verdict is insufficient.

For an isolated local demonstration, `pnpm db:seed:demo` creates fictional accounts, conversations and dated source-backed venue examples. It replaces those demo accounts and groups they own; review the target database first. Sign in as `priya@demo.wibez.test` using `DEMO_PASSWORD` from `.env`, or the generated password printed by the seed. Add `--organiser=you@example.com` to put your own test account in Priya's place: it owns both demo groups with four fictional friends, and an existing account keeps its password. Do not publish passwords. Seeded options are not fresh retrieval, and a particular ranking/badge is not a guaranteed walkthrough result.

`/dev/hybrid-check` provides independent cloud/Tavily checks in a development build with `EXPO_PUBLIC_HYBRID_DEV=true`. `/dev/hybrid-eval`, gated by `EXPO_PUBLIC_HYBRID_EVAL=true`, compares invented Singlish fixtures on Nano, Nano with examples and cloud Gemini. These actions can call providers; automated tests use mocks/fixtures. No accuracy or latency improvement is claimed without recorded measurements.

## Configuration and deployment

The [Firebase setup guide](docs/FIREBASE-SETUP.md) is the configuration entry point. It distinguishes:

- The shared default Firebase web configuration in `packages/core/src/firebase-config.ts` from the optional three-value AI-only app configuration. Generic client Firebase environment placeholders do not override the shared constant today.
- Firebase email-link registration/recovery plus current WIBEZ password/Postgres sessions, versus additive API Firebase Bearer support. Client login/refresh migration and unified revocation remain incomplete.
- Public Expo build inputs from server-only secrets, and default-app Remote Config from AI-app App Check.
- Server retrieval caps from cloud model quotas/billing controls. The API does not enforce a global Gemini spending cap.

Never commit `.env` or service credentials. [`.env.example`](.env.example) lists additional optional integrations. See [authentication](docs/AUTHENTICATION.md), [Tavily usage](docs/TAVILY-USAGE.md) and [offline fixtures](docs/OFFLINE-SEARCH.md) for their specific behaviour.

Firebase Hosting serves `apps/mobile/dist`; API/worker deployment is separate. Inject/export the intended public inputs into the build process before exporting; the direct `build:web` script does not load the root `.env` using the development launcher. After checking those inputs:

```sh
corepack pnpm@9.14.4 --filter @wibez/mobile build:web
firebase deploy --only hosting --project wibezhackathon
```

This deploys Hosting only. Auth/project setup and Remote Config publication are separate deliberate operations. Follow [release deployment](docs/RELEASE-DEPLOYMENT.md) for Cloud Run/Scheduler, CORS, secret configuration, acceptance and rollback, or the [Railway guide](docs/RAILWAY-DEPLOYMENT.md) for a continuous-worker alternative. Production must disable development auth and fixture/debug tooling. Build success does not establish hosted readiness.

## Repository and product map

```text
apps/mobile   Expo SDK 53 + React 19; web hybrid app and native manual paths
  src/ai      Firebase adapter, routing, validation, ledger and task helpers
apps/web      Next.js 15 marketing, invite landing, feed and admin console
apps/api      Hono routes/services, Postgres access and background worker
packages/core Shared Zod contracts, typed client, calculations and planning engine
packages/db   Drizzle schema, SQL migrations, seeds and invariant tests
packages/ai   Suggestion/booking prompts, evidence gates and offline tests
packages/ui   Shared design tokens and primitives
deploy        Container definitions for separate application services
```

The app tabs are **Chats**, **Explore**, **W Assistant**, **Wallet** and **You**. Admins process booking requests at `/admin`. The planning engine ranks with deterministic code; the attribution gate restricts group-visible results derived from private structured limits. Its privacy bound depends on the implemented candidate model and assumptions, not a universal anonymity guarantee. See [planning engine](docs/PLANNING-ENGINE.md).

Money uses integer cents, expense shares must sum exactly, and corrections supersede expenses. WIBEZ does not hold member-to-member settlement money; claims remain pending until the recipient confirms. Postgres owns queue transitions through `transition_request()`. API routes enforce membership/admin access; existing RLS policies are not an active second authorization layer on the current owner connection. See [architecture](docs/ARCHITECTURE.md) and [database runbook](docs/runbooks/database.md).

## Development checks

```sh
pnpm test            # suites use an isolated local database ending in _test
pnpm typecheck
pnpm lint
pnpm db:verify       # read-only schema/invariant check on configured database
pnpm release:check   # offline production configuration check; not live acceptance
```

`node scripts/test.mjs --api src/__tests__/booking-review.test.ts` selects one API suite; `node scripts/test.mjs --db` selects database suites. Provider boundaries in automated tests are mocked. See [local development](docs/LOCAL-DEVELOPMENT.md) for test database setup.

Use `pnpm db:migrate` to apply migrations and `pnpm db:generate` to draft ordinary table/column changes. SQL triggers, functions and constraints need hand-written migration SQL; do not use `generate --custom` with stale snapshots. `db:reset` intentionally replaces local test data. Tests are required for money, queue transitions, authorization and priority calculations.

## Documentation and known limits

The [documentation index](docs/README.md) separates current guides, implementation specifications, optional integrations and dated audits. Start with [product scope](docs/PRODUCT.md), [architecture](docs/ARCHITECTURE.md), [hybrid inference](docs/hackathon/HYBRID-INFERENCE.md) and [Firebase setup](docs/FIREBASE-SETUP.md).

- The original group AI host, multiple-plan chat cards and generated receipts remain unfinished. Receipt import/OCR and suggestion cards do not complete those workflows.
- Stranger matchmaking, automatic booking and expansion beyond Singapore remain outside the beta scope.
- Native hybrid AI is unsupported by the current adapter. Local inference still depends on compatible browser/device setup and surrounding API data access.
- Source quotes are dated evidence, not booking availability or a price guarantee. Ranking weights are not calibrated on real-group outcomes.
- Hosted URLs, judge credentials and live acceptance need current external verification. Dated release audits and handoffs record only their own checks and limitations.

## License

Apache License 2.0. See [LICENSE](LICENSE).
