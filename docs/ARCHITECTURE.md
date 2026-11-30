# WIBEZ architecture

Source cross-check: 30 November 2026. This describes the implementation in this checkout, not verified cloud configuration or a successful hosted deployment. Start with [Firebase setup](FIREBASE-SETUP.md), the [hybrid inference specification](hackathon/HYBRID-INFERENCE.md) and the [documentation index](README.md). October Nebius plans are historical.

## 1. The system in one picture

The main product is an Expo app with a web build. Its Firebase hybrid planning implementation is web-only; native builds use manual paths for these tasks. Next.js supplies the marketing site, invite landing pages, feed and admin console. Both clients use the Hono API for application data; only API-side processes access application Postgres.

```mermaid
flowchart LR
  Hosting[Firebase Hosting: Expo web export] --> Browser[Expo web in browser]
  Browser -->|private task inputs| Nano[Gemini Nano through Firebase AI Logic]
  Browser -->|public task inputs, App Check| Gemini[Cloud Gemini through Firebase AI Logic]
  Browser -->|session-authenticated requests| API[Hono API]
  Next[Next.js marketing and admin] --> API
  API --> DB[(Postgres)]
  Worker[API worker / protected scheduled tick] --> DB
  Worker -->|public search queries| Tavily[Tavily]
  RC[Remote Config on default Firebase app] --> Browser
  API -->|separate optional assistant| Nebius[Nebius]
```

Firebase Hosting configuration exports `apps/mobile/dist` with an SPA rewrite. Cloud Run plus a protected Scheduler tick is the documented hosted API arrangement; a continuous worker is another supported operating arrangement. Configuration files and deployment guides do not establish that any service is deployed. See [release deployment](RELEASE-DEPLOYMENT.md), [scheduled jobs](SCHEDULED-JOBS.md) and [Railway deployment](RAILWAY-DEPLOYMENT.md).

### Firebase responsibilities and identity

- **AI Logic:** the browser SDK handles selected planning tasks using Gemini Nano or cloud Gemini. [The native adapter](../apps/mobile/src/ai/firebase-ai.ts) disables hybrid inference; [the web adapter](../apps/mobile/src/ai/firebase-ai.web.ts) implements it.
- **App Check:** the web adapter initializes reCAPTCHA Enterprise or v3 for the selected AI app. Actual service enforcement and domain registration must be configured and verified remotely.
- **Remote Config:** the default Firebase app supplies task switches, some model settings and the character budget. A separate AI app does not move Remote Config to that project. Fetch/default behavior is documented in the hybrid specification.
- **Authentication:** current screens use WIBEZ passwords and revocable Postgres sessions. Firebase email links verify registration and recovery. The API additionally accepts verified Firebase Bearer credentials; this is not a complete frontend Bearer lifecycle. See [authentication](AUTHENTICATION.md) and [API Firebase identity](FIREBASE-API-AUTH.md).
- **Application storage:** groups, chat, plans, votes and ledger data live in Postgres, not Firestore. Names such as `dev_messages` and legacy `firestore_path` metadata do not change that boundary.

## 2. Hybrid planning and application surfaces

### Planning generation sequence

```mermaid
sequenceDiagram
  participant Member as Creator's browser
  participant API as Hono API
  participant Worker as API worker
  participant Search as Tavily
  participant Model as Firebase AI Logic
  participant DB as Postgres
  Member->>API: Start/refine suggestion set with approved plan fields
  API->>DB: Check access/flags/limits; store set and job
  Worker->>DB: Claim job and recheck access
  Worker->>Search: Retrieve public venue evidence
  Worker->>DB: Store bounded sources; await browser model
  Member->>API: Claim generation for set/version
  API-->>Member: Claim, model, system prompt and evidence prompt
  Member->>Model: Run public inference through task router
  Model-->>Member: Untrusted model output
  Member->>API: Submit output with claim/version
  API->>DB: Lock, recheck and validate against stored sources
  API-->>Member: Validated options or explicit failure
  Member->>API: Review, share, react and explicitly choose a plan
```

