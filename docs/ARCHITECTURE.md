# WIBEZ — Architecture

**Current beta — groups first. Expo 53 + Next.js + Hono + PostgreSQL; email/password with OTP registration/recovery and database sessions.**

Runtime corrections below reflect the 9 October 2026 implementation. Sections explicitly marked proposed describe future work. See [IMPLEMENTATION-UPDATE.md](audit-main-app/IMPLEMENTATION-UPDATE.md) for verified behavior and remaining bugs; [DESIGN-DECISIONS.md](audit-main-app/DESIGN-DECISIONS.md) takes precedence over historical proposals.

---

## 1. The system in one picture

```text
Mobile (Expo)                         Web (Next.js)
Groups · Feed · Discover · Profile     Join · Feed · Admin
                \                    /
                 Authenticated Hono API
                 auth · groups · chat · queue
                 quotes · payments · expenses · feed
                              |
                         PostgreSQL
                 users · sessions · groups · messages
                 requests · votes · financial records
```

**Runtime ownership:** only `apps/api` accesses PostgreSQL. It owns password/OTP authentication, revocable sessions and chat authorization. Firebase identity compatibility may remain in legacy code, but normal sign-in and chat do not require Firebase/Firestore.

Chat uses the existing PostgreSQL `dev_messages`, `dev_message_reactions`, `dev_typing` and `thread_reads` tables behind authenticated API routes. Mobile polling runs three seconds after each completed request, revalidates loaded history and applies stable timestamp/ID pagination. Migration 0014 retains old table/column names for compatibility. `threads.firestore_path` is legacy metadata, not the live message transport. Push/background delivery and deployment-scale guarantees are not implemented by this polling contract.

`packages/ai` is a stub; no model calls, AI action tools, evaluations or receipt generation run in the current app. The approved future model provider is Nebius with an NVIDIA open-source model.

## 2. Screens and proposed surfaces

The table combines implemented routes with historical proposed surfaces; it is not a completion inventory. Current gaps are listed in the implementation update. In particular AI cards, some settings routes, matchmaking and receipt generation are unfinished.

### Mobile (Expo, expo-router, 4 tabs)

| Tab | Routes |
|---|---|
| **Groups** *(home)* | `/groups` list · `/groups/[id]` chat + host + live request card · `/groups/[id]/members` · `/groups/[id]/settings` · `/groups/[id]/plan` request composer |
| **Feed** | `/feed` · `/feed/[postId]` · `/feed/new` composer |
| **Discover** | `/discover` — two doors: *Create a group* (invite link) and *Find new people* (quiz → `/discover/quiz` → `/discover/matching` → placed) |
| **Profile** | `/profile` Wibez meter + history · `/profile/settings` · `/settings/notifications` · `/settings/privacy` · `/settings/blocked` · `/settings/account` |

### Web (Next.js App Router)

`/` landing · `/join/[token]` **invite landing — the growth path, make it fast and beautiful** · `/feed`, `/feed/[id]` server-rendered with OpenGraph · `/admin/*` the console (role-gated).

### Admin console — the screen you'll live in

| Route | Job |
|---|---|
| `/admin` | The queue. Priority-ranked, filterable by status, activity, date, group. Keyboard-navigable — you'll process these in batches |
| `/admin/requests/[id]` | Group and members with Wibez meters, requested windows, headcount and who confirmed, budget ceiling, viability checklist, the full host-extracted summary. Actions: **Quote · Decline · Ask for info · Hold** |
| `/admin/requests/[id]/quote` | Line-item builder → live receipt preview → send |
| `/admin/bookings` | Ledger of everything booked, with vendor refs |
| `/admin/receipts` | Issued receipts, resend |
| `/admin/reports` | Safety triage. 24h SLA |

Build the queue console as a **web app you can use on a laptop with a keyboard**, not a responsive afterthought. Throughput is the whole point.

## 3. Data model

Conceptual overview; `packages/db/src/schema.ts` and registered migrations define the actual schema. Proposed receipt/AI fields do not imply their generation workflows exist.

