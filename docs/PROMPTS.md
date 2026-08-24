# WIBEZ — Claude Code Prompt Library

Copy-paste prompts, in build order. Each is scoped to roughly one 1–2 hour session.

## How to work with Claude Code on this project

1. **Run `claude` from the repo root**, always. It reads `CLAUDE.md` automatically.
2. **Plan before big changes.** Press `Shift+Tab` twice for plan mode on anything touching schema, payments or auth. Review the plan, then approve.
3. **One task per session.** Long sessions drift. `/clear` between tasks.
4. **Make it commit.** End prompts with "commit with a conventional commit message" — you want a clean history to bisect when the AI host misbehaves at 11pm.
5. **Point at docs, don't re-explain.** "Follow the schema in `docs/ARCHITECTURE.md` §3" beats pasting the schema.
6. **Correct in the same session.** If it goes the wrong way, say so immediately rather than accepting and refactoring later.

---

## P0 · Scaffold the monorepo

```
Set up a pnpm + Turborepo monorepo for WIBEZ using the layout in CLAUDE.md.

Create:
- apps/mobile: Expo SDK 57 with expo-router and TypeScript, tab navigation with
  four tabs: Discover, Chats, Slots, Profile. Placeholder screens.
- apps/web: Next.js 15 App Router, TypeScript, Tailwind. A landing page and a
  /slots browse route with placeholder content.
- apps/api: Hono on Node with TypeScript, one GET /health route, tsx watch for dev.
- packages/core: TypeScript + Zod, exports a placeholder Slot schema.
- packages/db: Drizzle ORM configured for Postgres, drizzle.config.ts, empty schema.
- packages/ui: shared design tokens (colors, spacing, typography) as plain TS.

Wire turbo.json with dev, build, lint, typecheck and test pipelines.
Add the scripts listed in CLAUDE.md to the root package.json.
Root tsconfig with path aliases so apps import @wibez/core, @wibez/db, @wibez/ui.
Add a .gitignore and a .env.example covering every var we'll need.

Verify pnpm install and pnpm typecheck both pass, then commit.
```

## P1 · Database schema

```
Implement the full Postgres schema from docs/ARCHITECTURE.md §3 in packages/db
using Drizzle ORM.

Requirements:
- All monetary columns are integers named *_cents.
- All timestamps are timestamptz.
- Proper foreign keys, and indexes on every column we filter slots by
  (starts_at, neighbourhood, activity_type_id, status).
- Postgres enums for every status field.
- users.deleted_at for soft deletes.
- Zod schemas in packages/core derived from the Drizzle tables via drizzle-zod,
  exported as the single source of truth for entity types.

Then write packages/db/src/seed.ts creating realistic Singapore dev data:
8 badminton venues across real neighbourhoods (Tampines, Jurong East, Toa Payoh,
Bishan), 20 users with varied Wibez Scores, and 15 slots over the next 2 weeks
in a mix of open/locked/completed states.

Generate the migration, apply it, run the seed, and show me the row counts. Commit.
```

## P2 · Firebase Auth end to end

```
Implement authentication.

apps/api:
- Firebase Admin SDK initialised from env vars.
- An auth middleware that verifies the Firebase ID token from the Authorization
  header, looks up or creates the users row by firebase_uid, and puts the user on
  the Hono context. Reject with a typed error envelope on failure.
- POST /auth/register completing signup: display name, dob, neighbourhood.
  Reject anyone under 18 SERVER-SIDE — never trust a client age claim.
- GET /me returning the current user plus profile.

apps/mobile:
- Firebase Auth with phone OTP (Singapore +65 numbers).
- An onboarding flow: phone entry → OTP → display name → date of birth →
  neighbourhood → interests. Store the token securely with expo-secure-store.
- An auth context and a route guard that redirects unauthenticated users.

packages/core:
- A typed API client that attaches the Firebase token to every request.

Use the Firebase Auth emulator for local dev so I'm not burning real SMS.
Write tests for the age gate. Commit.
```

## P3 · Slot board

```
Build the slot discovery and joining flow.

apps/api — all routes authenticated:
- GET /slots with filters: activity_type, neighbourhood, date range, skill_level.
  Ranked by relevance to the caller (neighbourhood proximity, preference match,
  time-window overlap). Exclude any slot where a user the caller has blocked, or
  who has blocked the caller, is confirmed. Paginated.
- GET /slots/:id with members (display names, avatars and Wibez Scores only —
  never expose dob, phone or email).
- POST /slots/:id/join and POST /slots/:id/leave.

Put the join logic in apps/api/src/services/slot-membership.ts as a single
transactional function. It must handle: capacity reached → waitlist;
min_size reached → set slot to 'locked'; leaving a locked slot → promote the
first waitlisted member. Concurrency-safe — two users joining the last seat
simultaneously must not both get in. Write tests for exactly that race.

apps/mobile: Discover screen with a filterable slot list, slot detail screen with
join/leave, and a My Slots screen. Optimistic UI with rollback on failure.

apps/web: a server-rendered /slots browse page and /slots/[id] detail page, both
SEO-indexable with OpenGraph tags so shared links preview properly.

Commit.
```

