# WIBEZ

**Group chat and activity planning for Singapore.** Friends plan an outing in a group chat, W (the AI assistant) finds real options, a planning engine ranks them fairly using everyone's private limits, and the group votes, books and splits the bill in one place.

> Cloud knows the world. Your phone knows you. Neither knows both.

For the **28 November Firebase hybrid-AI submission**, start with the [27 November release audit](docs/RELEASE-READINESS-2026-11-27.md) and the [release deployment runbook](docs/RELEASE-DEPLOYMENT.md). They separate what is on main, mocked validation and the live checks still to do. Older October and Nebius team plans are historical, including `TEAM-HACKATHON-PLAN-CURRENT.md`.

For the latest backend/container verification and remaining owner tasks, see the
[28 November backend handoff](docs/BACKEND-RELEASE-HANDOFF-2026-11-28.md).
`pnpm release:check` checks production configuration offline and prints no values.

WIBEZ is our entry for **#BuildHybridAI**. Every model call goes through **Firebase AI Logic**: **Gemini Nano** runs on your device through Chrome's built-in model, and **Gemini** runs in the cloud. Where a task runs depends on whose data it reads, never on which model is better.

**Status:** invite-based beta, built in a pnpm monorepo. Groups, chat, plan options from W, ranking, the booking review, and wallet tools work locally. The AI planning host, multiple-plan chat cards and generated receipts are still unfinished. See [Status and known limits](#status-and-known-limits).

## Contents

- [What WIBEZ does](#what-wibez-does)
- [Hybrid AI with Firebase AI Logic](#hybrid-ai-with-firebase-ai-logic)
- [Fair ranking and the attribution gate](#fair-ranking-and-the-attribution-gate)
- [Judge demo](#judge-demo)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Commands](#commands)
- [Repository layout](#repository-layout)
- [Engineering rules](#engineering-rules)
- [Testing](#testing)
- [Deployment](#deployment)
- [Documentation](#documentation)
- [Status and known limits](#status-and-known-limits)
- [License](#license)

## What WIBEZ does

The app has five tabs.

| Tab | What it is for |
|---|---|
| **Chats** | Group chat, members and invite links. **Plan something** starts a plan; W's options arrive as a card in the chat, where members vote, check whether an option suits them, and turn one into a plan. |
| **Explore** | Recap posts and joinable open events, with a calendar, categories and filters. |
| **W Assistant** | A personal assistant that sees only the group context you select. Everything it proposes is an editable draft that you review before it is posted or saved. |
| **Wallet** | Expenses and splits in integer cents, receipt OCR with editable items, GST and service charge, budgets, charts, imports and settle-up through PayNow. WIBEZ never holds members' money. |
| **You** | Profile, the Wibez meter, settings, and **What left your device**, the privacy ledger for every AI action. |

The request queue behind bookings is invisible to members; staff work it in the admin console at `/admin`.

## Hybrid AI with Firebase AI Logic

WIBEZ runs as a web app in desktop Chrome. The cloud path uses the Gemini API through Firebase AI Logic, protected by **App Check** (reCAPTCHA Enterprise). The on-device path uses Chrome's built-in **Gemini Nano** through the same SDK's hybrid inference.

### Which task runs where

| Feature | Runs on | Mode | Why there |
|---|---|---|---|
| **Draft from chat** | Your device | `only_on_device` | Reads the last 14 days of your group's raw chat and names. They never leave the device. |
| **Would this work for me?** | Your device | `only_on_device` | Checks an option against your own limits, allergies and notes. Only you see the answer. |
| **Fill limits from my words** | Your device | `only_on_device` | Turns a sentence like "under $25, halal only, 30 min max" into your private limits form. The sentence is never saved or sent; you check the form and press Save. |
| **Share note** | Device first | `prefer_on_device` | One short public line inviting the group to vote. Free and fast on the device; numbers are always stripped. |
| **Write options** | Cloud first | `prefer_in_cloud` | Public plan fields plus web search results make a long prompt where quality matters. `only_in_cloud` when the prompt is too long for the device; every answer still passes the server's truth gate. |
| **Refine options** | Cloud | `only_in_cloud` | Always longer than the on-device budget, so a device fallback would only fail more slowly. |
| **Booking review** | Cloud | `only_in_cloud` | Reads the venue's own public pages for terms and money, using the stronger review model. |

```mermaid
flowchart LR
  subgraph Device["Your device (Gemini Nano)"]
    chat[Raw group chat] --> draft[Draft from chat]
    limits[Your limits and notes] --> fit[Would this work for me?]
  end
  subgraph Cloud["Cloud (Gemini via Firebase AI Logic + App Check)"]
    fields[Public plan fields + search results] --> options[Write and refine options]
    pages[Venue's own pages] --> review[Booking review]
  end
  draft -->|"plan fields you confirm"| fields
  options --> gate1[Server truth gate: facts must quote a source]
  review --> gate2[Server truth gate: every term quoted, money in cents]
  gate1 --> engine[Planning engine + attribution gate]
  engine --> card[Options card in chat]
  gate2 --> book[Before we book card]
```

### How the split is enforced

1. **Router** (`apps/mobile/src/ai/router.ts`) picks the mode for each task. Private and raw-chat tasks have no cloud branch at all. A test checks every combination of task, connection, device-model state and prompt size.
2. **Pre-call check** (`guardCall`) runs right before every model call. It forces any device-only task back to `only_on_device`, or stops the call when no on-device model is ready.
3. **Cloud field check** (`run-task.ts`). Any call that may reach the cloud must declare only the fields allowed for its task in `TASK_CLOUD_FIELDS` (`packages/core/src/hybrid.ts`), or it is refused and nothing is sent. Device-only tasks may send none.
4. **After-call tripwire** (`apps/mobile/src/ai/run-task.ts`) throws away a device-only answer whose `inferenceSource` reports `in_cloud`. It should never fire; it catches an SDK that ignores the mode.
5. **The model points, code decides.** Draft from chat returns phrases that code checks against the chat (`resolveBrief`). Cloud answers pass server-side truth gates (`packages/ai`) that keep only facts quoted from a fetched source. Every money figure is computed by code in integer cents; the model never writes a number that reaches the user unchecked.
6. **Privacy ledger.** *You > What left your device* lists every AI action: where it ran, and the names of the fields sent with a character count, never their content. It is stored only in the browser.
7. **Remote Config kill switch.** `ai_enabled`, `ai_cloud_enabled`, `ai_cloud_model`, `ai_review_model`, `ai_device_char_budget` and `ai_draft_examples` change behaviour without a deploy (template in `remoteconfig.template.json`).

### When the model is not ready

Every AI feature has a manual path and says why it is using it, never a bare error.

| State | What the person sees |
|---|---|
| Nano downloadable | **Set up private AI**, with a progress bar |
| Nano downloading | "Private AI is still downloading; fill it in yourself" |
| Browser has no Nano | Private tasks offer the manual form; cloud tasks still work |
| Offline | Private tasks still run; cloud tasks say "Needs a connection" |
| Cloud switched off | "Cloud AI is switched off for now" |
| Unusable answer | One retry, then the manual form with the reason |

### Try it

1. In Chrome, enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` and relaunch. `chrome://on-device-internals` shows whether Gemini Nano is ready.
2. Sign in, open a group, tap **Plan something**, then **Draft from chat**.
3. Open **You > What left your device** to see where it ran.

Accuracy numbers on 20 made-up Singlish chat fixtures with known answers come from the dev-only page `/dev/hybrid-eval` (enabled with `__DEV__` and `EXPO_PUBLIC_HYBRID_EVAL`). It runs Nano alone, Nano with 3 Singlish examples in front (the app's default, from a separate bank of 20 invented chats in `apps/mobile/src/ai/singlish-examples.ts`), and cloud Gemini. The full design, with what is built and what is only an idea, is in [docs/hackathon/HYBRID-INFERENCE.md](docs/hackathon/HYBRID-INFERENCE.md).

## Fair ranking and the attribution gate

The order of the options is maths, not AI. A tested planning engine (`packages/core/src/planning`, described in [docs/PLANNING-ENGINE.md](docs/PLANNING-ENGINE.md)) scores every member against every option, then the group.

- **Budget.** Each member's comfort level and hard limit are compared with the option's all-in price. An unknown price is never treated as free, and `++` adds the 10% service charge and 9% GST in integer cents.
- **Halal.** Checked for meals only, so a climbing gym or karaoke room is never ruled out for a member who needs halal food.
- **Hours.** An option whose opening hours were not verified scores lower than one that was.
- **Last train home.** An option ending after about 23:30 counts against members who rely on public transport.
- **Travel.** Transit minutes from each member's chosen MRT station, never their address, through the Google Maps Routes API. With no key or no route, travel is marked "not checked" and never guessed.
- **Travel fairness.** An option is marked down when the longest trip is more than twice the typical one, so one person at 70 minutes cannot hide behind four at 15.
- **Votes.** Up and down reactions on the options card count as yes and no; silence is never counted as a vote.
- **Ties.** Exact ties go to the order W listed the options in, so the same facts always give the same answer.

Members' limits come from the six first-run questions (stored as an account-wide planning profile) or from per-group private limits. Food notes beyond halal, allergies and free text stay on the device.

**The attribution gate** (`packages/core/src/planning/attribution`) decides how much of the result the group may see. It replays the engine across plausible versions of everyone's private facts and releases only a view that cannot shift the odds on anyone's limit by more than 2×. When naming the best option would hint at one person's budget, the card keeps W's original order and shows no badge. No count of who can attend is ever shown.

## Judge demo

```sh
pnpm db:seed:demo                  # local database
pnpm db:seed:demo --allow-remote   # any other database, such as the hosted one
```

This creates five accounts and two groups planning in Kallang, with a week of realistic chat, private planning profiles and four real venues: Climb Central, Teo Heng KTV, Seoul Garden and Asia Grand. Each venue's price and terms are quoted from its own page with the date they were checked. Running the seed again replaces only the demo accounts, and plan dates move with the day you run it.

| Group | Members | What it shows |
|---|---|---|
| **Kallang Saturday crew** | Priya, Aisha, Wei Ming, Arun, Jia Hui | Karaoke is the only option all five can do, but saying so would hint at one member's budget, so the gate shows no best fit. |
| **Kallang climbing crew** | Priya, Aisha, Arun, Jia Hui | The same venues without that member. Nothing private decides the result, so the card names Climb Central as **Best fit for the group**. |

Sign in as `priya@demo.wibez.test`, the judge account, which starts with the first-run questions. The others are `aisha`, `weiming`, `arun` and `jiahui` on the same domain. All five share `DEMO_PASSWORD` from `.env`; without one, a password is generated and printed once. `DEMO_EMAIL_DOMAIN` changes the domain.

See the [judge testing notes](docs/hackathon/JUDGE-TESTING.md) and the [demo video script](docs/hackathon/VIDEO-SCRIPT.md).

## Quick start

You need Node.js 20+ with Corepack and a running PostgreSQL. The launcher uses `corepack pnpm@9.14.4`, so you do not need to install pnpm.

```sh
createdb wibez_dev   # once, if the database does not exist
./dev setup          # dependencies, an ignored .env, migrations, local test admin
./dev                # start everything and open http://localhost:8081
```

| Service | URL |
|---|---|
| App (Expo web) | http://localhost:8081 |
| Admin console (Next.js) | http://localhost:3000/admin |
| API health | http://localhost:3001/health |
| Background worker health | http://localhost:3002/health |

Local test login: **admin@wibez.test** / **WibezLocal!2026**. The sign-in screen also offers **Continue as local test admin**. This account only works with development auth and is rejected everywhere else.

Keep the terminal running. `./dev doctor` diagnoses the database, credentials and ports; `./dev stop` stops this checkout's servers. After changing `.env`, run `./dev stop` then `./dev`. Setup never resets your data.

More help: [local development](docs/LOCAL-DEVELOPMENT.md).

## Configuration

`./dev setup` copies `.env.example` to an ignored root `.env`. Never commit `.env`. Only the database is required for local work; each integration switches on when its keys are present.

| Area | Variables |
|---|---|
| Database | `DATABASE_URL` (required), `TEST_DATABASE_URL` |
| Auth | `AUTH_SECRET`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `MAIL_PROVIDER`, `RESEND_API_KEY` or `SMTP_USER`/`SMTP_PASS`, `MAIL_FROM` |
| Development only | `ALLOW_DEV_AUTH`, `EXPO_PUBLIC_ALLOW_DEV_AUTH`, `EXPO_PUBLIC_DEV_USER_ID`, `LOCAL_ADMIN_EMAIL`, `LOCAL_ADMIN_PASSWORD`, `SEARCH_FIXTURES_ENABLED` |
| Firebase web app | `EXPO_PUBLIC_FIREBASE_*`, `NEXT_PUBLIC_FIREBASE_*` |
| Hybrid AI | `EXPO_PUBLIC_AI_BACKEND`, `EXPO_PUBLIC_AI_FIREBASE_*`, `EXPO_PUBLIC_RECAPTCHA_SITE_KEY`, `EXPO_PUBLIC_AI_RECAPTCHA_SITE_KEY`, `EXPO_PUBLIC_APPCHECK_*`, `EXPO_PUBLIC_HYBRID_DEV` and `EXPO_PUBLIC_HYBRID_EVAL` (dev-only pages) |
| Plan options and search | `PLAN_SUGGESTIONS_ENABLED`, `PLAN_SUGGESTIONS_PROVIDER`, `FIREBASE_SUGGESTION_MODEL`, `PLAN_SUGGESTIONS_GROUP_DAILY_CAP`, `TAVILY_API_KEY`, `TAVILY_MONTHLY_CREDIT_LIMIT` |
| Travel | `GOOGLE_MAPS_API_KEY` (Routes API, server), `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` (address search in onboarding) |
| Planning limits | `PLANNING_LIMITS_ENABLED`, `EXPO_PUBLIC_PLANNING_LIMITS_ENABLED` |
| Assistant | `ASSISTANT_ENABLED`, `NEBIUS_API_KEY`, `NEBIUS_BASE_URL`, `NEBIUS_MODEL` |
| Calendar | `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REDIRECT_URI`, `INTEGRATION_ENCRYPTION_KEY` |
| Payments | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYMENT_RETURN_URL`, `PAYNOW_UEN`, `PAYNOW_MOBILE`, `PAYNOW_NAME` |
| Receipts | `GOOGLE_DOCUMENT_AI_PROCESSOR`, `GOOGLE_DOCUMENT_AI_CREDENTIALS_JSON` |
| Push | `EXPO_PUSH_ENABLED`, `EXPO_ACCESS_TOKEN`, `EXPO_PUBLIC_EAS_PROJECT_ID` |
| Demo seed | `DEMO_PASSWORD`, `DEMO_EMAIL_DOMAIN` |

Each variable is explained next to its entry in [`.env.example`](.env.example). For offline work without Tavily, see [offline search](docs/OFFLINE-SEARCH.md).

## Commands

| Command | What it does |
|---|---|
| `./dev setup` | First run or after pulling: dependencies, `.env`, migrations, local admin |
| `./dev` | Start API, worker, admin console and Expo web |
| `./dev doctor` / `./dev stop` | Diagnose, or stop this checkout's servers |
| `pnpm test` | All test suites against an isolated `_test` database |
| `pnpm typecheck` / `pnpm lint` | TypeScript and lint across the workspace |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:generate` | Draft a migration for an ordinary table or column change |
| `pnpm db:seed --users=50` | Bulk development data across every queue status |
| `pnpm db:seed:demo` | The judge demo described above |
| `pnpm db:verify` | Read-only check of the migration journal, guard triggers, constraints and invariants |
| `pnpm db:reset` | Drop, migrate and seed; refuses a non-local database |

Migrations from `0001` onward are hand-written, because triggers, plpgsql functions, RLS policies and CHECK constraints cannot be expressed in the Drizzle schema. See the [database runbook](docs/runbooks/database.md).

## Repository layout

```
apps/
  mobile/     Expo + expo-router (React Native, React 19). The web build is the hackathon app.
    src/ai/   Hybrid AI: router, pre-call check, run-task, ledger, each task's prompt and checks
  web/        Next.js 15 App Router: landing, /join/[token], feed, /admin console
  api/        Hono on Node: the only service that talks to Postgres; also the background worker
packages/
  core/       Zod schemas, domain types, API client, priority.ts, the planning engine and attribution gate
  db/         Drizzle schema, hand-written migrations, seeds (including the judge demo)
  ai/         Truth gates for cloud answers: plan options and the booking review
  ui/         Design tokens and shared primitives
deploy/       Dockerfiles for the API, worker, web console and mobile web preview
docs/         Product, architecture, runbooks and the hackathon plan
```

## Engineering rules

These are enforced in code and tests; [CLAUDE.md](CLAUDE.md) has the full list.

- **Schemas live once,** in `packages/core`. The API validates with them and both clients import the types.
- **Money is always integer cents.** Expense shares must sum to the total exactly; corrections supersede, never edit.
- **Timestamps** are stored in UTC and shown in Singapore time.
- **Only `apps/api` touches Postgres.** Postgres owns the request queue: every status change goes through the `transition_request()` function, and a trigger rejects any other write.
- **No booking claim before it is true.** Nothing says "booked" until `bookings.status = 'confirmed'`, and WIBEZ never books on its own.
- **Admin routes** check `users.role = 'admin'` on the server for every request.
- **Development tooling** is gated on `__DEV__` and an environment flag, with a test proving it cannot ship.
- **WIBEZ never holds member-to-member money.** Settlement claims stay pending until the payee confirms.

## Testing

```sh
pnpm test               # every package
node scripts/test.mjs --api src/__tests__/booking-review.test.ts   # one API suite
node scripts/test.mjs --db                                          # database suites
```

Tests run against a separate local database ending in `_test`, never your development data. Anything that moves money, changes the queue, checks authorisation or touches the ranking engine requires tests. The suite covers the hybrid router across every input combination, the truth gates, the planning engine and attribution gate invariants, and the judge demo story itself.

## Deployment

- **API, worker, admin console and mobile web preview:** Docker images in `deploy/`, built from the repository root. See the [Railway deployment guide](docs/RAILWAY-DEPLOYMENT.md).
- **Hackathon web app:** Firebase Hosting serves `apps/mobile/dist` (see `firebase.json`). Build with `pnpm --filter @wibez/mobile build:web`, then `firebase deploy`.
- **Remote Config:** `remoteconfig.template.json` holds the AI switches.
- **Before a public demo:** turn on Firebase AI Logic and App Check enforcement, and restrict every browser API key to its own APIs and domains.

Production must run with `ALLOW_DEV_AUTH=false` and without a local admin password.

## Documentation

| Topic | Document |
|---|---|
| Product scope and what not to build | [PRODUCT.md](docs/PRODUCT.md) |
| Data model and services | [ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Planning engine and attribution gate | [PLANNING-ENGINE.md](docs/PLANNING-ENGINE.md) |
| Plan options from W | [PLAN-SUGGESTIONS.md](docs/PLAN-SUGGESTIONS.md) |
| Sign-in and sessions | [AUTHENTICATION.md](docs/AUTHENTICATION.md) |
| Explore, assistant and wallet | [EXPLORE-ASSISTANT-WALLET.md](docs/EXPLORE-ASSISTANT-WALLET.md), [WALLET-TOOLS.md](docs/WALLET-TOOLS.md), [ASSISTANT-AND-CALENDAR.md](docs/ASSISTANT-AND-CALENDAR.md) |
| Notifications and background jobs | [NOTIFICATIONS-AND-JOBS.md](docs/NOTIFICATIONS-AND-JOBS.md) |
| Search usage and offline fixtures | [TAVILY-USAGE.md](docs/TAVILY-USAGE.md), [OFFLINE-SEARCH.md](docs/OFFLINE-SEARCH.md) |
| Design direction | [DESIGN.md](DESIGN.md) |
| Hackathon plan, judge notes, video script | [docs/hackathon](docs/hackathon), [TEAM-HACKATHON-PLAN-CURRENT.md](docs/TEAM-HACKATHON-PLAN-CURRENT.md) |
| Decisions | [DECISIONS.md](docs/DECISIONS.md) |

## Status and known limits

- **Unfinished:** the AI planning host (`/plan`), multiple-plan chat cards and generated receipts. Do not describe them as working.
- **Not built on purpose:** stranger matchmaking (planned for v0.2, after the full safety layer), automatic booking, and anything outside Singapore. See [PRODUCT.md](docs/PRODUCT.md) §9.
- **The ranking weights** are designer-set and not yet calibrated on real groups.
- **External services** (Gemini, Google Maps Routes, Tavily, Nebius, Google Calendar, native push) need their own keys and a live check before any demo claim. With a key missing, each feature falls back and says so.
- **Sign-in:** the API accepts Firebase ID tokens as Bearer credentials ([FIREBASE-API-AUTH.md](docs/FIREBASE-API-AUTH.md)), but the sign-in screens still use WIBEZ password sessions. Shared Auth web identifiers, the API token check and the deploy target all use the `wibezhackathon` project; the backend's Firebase service account must come from it too.
- **The local test admin** cannot connect a Google account, because its email is not verified.
- **Venue facts** in the judge demo were checked on 24 Nov 2026. Prices change; the booking review re-reads the live page before anyone books.

## License

Apache License 2.0. See [LICENSE](LICENSE).