```sql
-- ── IDENTITY ────────────────────────────────────────────────
users            id, firebase_uid unique, phone, email, display_name,
                 avatar_url, dob nullable, password_hash, password_changed_at, role ('member'|'admin'),
                 created_at, deleted_at
                 -- dob is historical, nullable private data; beta has no age gate.

auth_codes       email, purpose ('registration'|'recovery'), code_hash,
                 expires_at, consumed_at, attempts, request_ip
sessions         user_id, token_hash, expires_at, revoked_at
auth_ticket_uses  ticket_hash pk, consumed_at
login_attempts   email, request_ip, created_at

profiles         user_id pk, bio, neighbourhood, languages[],
                 interests[], availability jsonb

personality      user_id pk, quiz_version, traits jsonb, vector vector(16),
                 completed_at
                 -- feeds matchmaking only. Unused until v0.2.

verifications    user_id, kind ('phone'|'selfie'|'id'), status, verified_at

-- ── GROUPS ──────────────────────────────────────────────────
groups           id, name, avatar_url, kind ('invite'|'matched'),
                 created_by, neighbourhood, created_at, archived_at

group_members    group_id, user_id, role ('owner'|'admin'|'member'),
                 joined_at, left_at, notifications_muted

group_invites    id, group_id, token unique, created_by, expires_at,
                 max_uses, use_count, revoked_at
                 -- the primary growth mechanic. Short tokens, real expiry.

threads          id, group_id unique, firestore_path
                 -- firestore_path is legacy metadata; PostgreSQL holds live messages
dev_messages     id, thread_id, author_id, body, kind, meta, client_nonce,
                 created_at, edited_at, deleted_at, reply_to, mentions, pinned_at
dev_message_reactions message_id, user_id, emoji
dev_typing       thread_id, user_id, started_at
thread_reads     thread_id, user_id, last_read_at

-- ── THE QUEUE ───────────────────────────────────────────────
activity_requests
                 id, group_id, created_by, source ('host'|'manual'),
                 activity_type, title, description,
                 preferred_windows jsonb,      -- [{start,end,preference}]
                 headcount_requested, headcount_confirmed,
                 budget_per_head_cents, venue_preference, notes,
                 needs_booking bool,           -- false → never enters the queue
                 priority_score numeric,        -- recomputed, see §4
                 status ('draft'|'voting'|'queued'|'under_review'|'info_needed'
                        |'quoted'|'accepted'|'booked'|'declined'|'expired'
                        |'self_serve'|'cancelled'),
                 admin_id, decline_reason, held_reason,
                 created_at, queued_at, first_touched_at, resolved_at

request_votes    request_id, user_id, vote ('in'|'out'|'maybe'),
                 window_prefs jsonb, voted_at

-- ── QUOTES · BOOKINGS · RECEIPTS ────────────────────────────
quotes           id, request_id, admin_id,
                 line_items jsonb,             -- [{label, qty, unit_cents}]
                 venue_total_cents, platform_fee_cents, total_cents,
                 per_head_cents, chosen_window jsonb,
                 expires_at, status ('sent'|'accepted'|'rejected'|'expired'),
                 created_at

bookings         id, request_id, quote_id, vendor, external_ref,
                 confirmation_url, booked_by, booked_at,
                 status ('pending'|'confirmed'|'cancelled')

receipts         id, quote_id, booking_id, receipt_no unique,
                 html, pdf_url, generated_copy jsonb,
                 issued_at, recipients jsonb
                 -- generated_copy = the AI-written prose only. Never the numbers.

payments         id, user_id, request_id, kind ('deposit'|'booking_fee'|'activity'),
                 rail ('card_hold'|'paynow'), amount_cents, stripe_ref,
                 status, captured_at, refunded_at

-- ── FEED ────────────────────────────────────────────────────
posts            id, author_id, group_id nullable,
                 kind ('recap'|'open_event'), caption,
                 activity_type, event_at, venue_id, capacity,
                 visibility ('public'|'groups'), created_at, deleted_at

post_media       post_id, url, width, height, ordinal
post_likes       post_id, user_id, created_at
post_comments    id, post_id, user_id, body, created_at, deleted_at
event_interests  post_id, user_id, status ('interested'|'joined'), created_at
                 -- host explicitly converts an open event; capacity includes the host

-- ── MATCHING (v0.2 — tables seeded in Sprint 0, unread until then) ──
match_pool       user_id, activity_types[], neighbourhood, availability jsonb,
                 status ('waiting'|'matched'|'paused'), joined_at
match_runs       id, ran_at, pool_size, groups_formed
match_results    run_id, user_id, group_id, score

-- ── TRUST ───────────────────────────────────────────────────
attendance       user_id, request_id, outcome ('attended'|'no_show'|'excused'),
                 method, recorded_at
wibez_scores     user_id pk, score int, attended_count, no_show_count,
                 conduct_flags int, updated_at
reports          id, reporter_id, reported_user_id, group_id, reason, detail,
                 status, created_at, resolved_at
blocks           blocker_id, blocked_id, created_at
```