## P4 · Chat and groups

```
Implement group chat on Firestore.

When a slot transitions to 'locked', create a group and a thread row in Postgres
and a matching Firestore collection. Do this inside the same transaction path as
the status change.

apps/mobile:
- A chat screen with realtime messages, optimistic sending, offline queue,
  read receipts and typing indicators.
- A Chats tab listing threads with last message and unread count.
- Push notifications via expo-notifications + FCM for new messages.

Firestore security rules: only confirmed members of the corresponding slot or
group can read or write a thread. Write the rules and a test for them.

Also add persistent groups: users can create a named group, invite friends by
phone number, and plan their own activities in it.

Note: chat content is E2E-encrypted in a later phase — structure the message
write path so encryption can be added without a schema change. Commit.
```

## P5 · The AI host

```
Build the AI host agent in packages/ai. Read docs/ARCHITECTURE.md §4 first and
follow its design rules exactly.

- An agent loop using the Anthropic API with these tools and no others:
  get_slot, get_members, propose_plan, open_vote, lock_plan,
  find_alternative_slots, nudge_user, post_message, escalate_to_human.
- A system prompt establishing the host as a brief, warm, useful facilitator that
  NEVER pretends to be human, never simulates friendship, and never states a fact
  it did not get from a tool call.
- Four event triggers: slot locked → propose plan; 24h thread silence → nudge
  non-voters by name with one specific question; member cancels → recompute
  viability and either reassure, promote from waitlist, or propose a reschedule;
  12h before start → reminder with check-in code, location pin and weather.
- Write every action to host_actions BEFORE dispatching it.
- Put the whole thing behind a feature flag readable at runtime without a deploy.

Then build packages/ai/evals/: at least 8 fixture threads covering the happy path,
a silent group, a cascade of drop-outs, a scheduling conflict, and one safety
escalation. Each asserts on the host's chosen action, not its exact wording.
Wire the evals into pnpm test. Commit.
```

## P6 · Payments

```
Implement payments with Stripe. Two rails, per docs/ARCHITECTURE.md §5.

Deposits — card pre-authorisation:
- On join, create a PaymentIntent for deposit_cents with capture_method:'manual'.
- On check-in, CANCEL the intent (do not capture — we want zero fees on the
  happy path).
- On no-show, capture it, per the published no-show policy.

Activity payment — PayNow:
- A PayNow PaymentIntent for the activity price plus the S$2 booking fee.
- One member pays; on success record a bookings row and email confirmations
  to every confirmed member.

Requirements:
- Stripe PaymentSheet in the mobile app, Stripe Checkout on web.
- A webhook handler in apps/api that is idempotent — Stripe retries, and double-
  capturing a deposit is a real-money bug. Verify signatures.
- All payment state changes go through apps/api/src/services/payments.ts.
- Use the Stripe test clock and stripe-mock in tests. Cover: successful hold and
  release, no-show capture, failed card, duplicate webhook delivery.

Never store raw card data. We persist only stripe_ref strings. Commit.
```

## P7 · Check-in and Wibez Score

```
Implement attendance and reliability scoring.

- Each slot gets a 6-character check-in code, revealed to members 12h before start.
- POST /slots/:id/checkin validates the code and a time window (30 min before to
  60 min after start), writes an attendance row and cancels the user's deposit hold.
- 2 hours after a slot ends, a job marks non-checked-in members as no_show and
  captures their deposits.
- Recompute wibez_scores on every attendance write. Display as a percentage with
  the attended count. New users start neutral and are labelled 'New', not 0% —
  a new user must not look like a serial flaker.
- Surface the score on profiles and in slot member lists.
- Report and block flows on mobile, feeding an admin triage queue on web.

Write tests for score computation including the new-user edge case. Commit.
```

## Prompts you'll reuse constantly

**Daily start:**
```
Read docs/ROADMAP.md and docs/DAILY_TASKS.md. Today is day N. Tell me what today's
task is, check whether yesterday's work is actually complete, then start on today's.
```

**Debugging:**
```
[paste error]
Find the root cause before changing anything. Explain what's actually wrong, then fix
the cause, not the symptom. Add a regression test.
```

**Review:**
```
Review the diff on this branch as a senior engineer would. Focus on: race conditions
in slot membership, money handling, timezone bugs, and anything that trusts client
input for age or payment amounts. Be blunt.
```

**When you're stuck on scope:**
```
I'm considering building X. Check docs/PRODUCT.md §3 and tell me whether it's in the
MVP, deferred, or cut — and if deferred, what it would delay. Don't build it yet.
```
