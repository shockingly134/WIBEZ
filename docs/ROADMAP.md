# WIBEZ — 5-Week Sprint to Closed Beta

> Historical August/September schedule. For current implementation use the [documentation index](README.md), [architecture](ARCHITECTURE.md) and [Firebase hybrid specification](hackathon/HYBRID-INFERENCE.md). The October team plans are historical too; auth, age, provider and completion claims below are dated proposals.

**Start: Tue 25 Aug 2026 · Closed beta: Sun 27 Sep 2026 · Budget: full-time, 8+ hrs/day**


*Supersedes the 16-week 1–2 hr/day plan. Same scope, same exit criteria — compressed because the hours went up 5×, not because anything was cut.*

---

## The honest arithmetic

The 16-week plan budgeted roughly **170 build hours**. At 8 hrs/day, 6 days a week, that's **under four weeks**. Compression is real, but two things do *not* compress:

1. **Calendar-bound market work.** "20+ active groups" and "10+ requests a week" need real people making real plans on real weekends. You cannot buy that with hours. It runs in parallel from Day 1 and it is the long pole.
2. **Real money.** Stripe/PayNow needs a live account, a lawyer conversation, and webhook soak time. Start the paperwork in Week 1 or Sprint 4 blocks on it.

So: **five weeks, not four.** Weeks 1–4 build everything; Week 5 is store submission, safety, and onboarding groups while the code settles.

## Build order, and why

You picked Groups+chat, queue+admin, and the AI host as the first shippable milestone, with payments immediately after. That order is also the dependency order:

```
Sprint 0  foundations   ── every sprint below reads from this schema
   ↓
Sprint 1  groups+chat   ── nothing has a home without a group
   ↓
Sprint 2  queue+admin   ── the host has nowhere to submit to without the queue
   ↓
Sprint 3  AI host       ── the moat
   ↓
Sprint 4  money         ── quotes → payments → receipts
   ↓
Sprint 5  feed + meter  ── reputation needs completed bookings to score
   ↓
Sprint 6  safety + ship
```

**Matchmaking is out of v0.1.** PRODUCT §8 makes safety a hard precondition and PRODUCT §10's success metrics never mention matched groups. It goes to v0.2, after the beta. Do not let the compressed timeline talk you into it.

---

## Sprint 0 · Days 1–2 (25–26 Aug) — Fix the drift, then foundations

**The scaffold on disk is v1-shaped and contradicts the docs. Fix that before writing a line of feature code.**

| Build | Market |
|---|---|
| Delete v1 leftovers: `packages/core/src/schemas/slot.ts`, `apps/web/src/app/slots/`, `apps/mobile/app/(tabs)/slots.tsx`, `apps/mobile/app/(tabs)/chats.tsx` | Pick **one real friend group**. Tell them WIBEZ books things now. Open the WhatsApp group |
| Replace `packages/db` schema with the full ARCHITECTURE §3 model — all 25 tables, the 13-value `activity_requests` status enum, every index | Open the spreadsheet with the admin-console columns |
| Port `transition_request()` to the 13-status table (see §"State machine" below) | Log request #1 in `FIELD_NOTES.md` |
| Write `packages/core/src/priority.ts` — pure, no DB, unit-tested over every hard-rule override in ARCHITECTURE §4 | Start the Stripe account + lawyer email **today**. Sprint 4 blocks on it |
| Seed script: `pnpm db:seed --users=50`, requests at every status, feed posts | |
| API foundations: Neon connection, auth middleware, server-side 18+ gate, `requireAdmin`, `{ data }` / `{ error }` envelope | |

**Exit:** `pnpm typecheck && pnpm test` green · migration applied to Neon · 50 seeded users · `/health` and `/me` return real data · priority override tests pass.

> Sprint 0 is not overhead. Every later sprint reads this schema — getting it wrong here costs a migration in every sprint after.

---

## Sprint 1 · Days 3–7 (27–31 Aug) — Groups, invites, chat

**Goal: people form a group and talk in it. This is the growth path.**

- Groups API: create, list, detail, members, leave, archive. Authorisation on **every** route
- Invite tokens: create, preview, accept, revoke, expiry, max-uses. Test all four failure cases
- `/join/[token]` on web — **make it the best-looking page in the product**
- Groups tab as home: list, detail shell, members strip, create-group + immediate share sheet
- `eas build --profile development` for iOS and Android — **do this Day 3**, push and Stripe don't work in Expo Go
- Firestore chat: realtime, optimistic send, offline queue, read state
- Firestore security rules **with rule tests** — non-members provably denied
- FCM push for new messages, respecting per-group mute
- Onboarding: auth → profile → interests → neighbourhood
- Dev-only account switcher, gated on `__DEV__` **and** the env flag, with the test proving it can't ship

**Exit:** you send a real friend an invite link, they install, join, and chat. **Your concierge group moves off WhatsApp and into the app.**

---

## Sprint 2 · Days 8–12 (1–5 Sep) — The queue and the console

**Goal: the queue exists and you work it daily.**

- Request composer in-app (manual — the host automates it in Sprint 3)
- Window voting, headcount confirmation, `request_votes`
- Wire `priority.ts` into every request write + a 15-min cron for staleness
- Queue service in `apps/api/src/services/request-queue.ts` as the **only caller** of `transition_request()`
- **`/admin` console** — ranked queue, filterable, **keyboard-navigable**. You process in batches
- `/admin/requests/[id]` — group + member Wibez meters, windows, headcount, budget, viability checklist, host summary. Quote · Decline · Ask for info · Hold
- Status relayed back into the group thread
- Admin role checked **server-side on every route and server action**

**Exit:** a real group submits in-app, it appears ranked in your console, and you resolve it there instead of in WhatsApp. Median request→quote under 12h, measured.

