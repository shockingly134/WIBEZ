# WIBEZ — Architecture

**Stack decision: Expo + Next.js + Firebase Auth + Postgres. TypeScript everywhere.**

---

## 1. Why this shape

You chose Expo + Next.js + Firebase/Postgres. Here's how those fit together without becoming two half-systems.

**The split rule: Firebase owns identity and messages. Postgres owns everything you'd ever need to query, join or report on.**

| Concern | Where | Why |
|---|---|---|
| Auth (phone OTP, Google, Apple) | **Firebase Auth** | Phone OTP is the right primary auth for Singapore, and Firebase's is the least painful to ship. Free at your scale. |
| Push notifications | **FCM** via `expo-notifications` | The AI host lives or dies on well-timed nudges. |
| Chat messages | **Firestore** | Realtime + offline sync + optimistic writes for free. Rebuilding this on Postgres would cost you two weeks. |
| Users, slots, bookings, payments, scores, reports | **Postgres** (Neon or Supabase) | Relational, transactional, needs real joins. "Show every slot in Tampines on Thursday with 2+ open seats where nobody has a Wibez Score below 70" is a SQL query and a Firestore nightmare. |
| Files (avatars, venue photos) | Supabase Storage or Cloudflare R2 | Either is fine. Pick R2 if you want cheap egress later. |

**How they connect:** the client gets a Firebase ID token → sends it to your API → the API verifies it with the Firebase Admin SDK → maps `firebase_uid` to a row in `users`. Postgres is the source of truth for *who a user is to the product*; Firebase is the source of truth for *who a user is to the login system*. One join column, `users.firebase_uid`.

> **Simplification escape hatch:** if the two-system split starts costing you more than it saves around Week 5, collapse to Supabase alone (Postgres + Auth + Realtime + Storage in one service) and keep FCM only for push. Chat over Supabase Realtime is very doable. Note the decision in `docs/DECISIONS.md` if you take it.

## 2. Repo layout

A pnpm + Turborepo monorepo. One install, one type system, shared code between app and web.

```
wibez/
├── apps/
│   ├── mobile/              # Expo SDK 57, expo-router, the real product
│   ├── web/                 # Next.js 15 App Router — landing, slot browse (SEO), share links, admin
│   └── api/                 # Hono on Node — the only thing that touches Postgres
├── packages/
│   ├── core/                # Zod schemas + shared domain types + the API client. Imported by all 3 apps.
│   ├── db/                  # Drizzle schema + migrations + seed scripts
│   ├── ui/                  # Shared design tokens; RN primitives for mobile, minimal shared web bits
│   └── ai/                  # AI host: prompts, tools, agent loop, evals
├── docs/                    # These files
├── CLAUDE.md                # Claude Code's context file — read §PROMPTS.md
├── turbo.json
└── pnpm-workspace.yaml
```

**Why a separate `apps/api` instead of Next.js route handlers:** the Expo app is a first-class client, not an afterthought. Putting the API inside Next means mobile depends on your web deployment and you'll fight CORS and cold starts. A standalone Hono service deploys to Cloud Run / Railway / Fly for a few dollars a month, serves both clients identically, and is trivially testable.

## 3. Data model

The core schema. This is deliberately small — every table earns its place in one of the three loops.

```sql
-- ── IDENTITY ────────────────────────────────────────────────
users            id, firebase_uid (unique), phone, email, display_name,
                 avatar_url, dob, created_at, deleted_at
                 -- dob gates 18+. Never expose exact dob to other users.

profiles         user_id (pk/fk), bio, neighbourhood, languages[],
                 preferences jsonb   -- skill levels, group size, time windows

verifications    user_id, kind ('phone'|'selfie'|'id'|'singpass'),
                 status, verified_at, provider_ref

-- ── SUPPLY ──────────────────────────────────────────────────
activity_types   id, slug ('badminton'|'hawker_dinner'|...), name,
                 default_group_size, requires_booking, icon

venues           id, name, address, neighbourhood, lat, lng,
                 external_ref   -- e.g. ActiveSG facility id
                 -- MVP: public venues only. Enforce at insert.

slots            id, activity_type_id, venue_id, host_user_id (nullable),
                 starts_at, ends_at, capacity, min_size,
                 price_cents, deposit_cents, skill_level,
                 status ('draft'|'open'|'locked'|'confirmed'|'completed'|'cancelled'),
                 visibility ('public'|'group_only')
                 -- 'locked' = min_size reached, chat opened, no new joiners

-- ── PARTICIPATION ───────────────────────────────────────────
slot_members     slot_id, user_id, status ('joined'|'waitlisted'|'cancelled'
                                          |'attended'|'no_show'),
                 joined_at, checked_in_at, deposit_payment_id

groups           id, name, kind ('slot'|'persistent'), created_from_slot_id
                 -- persistent groups = your "existing friend groups" use case

group_members    group_id, user_id, role ('member'|'admin'), joined_at

threads          id, group_id, firestore_collection_path
                 -- the bridge: PG knows the thread exists, Firestore holds messages

-- ── THE AI HOST ─────────────────────────────────────────────
plans            id, thread_id, slot_id, proposal jsonb, status
                 ('proposed'|'voting'|'locked'|'superseded'), locked_at
                 -- "plans are stored" (your doc) even though chat is E2E

plan_votes       plan_id, user_id, vote ('yes'|'no'|'maybe'), voted_at

host_actions     id, thread_id, kind ('propose'|'nudge'|'reschedule'
                                     |'remind'|'summarise'),
                 payload jsonb, created_at
                 -- full audit trail; also your eval dataset for the agent

-- ── MONEY ───────────────────────────────────────────────────
payments         id, user_id, slot_id, kind ('deposit'|'booking_fee'|'activity'),
                 rail ('card_hold'|'paynow'), amount_cents,
                 stripe_ref, status, captured_at, refunded_at

bookings         id, slot_id, vendor, external_ref, status,
                 confirmation_url, booked_by, booked_at
                 -- MVP: you book manually, record it here. Automate in Phase 4.

-- ── TRUST ───────────────────────────────────────────────────
attendance       user_id, slot_id, outcome ('attended'|'no_show'|'excused'),
                 recorded_at, method ('checkin_code'|'host_confirm')

wibez_scores     user_id (pk), score int, attended_count, no_show_count,
                 updated_at
                 -- derived, recomputed on attendance write. Show as a %.

reports          id, reporter_id, reported_user_id, slot_id, reason,
                 detail, status ('open'|'reviewing'|'actioned'|'dismissed'),
                 created_at, resolved_at

blocks           blocker_id, blocked_id, created_at
                 -- hard constraint in the matching query
```

