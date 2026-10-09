# WIBEZ

**Group chat and activity planning for Singapore.** The beta includes groups/chat plus visible booking, payment and expense tools. AI planning, multiple-plan chat cards and generated receipts remain unfinished; preserve that distinction in UI copy and documentation.

Before changing scope or architecture, read `docs/audit-main-app/DESIGN-DECISIONS.md` for approved user choices, `docs/audit-main-app/IMPLEMENTATION-UPDATE.md` for current verification/gaps, and `docs/ARCHITECTURE.md` for runtime boundaries. Older product/roadmap proposals are superseded where these approved choices differ.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo
- **Mobile:** Expo SDK 53, expo-router 5, React Native 0.79, React 19, TypeScript; package manifests/lockfile define exact versions
- **Web:** Next.js 15 App Router, TypeScript, Tailwind — landing, `/join/[token]`, feed, and the `/admin` queue console
- **API:** Hono on Node
- **DB:** PostgreSQL via Drizzle ORM; the configured DATABASE_URL selects the deployment
- **Auth:** email/password sign-in, email OTP registration and recovery, database-backed sessions. Read `docs/AUTHENTICATION.md` when changing authentication or deploying its migration.
- **Chat:** authenticated Hono API + PostgreSQL; mobile polling revalidates recent messages and loaded history. Historical `dev_*` table names remain in production transport; they do not imply development-only access.
- **Push:** FCM/expo-notifications is a proposal; delivery integration is not verified.
- **Payments:** SGD/PayNow recording and reconciliation plus member-to-member expense ledger. Stripe card pre-authorization is an unimplemented proposal.
- **AI:** `packages/ai` is a stub. Approved hackathon implementation must use an NVIDIA open-source model through Nebius; earlier Anthropic host plans are superseded.

## Layout

```
apps/mobile   Expo — tabs: Groups (home), Feed, Discover, Profile
apps/web      Next.js — landing, /join/[token], /feed, /admin console
apps/api      Hono — the ONLY thing that talks to Postgres
packages/core Zod schemas, domain types, API client, priority.ts
packages/db   Drizzle schema, migrations, seeds
packages/ui   Design tokens and shared primitives
packages/ai   AI host stub; prompts, tools, agent loop and evals remain to build
```

## The five surfaces

1. **Groups** (home) — chat, current request preview, members and invites; AI and multiple-plan cards remain planned
2. **The request queue** — invisible to users; the admin console at `/admin` is where it's worked
3. **Feed** — recap posts and joinable open events
4. **Discover** — two doors: create a group and invite friends, or find new people (matchmaking, **v0.2** — do not build it)
5. **Profile** — Wibez meter, history, settings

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
10. **The beta does not collect date of birth or enforce an age gate.** Preserve historical DOB values as nullable private data. This explicitly approved product decision supersedes earlier 18+ rules.
11. **Dev-only tooling** (the account switcher and console mailer) is forbidden in production. The switcher needs `__DEV__` **and** an env flag, with tests proving the gate. Email/password and OTP verification are normal production authentication.
12. **Soft-delete users and posts.** Attendance rows survive deletion — they feed other people's Wibez meters. Ledger rows survive too, for the same reason: they feed other people's wallets. A user with money outstanding cannot delete their account.
13. **An expense's shares sum to its total, exactly.** Enforced by a deferred constraint trigger (migration 0009, `P0010`) as well as by `packages/core/src/split.ts`; `apps/api/src/services/expenses.ts` only maps the codes. Expenses are immutable — a correction supersedes (`P0011`). Splitting a quote divides `total_cents`; never multiply `per_head_cents` back, it is rounded up.
14. **Sign-in uses email and password.** Hash passwords with salted scrypt; verify email by purpose-scoped OTP for registration and password recovery. Codes expire after 10 minutes and 5 wrong guesses. Enforce request limits atomically per address and IP. Password resets revoke every session and older recovery proof. Public failures must not reveal account existence.
15. **Verifying a code never creates an account or grants a session.** Registration requires a verified, expiring, single-use signup ticket plus name and password. Recovery tickets cannot register, and signup tickets cannot reset passwords. Consume tickets in the same transaction as the account change.
16. **Only confirmed settlements reduce balances.** Claimed payments stay pending; confirmed and cancelled states are terminal. WIBEZ never holds member-to-member money. The ledger records who owes whom; members settle each other directly. Per-member collection by WIBEZ is opt-in per request, because it costs one bank reconciliation per member.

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
pnpm test                    # vitest; packages/ai currently has no evaluations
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
diffs against reality rather than re-emitting the whole schema.

## Conventions

- Files `kebab-case.ts`, components `PascalCase.tsx`. Named exports except Next pages and Expo routes.
- API responses are `{ data }` or `{ error: { code, message } }`. Never bare values.
- Tests required for: anything moving money, any queue transition, any authorisation check, `priority.ts`.
- Preserve development-auth gates. When implementing AI, honor global/per-group feature controls; existing flags are not evidence of an implemented host.

## What NOT to build

Check `docs/PRODUCT.md` §9 first. Deferred: matchmaking (**v0.2**, after the beta and only after the full safety layer), in-app games, stories, giveaways, board-game delivery, trips, birthday planning, membership tiers, Singpass, venue partnerships, agentic auto-booking, expansion beyond Singapore. If a task seems to call for one, say so instead of building it.
