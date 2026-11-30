# WIBEZ — Claude Code Prompt Library (v2)

> Historical build prompts, not current instructions or completion status. Some provider, authentication and age assumptions below are superseded. Use the [documentation index](README.md), [architecture](ARCHITECTURE.md) and [Firebase hybrid specification](hackathon/HYBRID-INFERENCE.md) for current work.

Copy-paste prompts in build order. Each is roughly one 1–2 hour session.

## Working with Claude Code here

1. **Run `claude` from the repo root**, always — it reads `CLAUDE.md` automatically.
2. **Plan mode (`Shift+Tab` twice) for anything touching the queue state machine, payments or auth.** Review the plan, then approve.
3. **One task per session.** `/clear` between them — long sessions drift.
4. **End every prompt with "commit with a conventional commit message."** You want a clean history when the host misbehaves at 11pm.
5. **Point at docs instead of re-explaining.** "Follow `docs/ARCHITECTURE.md` §4" beats pasting the formula.
6. **Correct in the same session.** Don't accept a wrong direction and plan to refactor.

---

> P0–P4 below are historical briefs. For active work, use [TEAM-HACKATHON-PLAN-CURRENT.md](TEAM-HACKATHON-PLAN-CURRENT.md). Auth, chat transport and age-gate instructions below are superseded.

## P0 · Scaffold the monorepo

```
Set up a pnpm + Turborepo monorepo for WIBEZ using the layout in CLAUDE.md.

- apps/mobile: Expo SDK 57, expo-router, TypeScript. Four tabs: Groups (the
  default/home tab), Feed, Discover, Profile. Placeholder screens.
- apps/web: Next.js 15 App Router, TypeScript, Tailwind. Routes: / landing,
  /join/[token], /feed, and an /admin section with its own layout.
- apps/api: Hono on Node, TypeScript, GET /health, tsx watch for dev.
- packages/core: TypeScript + Zod, placeholder domain schemas.
- packages/db: Drizzle configured for Postgres, drizzle.config.ts, empty schema.
- packages/ui: design tokens (color, spacing, type) as plain TS.
- packages/ai: empty package for the host agent.

turbo.json with dev, build, lint, typecheck, test pipelines.
Root package.json scripts per CLAUDE.md. Path aliases so apps import
@wibez/core, @wibez/db, @wibez/ui, @wibez/ai.
.gitignore and a .env.example covering every var we'll need.

Verify pnpm install and pnpm typecheck pass. Commit.
```

## P0b · Migrate an existing v1 scaffold to v2

*Use this instead of P0 if you already scaffolded against the v1 (slot-marketplace) plan.*

```
This repo was scaffolded against an older plan built around browsable "slots".
CLAUDE.md and docs/ have since been rewritten for the v2 group-first architecture.
Read CLAUDE.md and docs/ARCHITECTURE.md §2 first, then migrate the scaffold.

apps/mobile — the tabs are currently discover/chats/slots/profile. Restructure to:
- (tabs)/groups.tsx      ← the DEFAULT/home tab, replacing the slots concept
- (tabs)/feed.tsx        ← new
- (tabs)/discover.tsx    ← keep, but it now means "get into a group":
                            two entry points, create-and-invite vs find-new-people
- (tabs)/profile.tsx     ← keep
Delete slots.tsx and chats.tsx — chat now lives inside a group, not as its own tab.
Add placeholder routes: groups/[id].tsx, groups/[id]/members.tsx,
groups/[id]/settings.tsx, groups/[id]/plan.tsx, feed/[postId].tsx, feed/new.tsx,
profile/settings.tsx.
Make Groups the initial route.

apps/web — add to src/app:
- join/[token]/page.tsx     the invite landing page
- feed/page.tsx and feed/[id]/page.tsx
- admin/ with its own layout.tsx, plus page.tsx (the queue),
  requests/[id]/page.tsx, requests/[id]/quote/page.tsx,
  bookings/page.tsx, receipts/page.tsx, reports/page.tsx
The admin layout should be a dense, keyboard-navigable shell — not a
mobile-responsive marketing layout.

packages — add packages/ai (empty package for the host agent, wired into
turbo.json, tsconfig paths and the workspace) alongside core, db, ui.

Update any placeholder copy that still refers to slots, joining slots, or
browsing activities.

Verify pnpm install and pnpm typecheck pass. Commit with a conventional message.
```