**Matching in the MVP is a SQL query, not an ML model.** Rank open slots for a user by: neighbourhood distance, activity preference match, time-window overlap, skill level, and exclude anything where a blocked user is already confirmed. Add a personality/MBTI dimension only once you have attendance data to validate it against — otherwise you're tuning a model against nothing.

## 4. The AI host — the moat, designed

The AI host is an agent with a small, sharply-defined toolset, triggered by events rather than running continuously.

**Triggers (each fires the agent once, with the thread context):**

| Event | Host behaviour |
|---|---|
| Slot reaches `min_size` | Introduce itself, propose the concrete plan (time, exact meeting point, what to bring, cost split) |
| 24h of thread silence with an unlocked plan | Nudge the members who haven't voted, by name, with one specific question |
| A member cancels | Recompute viability. Either reassure the group, open the seat to the waitlist, or propose a reschedule |
| 12h before start | Post the reminder with the check-in code, the exact location pin, and the weather |
| Slot completes | Ask for the 1-tap rating, then suggest the next slot the group could do together |

**Tools the agent gets (and nothing more):**
`get_slot`, `get_members`, `propose_plan`, `open_vote`, `lock_plan`, `find_alternative_slots`, `nudge_user`, `post_message`, `escalate_to_human`.

**Design rules — these matter more than the model choice:**

1. **The host never invents a fact.** Venue, time, price and booking reference all come from tool calls against Postgres. If a tool doesn't return it, the host says it doesn't know.
2. **The host is a facilitator, not a friend.** It should be brief, useful and slightly warm. It must never simulate friendship, roleplay a person, or pretend to be a member. Users must always know it's an AI.
3. **Every action is written to `host_actions` before it's sent.** That table is your audit log *and* your eval set — when the host does something dumb, you have the exact input that produced it.
4. **Escalation is a first-class outcome.** Safety concerns, payment disputes and anything the host can't resolve in two turns go to a human queue. Wire `escalate_to_human` on day one.
5. **Evaluate it like code.** `packages/ai/evals/` with fixture threads and expected behaviours, run in CI. This is the difference between a demo and a moat.

## 5. Payments

Two rails, two jobs — see PRODUCT.md §6 for the reasoning.

```
DEPOSIT (S$5)              → Stripe card PaymentIntent, capture_method: 'manual'
                             Created at join. Never captured on check-in — just cancelled.
                             Captured only on no-show. Zero fees on the happy path.

ACTIVITY + FEE (S$2 + n)   → Stripe PayNow PaymentIntent (~1.3%)
                             One member pays, WIBEZ books, confirmation emailed to all.
                             Split-payment across members is a Phase 4 feature — don't
                             build it before you've seen whether one-payer is a real problem.
```

**Never store card details yourself.** Stripe PaymentSheet on mobile, Stripe Checkout on web. Your server stores only `stripe_ref` strings.

## 6. Environments & deployment

| | Dev | Prod |
|---|---|---|
| Postgres | Neon branch (free) | Neon / Supabase paid tier |
| API | `pnpm dev` on localhost | Cloud Run or Railway |
| Web | `next dev` | Vercel |
| Mobile | Expo Go, then a dev build once native modules land | EAS Build → TestFlight + Play internal track |
| Firebase | separate `wibez-dev` project | `wibez-prod` project |

**Get a dev build early.** Stripe's SDK and push notifications don't work in Expo Go — plan for `eas build --profile development` around Week 3 rather than discovering it under deadline.

## 7. Non-negotiable engineering rules

1. **`packages/core` holds every Zod schema.** API validates with them, both clients import the inferred types. One definition of a `Slot`, ever.
2. **All money in integer cents.** Never a float, anywhere, for any reason.
3. **All timestamps `timestamptz`, stored UTC, rendered in `Asia/Singapore`.** Slot times are the entire product — a timezone bug is a user meeting nobody at a court at the wrong hour.
4. **Every state change on `slot_members` and `payments` goes through one service function.** No ad-hoc updates from route handlers. These are the tables where a race condition costs real money.
5. **Soft-delete users** (`deleted_at`). You'll need the attendance history for other people's Wibez Scores.
6. **Feature-flag the AI host.** You want to be able to turn it off in production in ten seconds without a deploy.
