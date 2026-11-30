# WIBEZ

**Group chat and activity planning for Singapore.** The beta includes groups/chat, web-only Firebase hybrid planning tasks, source-gated suggestion cards and visible booking, payment and expense tools. The original group AI planning host (`/plan`), multiple-plan chat cards and generated receipts remain unfinished; preserve that distinction in UI copy and documentation.

Start with `docs/README.md`, `docs/FIREBASE-SETUP.md` and `docs/hackathon/HYBRID-INFERENCE.md` for current Firebase setup, task routing and verification. `docs/PRODUCT.md` and `docs/ARCHITECTURE.md` describe the product and system. Dated release audits/handoffs record only their own checks; `TEAM-HACKATHON-PLAN-CURRENT.md`, older team plans and the October/Nebius schedule are historical. Verify live calls and hosted access before demo claims. Device-only means private model execution: chat and structured limits already use the API/Postgres backend; the separate general W assistant uses Nebius.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo
- **Mobile:** Expo + expo-router, React Native, TypeScript. Current app uses Expo SDK 53 and React 19; keep native versions aligned through Expo upgrades.
- **Web:** Next.js 15 App Router, TypeScript, Tailwind — landing, `/join/[token]`, feed, and the `/admin` queue console
- **API:** Hono on Node
- **DB:** Postgres (Neon) via Drizzle ORM
- **Auth:** WIBEZ email/password and revocable Postgres sessions; Firebase email links verify registration and password recovery.

- **Chat:** authenticated Postgres API with polling (current implementation)
- **Push:** FCM via expo-notifications
- **Payments:** Stripe — card pre-auth for deposits, PayNow for activity payments
- **AI:** suggestion retrieval uses Tavily with conservative Postgres credit reservations, then browser Firebase AI Logic produces a gated answer. A separate server W assistant uses Nebius. Hybrid browser tasks use the web adapter; native builds use manual paths. Verify live calls before demo claims.

## Layout

```
apps/mobile   Expo — Chats, Explore, W Assistant, Wallet, You; hybrid AI is web-only
apps/web      Next.js — landing, /join/[token], /feed, /admin console
apps/api      Hono — the ONLY thing that talks to Postgres
packages/core Zod schemas, domain types, API client, priority.ts
packages/db   Drizzle schema, migrations, seeds
packages/ui   Design tokens and shared primitives
packages/ai   Suggestion prompts, evidence/output gates and tests
```

## The five surfaces

1. **Chats** (home) — groups/chat, source-gated suggestion cards, members and invites; original host and multiple-plan chat cards remain unfinished
2. **The request queue** — invisible to users; the admin console at `/admin` is where it's worked
3. **Explore** — recap posts and joinable open events
4. **W Assistant and Wallet** — separate optional server assistant; expense and settlement tools. Stranger matchmaking remains **v0.2** — do not build it
5. **You** — profile, Wibez meter, history, settings and local hybrid-task metadata ledger

## Rules

1. **Schemas live once, in `packages/core`.** Zod derived from Drizzle; API validates, both clients import the types.
2. **Money is always integer cents.** Never floats.
3. **Timestamps are `timestamptz`, stored UTC, displayed `Asia/Singapore`.**
4. **Only `apps/api` touches Postgres.**
5. **Postgres owns the queue state machine.** Every `activity_requests` status change goes through the `transition_request()` plpgsql function; the `booking_request_status_guard` trigger rejects any other write. `apps/api/src/services/request-queue.ts` is a thin typed wrapper that calls it and maps `P0001`–`P0005` to API error codes — it holds no transition rules. Rule changes are migrations; transition tests need a live `DATABASE_URL`.
6. **`packages/core/src/priority.ts` is pure and tested.** No DB access inside it.
7. **When implementing the planned AI host, use `/plan` or an explicit button.** Read disclosed recent relevant chat, let the requester choose create/update and an existing plan, and show an editable draft before publication. The host never invents a fact, never promises a booking before `bookings.status = 'confirmed'`, never pretends to be human, and writes every action to `host_actions` before dispatching it.
8. **When implementing receipt generation: the model writes prose, never numbers.** Every currency figure in generated copy must appear verbatim in the SQL-computed set or the receipt is rejected. Receipts are immutable once issued.
9. **Admin routes check `users.role = 'admin'` server-side** on every request and server action. Never rely on routing to hide the console.
10. **No DOB or age gate in the invite-based beta.** Revisit age policy before enabling stranger matching.
11. **Dev-only tooling** (the account switcher and emulator shortcuts) is gated on `__DEV__` **and** an env flag, with a test proving it cannot ship.
12. **Soft-delete users and posts.** Keep attendance and ledger records needed for other members' history and balances; enforce outstanding-debt policy server-side.
13. **Expense shares sum to the total exactly.** Use the deferred constraint trigger and pure split calculations; correct expenses by superseding them.
14. **Firebase API sign-in is additive during migration.** Bearer ID tokens are verified with revocation checks and require verified email. The API links only unlinked accounts or creates member accounts; roles and authorization stay in Postgres. Existing WIBEZ password/session sign-in remains until clients migrate. See `docs/FIREBASE-API-AUTH.md`.
15. **New users require verified email.** Firebase Bearer sign-in may create an account on first use; legacy registration still requires its verification ticket. Never overwrite an existing Firebase uid when linking by email. Do not collect DOB for this beta. Confirm both client token and legacy link flows on real devices.
16. **WIBEZ does not hold member-to-member money.** Claims stay pending until the payee confirms; cancelled settlements remain terminal.


## Commands

```bash
pnpm install
cp .env.example .env         # REQUIRED — .env is gitignored, a clone has none
pnpm db:migrate
pnpm db:seed --users=50      # many users for multi-user testing
pnpm dev                     # all apps: api 3001, web 3000, mobile 8081
```

Day to day:

```bash
pnpm dev --filter=api
pnpm db:generate             # new Drizzle migration
pnpm db:reset                # drop, migrate, seed — refuses a non-local database
pnpm db:verify               # read-only: journal, guard triggers, constraints, invariants
pnpm test                    # vitest; provider boundaries mocked, isolated _test database
pnpm typecheck
pnpm lint
```

`.env` needs a real `DATABASE_URL` before anything touches the database. Every
tool that needs one now says so by name and points at `.env.example`; they used
to fail in their own vocabulary — drizzle-kit said `url: undefined`, which names
neither the variable nor the file.

**Migrations 0001 onward are hand-written.** Triggers, plpgsql functions, RLS
policies and CHECK constraints are not expressible in the Drizzle schema, so
`db:generate` cannot produce them and never will. It is still the right command
for an ordinary column or table — `0011_drizzle_baseline` exists so that it
diffs against reality rather than re-emitting the whole schema. Generate the
next migration with a normal `generate`, then replace its SQL by hand; never
`generate --custom`, which copies the stale snapshot (docs/runbooks/database.md).

## Conventions

- Files `kebab-case.ts`, components `PascalCase.tsx`. Named exports except Next pages and Expo routes.
- API responses are `{ data }` or `{ error: { code, message } }`. Never bare values.
- Tests required for: anything moving money, any queue transition, any authorisation check, `priority.ts`.
- Preserve development-auth gates. When implementing AI, honor global/per-group feature controls; existing flags are not evidence of an implemented host.

## What NOT to build

Check `docs/PRODUCT.md` §9 first. Deferred: matchmaking (**v0.2**, after the beta and only after the full safety layer), in-app games, stories, giveaways, board-game delivery, trips, birthday planning, membership tiers, Singpass, venue partnerships, agentic auto-booking, expansion beyond Singapore. If a task seems to call for one, say so instead of building it.