**Venues** stay a small table (`id, name, address, neighbourhood, lat, lng, external_ref, bookable bool`) — the `bookable` flag drives the "what we can book" list in PRODUCT §6.

## 4. Priority scoring — the formula

Recomputed on every request write and on a 15-minute cron (staleness moves without any event).

```
priority = 0.30·urgency + 0.20·commitment + 0.20·reliability
         + 0.15·value   + 0.10·staleness  + 0.05·simplicity

urgency     = 1 − clamp(days_until_earliest_window / 21)
commitment  = headcount_confirmed / headcount_requested
reliability = median(group members' wibez score) / 100      -- new group → 0.60
value       = clamp(headcount × budget_per_head_cents / 50000)
staleness   = clamp(hours_since_queued / 72)
simplicity  = 1.0 if activity_type is on the bookable list, else 0.3
```

**Historical target policies around the score — verify individual enforcement before relying on them. AI follow-up described here is proposed:**

| Condition | Behaviour |
|---|---|
| Earliest window < 24h away | Flag `too_late`. Auto-decline with an honest message unless you override |
| Group has an unresolved report | `held` — never auto-surfaced for booking |
| `needs_booking = false` | Never enters the queue. Host helps them self-organise |
| Confirmed headcount < 50% of requested | Stays in `voting`; host chases before it queues |
| Quote unanswered past `expires_at` | Auto-`expired`, seat released, host tells the group |

Put this in **one pure function** — `packages/core/src/priority.ts` — with unit tests over fixture requests. It's the highest-leverage 40 lines in the codebase, and you'll tune the weights weekly once real requests arrive.

## 5. Proposed AI host — not implemented

The approved beta trigger is `/plan` or an explicit AI button. Disclose access to recent relevant chat, offer **Create new plan** or **Update existing plan** with a plan picker, then show an editable draft before publication. Multiple concurrent plans share a chat but keep independent votes, attendees and organisers. Only explicit yes votes count as attendance; the plan organiser finalises. These approved behaviors are still implementation work.

Use an NVIDIA open-source model through Nebius for the hackathon. The following booking-orchestration state machine and tool list are historical extension proposals; they are not operating capabilities or approval to enable automatic triggers.

```
   idle ──/plan or AI button──► gathering ──enough info──► voting
                                        ▲                        │
                                        └───needs more───────────┤
                                                                 ▼
   self_serve ◄──no booking needed── decide ──needs booking──► queued
                                                                 │
                          ┌──────────────────────────────────────┤
                          ▼                    ▼                 ▼
                       quoted              info_needed        declined
                          │                    │                 │
                    group accepts         host asks         host relays
                          ▼                                  kindly + suggests
                       booked ──► reminder ──► attendance ──► recap prompt
```

**Tools, and nothing more:**
`get_group`, `get_members`, `extract_request`, `open_vote`, `tally_vote`, `submit_request`, `get_request_status`, `relay_quote`, `confirm_acceptance`, `post_message`, `suggest_self_serve`, `escalate_to_human`.

**Rules:**

1. **Never invents a fact.** Every price, venue, date and booking reference comes from a tool call. If a tool didn't return it, the host says it doesn't know.
2. **Never promises a booking.** It submits a request. It says "I've put this in the queue" — never "you're booked" — until `bookings.status = 'confirmed'`.
3. **Always identifiable as AI.** No roleplay, no simulated friendship, no pretending to be a member.
4. **Every action written to `host_actions` before dispatch** — audit log and eval dataset in one.
5. **Knows when to disappear.** If the group doesn't need booking, it settles time and place and stops talking. An over-eager host in a friend group is worse than no host.
6. **Feature-flagged**, per-group and globally, toggleable without a deploy.

**Current approved trigger:** explicit `/plan` or AI button only. Passive intent detection and automatic reminder/recap triggers from earlier proposals are not enabled or approved for this beta.

## 6. Proposed e-receipt generation — not implemented

Receipt records/listing may exist; AI prose, rendering, issuing and delivery below are future workflow design.

```
Admin enters line items  ──►  totals computed in SQL, never by the model
                                       │
                    ┌──────────────────┴──────────────────┐
                    ▼                                     ▼
        AI generates PROSE only:                  Template renders:
        summary · what's included ·               line items · totals ·
        meeting instructions ·                    receipt_no · dates ·
        refund terms in plain English             group + member names
                    └──────────────────┬──────────────────┘
                                       ▼
                    receipts.html → PDF → emailed + posted in the group thread
```