## P1 · Schema and seed

```
Implement the full Postgres schema from docs/ARCHITECTURE.md §3 in packages/db
with Drizzle. Every table in that section.

Rules:
- Monetary columns are integers named *_cents.
- All timestamps timestamptz.
- Postgres enums for every status field, matching the doc exactly.
- Indexes on: activity_requests(status, priority_score DESC),
  activity_requests(group_id), group_members(user_id),
  group_invites(token), posts(created_at DESC).
- Soft deletes on users and posts.
- Zod schemas in packages/core via drizzle-zod as the single source of truth.

Then packages/db/src/seed.ts, driven by a --users flag (default 50):
- Realistic Singapore users with varied Wibez scores and valid 18+ DOBs
- 12 groups: a mix of invite-formed and matched, 3-8 members each
- 25 activity_requests spread across EVERY queue status so the admin console
  has something to render in each state
- Quotes and receipts for the booked ones
- 20 feed posts, both recap and open_event kinds
- One admin user

Add pnpm db:reset. Generate the migration, apply it, seed, show row counts. Commit.
```

## P2 · Auth and multi-user dev

```
Implement authentication, built so I can create and switch between many users.

apps/api:
- Firebase Admin SDK from env vars.
- Auth middleware: verify the Firebase ID token, look up or create the users row
  by firebase_uid, attach the user to the Hono context. Typed error envelope.
- POST /auth/register: display name, dob, neighbourhood. Reject under-18
  SERVER-SIDE — never trust a client age claim. Keep this on in dev too.
- GET /me. requireAdmin middleware checking users.role server-side.

apps/mobile:
- Firebase Auth: phone OTP, plus email/password enabled in the dev project only.
- Onboarding: auth → display name → DOB → neighbourhood → interests.
  expo-secure-store for the token. Auth context and route guard.
- A DEV-ONLY account switcher: a screen listing seeded users, tap to become one.
  Gated on __DEV__ AND an EXPO_PUBLIC_DEV_TOOLS env flag. It must be impossible
  to reach in a production build — write a test asserting that.

packages/core: typed API client attaching the token to every request.

Use the Firebase Auth emulator locally so I'm not burning SMS.
Test the age gate and the dev-switcher gating. Commit.
```

## P3 · Groups and invite links

```
Build groups — the home surface of the app.

apps/api:
- POST /groups, GET /groups (mine), GET /groups/:id, PATCH /groups/:id
- POST /groups/:id/invites → short unique token, expiry, max_uses.
  GET /invites/:token (public preview: group name, avatar, member count only —
  no member identities). POST /invites/:token/accept. DELETE to revoke.
- Members list, leave group, remove member (owner/admin only).
- Authorisation on every route: you must be a member to read, owner/admin to mutate.

apps/mobile:
- Groups tab as the default landing tab. Group list with last activity.
- Group detail shell: header, members strip, settings.
- Create group flow, then an immediate share-invite sheet using expo-sharing.

apps/web:
- /join/[token]: a fast, well-designed landing page. Show the group preview,
  then app store links or a continue-in-app deep link. This is the growth path —
  make it the best-looking page in the product.

Test: expired token, revoked token, max_uses exceeded, already-a-member.
Commit.
```

## P4 · Chat

```
Implement group chat on Firestore.

- Creating a group creates its threads row in Postgres and the Firestore
  collection, in one path.
- Chat screen: realtime messages, optimistic send, offline queue, read state,
  typing indicators, day separators.
- Firestore security rules: only current group_members read or write a thread.
  Write the rules AND tests for them — a non-member must be provably denied.
- FCM push via expo-notifications for new messages, respecting per-group mute.
- Structure the message write path so E2E encryption can be added later without
  a schema change.

Note: I need an EAS dev build for push — set up eas.json with a development
profile and tell me the exact command to run. Commit.
```

