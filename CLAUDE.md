# WIBEZ

Activity-first social platform for Singapore. Users book a **slot** (a group activity at a real venue and time), get placed in a small group of verified 18+ people, and an **AI host** in the group chat handles the logistics so the meetup actually happens.

Read `docs/PRODUCT.md` for scope and `docs/ARCHITECTURE.md` for the data model before making design decisions.

## Stack

- **Monorepo:** pnpm workspaces + Turborepo
- **Mobile:** Expo SDK 57, expo-router, React Native, TypeScript
- **Web:** Next.js 15 App Router, TypeScript, Tailwind
- **API:** Hono on Node, deployed to Cloud Run
- **DB:** Postgres (Neon) via Drizzle ORM
- **Auth:** Firebase Auth (phone OTP primary, Google/Apple secondary)
- **Chat:** Firestore
- **Push:** FCM via expo-notifications
- **Payments:** Stripe — card pre-auth for deposits, PayNow for activity payments
- **AI:** Anthropic API, agent lives in `packages/ai`

## Layout

```
apps/mobile   Expo app — the real product
apps/web      Next.js — landing, SEO slot pages, share links, admin
apps/api      Hono — the ONLY thing that talks to Postgres
packages/core Zod schemas, domain types, API client — imported by all apps
packages/db   Drizzle schema, migrations, seeds
packages/ui   Design tokens and shared primitives
packages/ai   AI host: prompts, tools, agent loop, evals
```

## Rules

1. **Schemas live in `packages/core`.** Define every entity once as a Zod schema; the API validates with it and both clients import the inferred type. Never redeclare a `Slot` type in an app.
2. **Money is always integer cents.** `price_cents`, `deposit_cents`. Never floats.
3. **Timestamps are `timestamptz`, stored UTC, displayed in `Asia/Singapore`.** Slot times are the product — never construct a date without an explicit timezone.
4. **Only `apps/api` touches Postgres.** Clients call the API. No direct DB access from mobile or web.
5. **State changes to `slot_members` and `payments` go through service functions** in `apps/api/src/services/`, never inline in a route. These need transactions.
6. **The AI host never invents facts.** Venue, time, price, booking refs come from tool calls. Every host action is written to `host_actions` before being sent.
7. **18+ only.** Age gating is enforced server-side, never trusted from the client.
8. **Public venues only** in v1. No 1:1 matching — first meets require 4+ confirmed members.
9. **Never store card details.** Stripe PaymentSheet / Checkout only. We store `stripe_ref` strings.
10. **Soft-delete users** (`deleted_at`) — attendance history feeds other users' scores.

## Commands

```bash
pnpm install            # install everything
pnpm dev                # all apps in parallel
pnpm dev --filter=api   # one app
pnpm db:generate        # generate a Drizzle migration
pnpm db:migrate         # apply migrations
pnpm db:seed            # seed dev data
pnpm test               # vitest across the monorepo
pnpm typecheck          # tsc across the monorepo
pnpm lint
```

## Conventions

- Files: `kebab-case.ts`. React components: `PascalCase.tsx`.
- Prefer named exports. No default exports except Next.js pages and Expo routes.
- API routes return `{ data }` or `{ error: { code, message } }`. Never bare values.
- Write a test for every service function that moves money or changes attendance.
- Feature-flag anything user-facing and risky, especially the AI host.

## What NOT to build

Check `docs/PRODUCT.md` §3 first. In-app games, posts/stories, board-game delivery, trip planning, birthday planning, membership tiers, Singpass, personality matching and nightlife are all **deliberately deferred**. If a task seems to call for one of these, say so instead of building it.