**The model never touches a number.** It receives the totals as already-formatted strings and writes around them. Validate before issuing: every currency figure in the generated prose must appear verbatim in the computed set, or the receipt is rejected and regenerated. Write that check as a test.

## 7. Payments

The implemented beta records SGD/PayNow payment claims and manual confirmation. Stripe card pre-authorization for deposits is a historical proposal, not an integrated payment flow. Provider pricing and live reconciliation are outside the local verification evidence.

One member paying per request remains the **default**, because one payment is one line to find on a bank statement. The deferral this section used to record — *"per-member splitting is deferred until you've seen whether one-payer is genuinely a problem"* — is answered as of 2026-09-25, in two distinct ways that must not be conflated:

| | Who holds the money | Reconciliation cost | Where |
|---|---|---|---|
| **One payer** (default) | WIBEZ | 1 statement line per request | `routes/payments.ts` |
| **The ledger** | Nobody — members settle each other directly | none | `routes/expenses.ts` |
| **Per-member collection** (opt-in) | WIBEZ | *n* statement lines per request | `POST /requests/:id/collect-per-member` |

**The ledger is the important one.** WIBEZ takes no custody of member-to-member money, which keeps it clear of payment-services regulation and adds nothing to the admin's day. A group expense records who paid and who owes; members settle between themselves, optionally through a PayNow QR addressed to the payee's own account. Those QRs carry a `SPLIT-` reference so a peer transfer can never be mistaken for something WIBEZ received.

**Per-member collection is the expensive one**, and the cost is exactly what this section warned about — six QRs are six reconciliations. It exists because a group with no obvious payer is worse off without it, not because the cost went away. Opt-in per request, never the default, and `GET /admin/payments/by-request` groups the rows so a missing one is visible.

Two invariants hold the whole thing up:

1. **Allocation** — the shares of an expense sum to the expense total, exactly. Enforced by a deferred constraint trigger (migration 0009, error `P0010`) as well as by `packages/core/src/split.ts`.
2. **Ledger zero-sum** — within a group, every balance sums to zero. Not a constraint — that would need a whole-group sum on every write — but a consequence of invariant 1, one payer per expense, and a settlement being a single two-party row. Proved as a property, and watched by a drift check on the 15-minute cron.

Expenses are **immutable** once written; a correction supersedes (error `P0011`), the same rule receipts follow. Settlements deliberately carry **no `expense_id`** — they settle balances, so correcting an expense can never orphan a payment and nobody can over-settle one bill. A claimed settlement remains pending and does not change balances until the recipient confirms receipt. Confirmed and cancelled states are terminal; conditional API writes and the database transition guard protect concurrent actions. This supersedes the earlier claim-immediately-changes-balance design.

## 8. Multi-user development

You asked to be able to spin up as many users as you like. Build it properly so it doesn't leak into production:

- `pnpm db:seed --users=50` creates realistic Singapore users, groups, requests at every queue status, and feed posts
- A **dev-only account switcher** in the Expo dev build — tap to become any seeded user. Gated on `__DEV__` *and* an env flag
- Email/password sign-in and email OTP registration/recovery use the API and database sessions; see `AUTHENTICATION.md`.
- `pnpm db:reset` for a clean slate
- The approved beta no longer collects date of birth or enforces an age gate. Historical values remain private and nullable.

## 9. Engineering rules

1. **Schemas live once, in `packages/core`.** Zod, derived from Drizzle. API validates with them, both clients import the types.
2. **Money is integer cents.** Always.
3. **Timestamps `timestamptz`, stored UTC, rendered `Asia/Singapore`.**
4. **Only `apps/api` touches Postgres.**
5. **Postgres owns the request state machine.** The legal-transition table and the role checks live in the `transition_request()` plpgsql function; the `booking_request_status_guard` trigger raises on any status write that does not come through it. `apps/api/src/services/request-queue.ts` is a thin typed wrapper — it calls the function and maps `P0001`–`P0005` to API error codes, and holds no rules of its own. Accept the tradeoffs: every rule change is a migration, and transition tests require a live `DATABASE_URL` in CI. Test the full table of legal moves.
6. **`priority.ts` is pure and tested.** No DB access inside it.
7. **Receipts are immutable once issued.** A correction is a new receipt referencing the old one.
8. **Soft-delete users and posts.**
9. **Admin routes check `role = 'admin'` server-side** on every request. Never hide the console behind routing alone.