The worker performs retrieval, not the planning model call. The browser uses the claimed-generation endpoints; an alternate model-input/model-output protocol also exists. Claims, expiry, wire schemas and retries are specified in [plan suggestions](PLAN-SUGGESTIONS.md). A claim coordinates callers but cannot prove where an untrusted browser ran its model or prevent every duplicate provider call.

Private drafting and personal-note checks run on-device or offer manual input. Chat and saved structured limits are already held by WIBEZ and fetched through its API. Device-only means those selected model inputs are not sent to cloud AI by the hybrid path; it does not mean the whole app is offline or that all private data is stored only on the device. The public-field allow-list checks declared field names, not arbitrary free text for personal information.

Pure code in [the planning engine](../packages/core/src/planning) ranks options and applies the attribution gate. Source validation in [packages/ai](../packages/ai/src) constrains particular venue facts and booking terms; it does not guarantee all generated prose is true. See [planning engine](PLANNING-ENGINE.md) for ranking and disclosure behavior. The local hybrid ledger records attempts, routing and declared field metadata; it is not a complete network or billing audit.

### Current navigation

[Expo tab definitions](<../apps/mobile/app/(tabs)/_layout.tsx>) label the five tabs **Chats**, **Explore**, **W Assistant**, **Wallet** and **You**. Their internal route names remain `groups`, `feed`, `discover`, `wallet` and `profile`.

- Group screens cover chat, members/invites, plan composition, suggestions, private limits and expenses.
- The separate general W Assistant has its own API-side Nebius context/provider path. Firebase hybrid-task switches and ledger claims do not cover it.
- Wallet includes expenses, settlements and receipt import/OCR. OCR is separate from Firebase hybrid generation; generated issued receipts remain unfinished.
- Next.js serves `/`, `/join/[token]`, `/feed` and `/admin`. Admin actions require server-side role checks. Screen presence does not establish live payment, booking or provider acceptance.

## 3. Data model and trust boundaries

The authoritative schema is [packages/db/src/schema.ts](../packages/db/src/schema.ts), its imported schema modules and the registered [SQL migrations](../packages/db/migrations). The [ERD](architecture/ERD.md) is a supporting view; check migrations before relying on an individual field or constraint.

The main domains are:

- **Identity:** users, WIBEZ sessions and email verification/recovery tickets; Firebase uid links are optional on existing users.
- **Groups/chat:** groups, active memberships, expiring/revocable invites, threads, messages, reactions and read state.
- **Plans/queue:** activity requests, plan versions/votes, organisers, selected windows, quotes, bookings and request audit history.
- **Suggestions:** sets, source-backed options, reactions, temporary run sources and host-run coordination/audit records.
- **Money:** payments, expenses/shares, settlements and wallet imports/OCR/budgets.
- **Operations:** durable jobs, notification deliveries, provider usage and optional assistant/calendar records.

API middleware resolves the actor; routes/services enforce membership and role access. Postgres functions, constraints and triggers enforce key state and money invariants. RLS policies exist, but [the normal owner connection bypasses them](../apps/api/src/db.ts); the unused `asUser` helper is not an active authorization layer.

## 4. Priority scoring — the formula

Booking-queue priority is separate from venue-option ranking. [priority.ts](../packages/core/src/priority.ts) is a pure function with an explicit clock and inputs; API services persist scores and cron refreshes staleness.

```text
priority = 0.30·urgency + 0.20·commitment + 0.20·reliability
         + 0.15·value + 0.10·staleness + 0.05·simplicity

urgency     = 1 − clamp(days_until_earliest_window / 21)
commitment  = headcount_confirmed / headcount_requested
reliability = median(active members' wibez scores) / 100; new group = 0.60
value       = clamp(headcount × budget_per_head_cents / 50000)
staleness   = clamp(hours_since_queued / 72)
simplicity  = 1.0 for a bookable activity type; otherwise 0.3
```

