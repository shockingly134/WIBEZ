# WIBEZ

**A group chat that can actually book things.** Friend groups plan activities together; each group has its own AI host that turns the discussion into a structured booking request; requests land in a priority-ranked queue that a human admin reviews, quotes and books; the group gets an AI-generated e-receipt. Groups that need no booking just self-organise.

Read `docs/PRODUCT.md` for scope and `docs/ARCHITECTURE.md` for the data model, priority formula and host state machine before making design decisions.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo
- **Mobile:** Expo SDK 57, expo-router, React Native, TypeScript
- **Web:** Next.js 15 App Router, TypeScript, Tailwind — landing, `/join/[token]`, feed, and the `/admin` queue console
- **API:** Hono on Node
- **DB:** Postgres (Neon) via Drizzle ORM
- **Auth:** email one-time codes (own implementation — Firebase has no email-OTP product), database-backed sessions; Firebase Auth for phone OTP when it lands
- **Chat:** Firestore
- **Push:** FCM via expo-notifications
- **Payments:** Stripe — card pre-auth for deposits, PayNow for activity payments
- **AI:** Anthropic API; per-group host agent in `packages/ai`

## Layout

```
apps/mobile   Expo — tabs: Groups (home), Feed, Discover, Profile
apps/web      Next.js — landing, /join/[token], /feed, /admin console
apps/api      Hono — the ONLY thing that talks to Postgres
packages/core Zod schemas, domain types, API client, priority.ts
packages/db   Drizzle schema, migrations, seeds
packages/ui   Design tokens and shared primitives
packages/ai   The per-group AI host: prompts, tools, agent loop, evals
```

## The five surfaces

1. **Groups** (home) — chat, the AI host, the live request card, members, invite link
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
7. **The AI host never invents a fact**, never promises a booking before `bookings.status = 'confirmed'`, never pretends to be human, and writes every action to `host_actions` before dispatching it.
8. **Receipts: the model writes prose, never numbers.** Every currency figure in generated copy must appear verbatim in the SQL-computed set or the receipt is rejected. Receipts are immutable once issued.
9. **Admin routes check `users.role = 'admin'` server-side** on every request and server action. Never rely on routing to hide the console.
10. **18+ enforced server-side, always — including in dev.** Never disable a safety rule for convenience.
11. **Dev-only tooling** (the account switcher, email auth) is gated on `__DEV__` **and** an env flag, with a test proving it cannot ship.
12. **Soft-delete users and posts.** Attendance rows survive deletion — they feed other people's Wibez meters. Ledger rows survive too, for the same reason: they feed other people's wallets. A user with money outstanding cannot delete their account.
13. **An expense's shares sum to its total, exactly.** Enforced by a deferred constraint trigger (migration 0009, `P0010`) as well as by `packages/core/src/split.ts`; `apps/api/src/services/expenses.ts` only maps the codes. Expenses are immutable — a correction supersedes (`P0011`). Splitting a quote divides `total_cents`; never multiply `per_head_cents` back, it is rounded up.
14. **Sign-in is an email one-time code.** Codes are HMAC-ed with `AUTH_SECRET`, expire in 10 minutes, die after 5 wrong guesses, and are rate-limited per address and per IP. Sessions live in Postgres so they can be revoked. The sign-in form answers identically whether or not an address has an account — that difference is account enumeration.
15. **Verifying a code never creates an account.** An account with no date of birth would walk past the 18+ check, so a new address gets a signed signup ticket and comes back with a name and a birthday.
16. **WIBEZ never holds member-to-member money.** The ledger records who owes whom; members settle each other directly. Per-member collection by WIBEZ is opt-in per request, because it costs one bank reconciliation per member.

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
pnpm test                    # vitest, includes packages/ai evals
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
- Feature-flag anything risky — the AI host has both global and per-group flags.

## What NOT to build

Check `docs/PRODUCT.md` §9 first. Deferred: matchmaking (**v0.2**, after the beta and only after the full safety layer), in-app games, stories, giveaways, board-game delivery, trips, birthday planning, membership tiers, Singpass, venue partnerships, agentic auto-booking, expansion beyond Singapore. If a task seems to call for one, say so instead of building it.