## P5 · Requests and the priority queue

```
Build the request queue. Read docs/ARCHITECTURE.md §3 and §4 first.

packages/core/src/priority.ts — a PURE function implementing the §4 formula
exactly. No DB access, no side effects. Unit-test it over fixture requests
including every hard-rule override (too_late, held, needs_booking=false,
under-50% confirmed, expired quote).

apps/api/src/services/request-queue.ts — a guarded state machine over the
activity_requests status enum. Every transition goes through it; illegal
transitions throw a typed error. Test the full legal-transition table.

Routes:
- POST /groups/:id/requests (create), PATCH to edit while in draft/voting
- POST /requests/:id/votes, GET /requests/:id with tallies
- POST /requests/:id/submit → validates, scores, sets status 'queued'
- GET /admin/queue — ranked by priority_score desc, filters for status,
  activity_type, date range, group. requireAdmin.
- POST /admin/requests/:id/{review,decline,request-info,hold}

A 15-minute cron recomputing priority_score so staleness moves without an event.

apps/mobile: a request composer in the group (activity, candidate windows,
headcount, budget ceiling, needs-booking toggle), a vote UI, and a live status
card in the group showing where the request sits.

Commit.
```

## P6 · Admin console

```
Build the /admin console in apps/web. This is the screen I will live in — design
it for keyboard-driven throughput on a laptop, not as a responsive afterthought.

- /admin: the ranked queue. Dense table: priority, group, activity, earliest
  window, confirmed/requested headcount, budget, age in queue, status.
  Filters, and j/k navigation with Enter to open.
- /admin/requests/[id]: group and members with Wibez meters, all requested
  windows, who voted what, budget ceiling, the host's extracted summary, and a
  viability checklist. Actions: Quote, Decline (reason required), Ask for info,
  Hold. Every action writes an audit row.
- /admin/bookings and /admin/receipts ledgers.
- /admin/reports triage.

requireAdmin server-side on every route and every server action — never rely on
routing alone to hide it.

Seeded data should make every queue status visible. Commit.
```

## P7 · The AI host

```
Build the per-group AI host in packages/ai. Read docs/ARCHITECTURE.md §5 first
and follow its state machine and rules exactly.

- An agent loop on the Anthropic API with these tools and no others:
  get_group, get_members, extract_request, open_vote, tally_vote,
  submit_request, get_request_status, relay_quote, confirm_acceptance,
  post_message, suggest_self_serve, escalate_to_human.
- System prompt: a brief, warm facilitator. It NEVER pretends to be human,
  never simulates friendship, never states a fact it didn't get from a tool,
  and NEVER says the group is booked until bookings.status = 'confirmed' —
  only that a request is queued.
- Triggers: booking intent in chat; 24h silence with an open vote; a vote
  changes; request status changes in the console; 12h before the activity;
  2h after it ends.
- suggest_self_serve: when nothing needs booking, settle time and place and
  then STOP TALKING. An over-eager host in a friend group is worse than none.
- Write every action to host_actions BEFORE dispatching.
- Feature flags: global and per-group, readable at runtime without a deploy.

packages/ai/evals/: 10+ fixture threads — happy path, silent group, ambiguous
intent, no-booking-needed, headcount collapse, a declined request, a safety
escalation. Assert on the chosen action, not the wording. Wire into pnpm test.

Commit.
```

## P8 · Quotes, payments, e-receipts