The implementation also returns overrides for self-serve, unresolved reports, quote expiry, requests inside the 24-hour window and insufficient commitment. It does not authorize a status write. Postgres owns legal transitions through `transition_request()`; [request-queue.ts](../apps/api/src/services/request-queue.ts) is the typed wrapper and error mapper. Rule changes belong in migrations, and transition tests require a real test database.

## 5. Proposed group AI host — unfinished

The implemented Firebase planning tasks and separate private assistant are not the original autonomous per-group host. [host.ts](../packages/ai/src/host.ts) remains a stub. The approved future trigger is `/plan` or an explicit button with recent-context disclosure, create/update choice and an editable draft before publication. Multiple-plan chat cards remain unfinished; existing plan records and suggestion cards do not establish that complete experience.

Future host work must honor global/per-group controls, identify itself as AI, avoid invented facts, log actions before dispatch and never promise a booking before `bookings.status = 'confirmed'`. The older [Nebius plan](PLAN-HACKATHON-NEBIUS.md) is historical provider research, not the current Firebase inference design or authorization for passive triggers or agentic booking.

## 6. Proposed generated receipts — unfinished

Wallet OCR extracts an existing receipt into an editable review flow. It does not implement issuing new AI-generated receipts, immutable rendered documents or delivery.

For future issuance, code/SQL computes all money in integer cents. A model may write prose around approved formatted amounts; every currency figure in that prose must occur in the computed set or issuance is rejected. Issued receipts are immutable; corrections create a superseding record. See [wallet tools](WALLET-TOOLS.md) for current import behavior.

## 7. Payments and expenses

The member ledger tracks who paid and who owes; WIBEZ does not hold member-to-member money. Shares sum exactly to the total through pure calculations and a deferred database constraint. Expense corrections supersede, rather than mutate, the original. Settlement claims stay pending until the payee confirms; confirmed and cancelled settlements are terminal.

Booking payments and provider integrations are a different flow. PayNow claims require confirmation; Stripe integration code and configuration do not prove a live charge or booking. For current contracts and restrictions use [wallet payments](WALLET-PAYMENTS.md), [wallet tools](WALLET-TOOLS.md) and [plan lifecycle](PLAN-LIFECYCLE.md). Do not infer legal/regulatory status from this architectural boundary.

## 8. Development, workers and validation

[Local development](LOCAL-DEVELOPMENT.md) documents `./dev setup`, `./dev`, the isolated test database and local-only accounts. Both build mode and environment flags protect development impersonation. Never use a seed or reset as an ordinary hosted verification step.

Durable jobs use leases/retries; slow external handlers still need idempotency. A continuous worker processes jobs locally. The protected scheduled path awaits cron expiry/rescoring and a worker tick before responding, so work does not rely on CPU after an HTTP response. See [jobs](NOTIFICATIONS-AND-JOBS.md) and [scheduled execution](SCHEDULED-JOBS.md).

Source tests, provider diagnostics and a hosted journey prove different things. Record the revision, environment, date and whether responses were mocked for each result. [Judge testing](hackathon/JUDGE-TESTING.md) describes the reproducible journey; dated release audits retain historical evidence rather than certifying today's deployment.

## 9. Engineering rules

- Shared API validation/contracts live in `packages/core`; only API-side processes access application Postgres.
- Money uses integer cents; timestamps use UTC storage and Singapore display.
- Postgres owns request status transitions and critical relational/money invariants.
- Every admin operation checks the database role server-side; group data requires current membership.
- Users/posts are soft-deleted where required to preserve shared attendance and ledger history.
- Private hybrid tasks never gain a cloud fallback; unsupported paths offer manual input.
- A request, accepted quote or payment is not a confirmed venue booking.
- Tests are required for money, queue transitions, authorization and pure priority calculations.