---

## Sprint 3 · Days 13–17 (6–10 Sep) — The AI host

**Goal: the moat. Conversation becomes a queued request without you.**

- Agent loop in `packages/ai`, the 12-tool set and state machine from ARCHITECTURE §5
- Booking-intent detection → `extract_request` → `open_vote` → `tally_vote` → `submit_request`
- Status relay: queued · quoted · info_needed · declined · booked
- `suggest_self_serve` — recognising when no booking is needed **and backing off**. An over-eager host is worse than no host
- `host_actions` written **before** dispatch · `escalate_to_human` · per-group and global feature flags
- Eval suite: 10+ fixture threads in CI, asserting on chosen actions, not wording
- Decline copy lifted verbatim from `FIELD_NOTES.md` — your voice, not the model's

**Exit:** three consecutive real requests reach the queue correctly and **you never posted in the group chat.**

---

## Sprint 4 · Days 18–23 (11–16 Sep) — Quotes, payments, e-receipts

**Goal: money moves and receipts land. Blocked on Sprint 0's Stripe + lawyer thread.**

- Quote builder in the console: line items, per-head split, S$2 fee, live receipt preview
- PayNow PaymentIntent for activity + fee; card pre-auth (`capture_method: 'manual'`) for deposits
- **Idempotent Stripe webhooks.** Stripe retries — double-capturing is a real-money bug
- E-receipt generation with the ARCHITECTURE §6 prose/numbers split
- **The validation gate**: every currency figure in generated prose must appear verbatim in the SQL-computed set, or the receipt is rejected. Ship the test with the feature
- Receipts immutable once issued; corrections are new receipts referencing the old
- Booking record, confirmation emailed to every member and posted in the thread

**Exit:** a full request runs end to end on **real money** — quoted, paid, booked, receipted. Then run it again and confirm the webhook replay changes nothing.

---

## Sprint 5 · Days 24–28 (17–21 Sep) — Feed, profiles, Wibez meter

**Goal: the public face, and reputation that means something.**

- Feed: recap and open-event posts, media upload, likes, comments
- Open events that fill convert into a group
- Server-rendered feed pages on web with OpenGraph — **this is your organic reach**
- Attendance recording → Wibez meter computation and display
- Feed the meter back into `priority.ts` reliability and confirm rankings move
- Profile: meter, history, groups
- Settings: notifications, privacy, blocked users, data export, delete account
- Soft-delete on users and posts; attendance rows survive deletion

**Exit:** a post shared outside the app brings someone in who joins a group.

---

## Sprint 6 · Days 29–34 (22–27 Sep) — Safety, then ship

- Report and block, end to end. `/admin/reports` triage with a **24h SLA**
- Verify server-side 18+ enforcement end to end, including the dev path
- Mandatory phone verification wired and tested (needed before v0.2 matchmaking; ship it now while it's cheap)
- TestFlight + Play internal track
- Sentry, analytics on the request funnel, ops dashboard
- Privacy policy, ToS, deletion flow — **the App Store rejects without these**
- Safety runbook and an on-call plan that is realistically just you
- Onboard 20+ groups. Work the queue every single day

**Exit:** the v0.1 metrics in PRODUCT §10.

---

## Daily rhythm at 8 hrs

| Block | |
|---|---|
| **Morning · 4 hrs** | The sprint's hardest build task. No meetings, no market work |
| **Afternoon · 3 hrs** | Second and third build tasks — usually UI, tests, or wiring |
| **Evening · 1 hr** | Market: work the queue, chase a group, log `FIELD_NOTES.md`, update `PROGRESS.md` |
| **Saturday** | Run a real activity. Clear the queue. Watch what breaks |
| **Sunday** | Half day. Review `DECISIONS.md`, replan the sprint, tune the priority weights |

## State machine — settled

**Postgres is authoritative.** `transition_request()` in the migration owns the legal-transition table and the role checks; the `booking_request_status_guard` trigger rejects every write that doesn't come through it. `apps/api/src/services/request-queue.ts` is a **thin typed wrapper** that calls the function and maps `P0001`–`P0005` to API error codes — it holds no transition rules of its own.

Consequences, accept them going in:
- Every transition-rule change is a migration
- Transition tests need a live DB. `DATABASE_URL` is required in CI (the existing test already `describe.skipIf`s without it — **remove that skip once CI has a DB**, or the tests silently never run)
- `priority.ts` stays pure TypeScript. Scoring is not a transition; ARCHITECTURE §9 rule 6 is unchanged

## Risks, re-ranked for a compressed timeline

| Risk | Mitigation |
|---|---|
| **Schema churn** | New #1. At this pace a wrong Sprint 0 schema costs a migration in every sprint after. Build the whole ARCHITECTURE §3 model on Day 1, even the tables you won't read until Sprint 5 |
| **You don't clear the queue** | An unanswered request is a broken promise in front of a group of friends. Publish a 24h SLA and hit it. Silence is the failure mode |
| **Payments paperwork blocks Sprint 4** | Stripe account and the lawyer email go out on **Day 1**, not Day 18 |
| **No real groups to test against** | The market track is calendar-bound. Full-time coding does not accelerate it. Start Day 1 and never skip the evening hour |
| **Burnout at 8 hrs/day for 5 weeks** | Sunday is a half day and that is not negotiable. A dropped build day costs a day; a dropped fortnight costs the beta |
| **Scope creep** | PRODUCT §9's deferred list is a contract. Matchmaking is v0.2. New ideas go to `IDEAS.md` |
| **Safety incident** | Report/block and the 24h triage ship in Sprint 6, before any stranger meets a stranger. Matchmaking staying out of v0.1 is what makes this safe |