```
Implement quoting, payment and receipts. docs/ARCHITECTURE.md §6 and §7.

Quote builder (/admin/requests/[id]/quote):
- Line items {label, qty, unit_cents}, auto venue_total, S$2/head platform fee,
  computed per_head_cents, chosen window, expiry. Live receipt preview.
- Sending sets the request to 'quoted' and triggers the host to relay it.

Payments:
- PayNow PaymentIntent for the activity total + booking fee. One payer per
  request in v0.1.
- Card PaymentIntent with capture_method:'manual' for deposits: cancel on
  attendance, capture on no-show.
- Idempotent, signature-verified Stripe webhooks. Stripe retries — double-
  capturing a deposit is a real-money bug. Test duplicate delivery explicitly.
- All state changes through apps/api/src/services/payments.ts.

E-receipts — follow §6 exactly:
- Totals computed in SQL. The model receives them as pre-formatted strings and
  writes ONLY the prose: summary, what's included, meeting instructions, refund
  terms.
- Before issuing, validate that every currency figure appearing in the generated
  prose exists verbatim in the computed set. Reject and regenerate otherwise.
  Write a test that feeds the generator a hallucinated figure and asserts rejection.
- Render to HTML, then PDF. Email all members, post in the group thread.
- Receipts are immutable once issued; a correction is a new receipt referencing
  the old one.

Never store card data. Commit.
```

## P9 · Feed

```
Build the feed.

- POST /posts: kinds 'recap' (looking back) and 'open_event' (joinable).
  Media upload to storage, captions, activity_type, event_at, venue, capacity.
- GET /feed: reverse-chronological for v0.1 — no ranking algorithm yet.
  Exclude posts from blocked users in both directions.
- Likes, comments, event_interests.
- An open_event that reaches capacity converts into a group, with the
  interested users as members and a thread created.

apps/mobile: feed list with media, post detail, composer with image picker,
"I'm interested" on open events.
apps/web: server-rendered /feed and /feed/[id] with OpenGraph and Twitter card
tags — shared posts are the organic reach, so the preview must look good.

Moderation: report a post, soft-delete, admin review queue. Commit.
```

## P10 · Wibez meter, profiles, settings

```
Implement reputation and account management.

- Attendance recording per request (admin confirm or member self-report with
  group corroboration).
- Wibez meter: show-up rate plus conduct flags, recomputed on every attendance
  write. New users are labelled 'New', NOT 0% — a new user must not look like a
  serial flaker. Display as a meter with the attended count beside it.
- Feed the group's median meter into priority scoring (already in priority.ts —
  wire the real values).
- Profile screen: meter, activity history, groups, mutual groups.
- Settings: notifications (per-group and global), privacy, blocked users,
  data export, delete account (soft-delete the user, preserve attendance rows
  that feed other people's meters).

Test the new-user labelling edge case and that deletion preserves others'
score inputs. Commit.
```

## P11 · Matchmaking — safety first

> **v0.1 uses the safety half of this prompt only** (report, block, `/admin/reports` 24h triage, phone verification, server-side 18+). The matching half is v0.2, after the beta — see `DECISIONS.md`, 2026-08-25.

```
Ship the safety layer BEFORE any matchmaking goes live. Both in this order.

Part 1 — safety:
- Mandatory phone verification for the matched path.
- Verify the server-side 18+ gate end to end.
- Report and block as hard constraints in matching: never place two users in a
  group if either has blocked the other.
- /admin/reports triage with a 24h SLA and an escalation path.
- Enforce group-only first meets: minimum 4 members, public venues only.

Part 2 — matchmaking:
- A personality and interests quiz writing to the personality table.
- match_pool join/leave/pause.
- A batched match_run forming groups on compatibility, overlapping availability
  and neighbourhood, respecting blocks and the 4-member minimum.
- Placement flow and a new-group welcome where the host runs introductions.

Do not enable the matched path until every item in Part 1 passes. Commit each part
separately.
```

## Reusable

**Daily opener:**
```
Read docs/ROADMAP.md and docs/DAILY_TASKS.md. Today is day N. Tell me today's
task, check whether yesterday's is actually complete, then start on today's.
```

**Debugging:**
```
[paste error]
Find the root cause before changing anything. Explain what's actually wrong, fix
the cause not the symptom, add a regression test.
```

**Review:**
```
Review this branch as a senior engineer. Focus on: illegal queue state
transitions, money handling, timezone bugs, admin authorisation, and anything
trusting client input for age, role or amounts. Be blunt.
```

**Scope check:**
```
I'm considering building X. Check docs/PRODUCT.md §9 and tell me whether it's in
v0.1, deferred or cut — and if deferred, what shipping it now would delay.
Don't build it yet.
```
