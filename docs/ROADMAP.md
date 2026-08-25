# WIBEZ — 16-Week Roadmap to Closed Beta

**Start: Mon 24 Aug 2026 · Closed beta: Sun 13 Dec 2026 · Budget: 1–2 hrs/day**

v2 is a bigger build than v1 — a group chat, an admin console, a feed and matchmaking are four products, not one. Sixteen weeks is the honest number at 1–2 hours a day. Compressing it to twelve would mean cutting the feed or matchmaking, and you've asked for both.

Two tracks run throughout. The **market track** — you, in Singapore, with real people — is not optional. The queue only has value if real groups are filling it.

---

## Phase 0 · Weeks 1–2 (24 Aug – 6 Sep) — Foundations + Concierge

**Goal: a repo that runs on three platforms, and a manual version of the queue running on real people.**

| Build | Market |
|---|---|
| Monorepo scaffold, Expo + Next + Hono all booting | Start **one real friend group** on WhatsApp and take their booking requests by hand |
| Full Postgres schema from `ARCHITECTURE.md` §3 | Keep the queue in a spreadsheet: request, group, dates, headcount, budget, your decision, the quote |
| Firebase Auth working end to end | Book at least **5 real activities** for them. Write the receipt by hand each time |
| Seed script with 50 users, groups, requests | Log every question, every "can you also…", every reason you declined |

**Exit:** `pnpm dev` runs everything · you log in on your phone · **5 activities booked by hand, 1 group returning.**

> The spreadsheet you keep here becomes the admin console's column layout. Don't invent that UI later — copy it from what you actually needed.

---

## Phase 1 · Weeks 3–4 (7 – 20 Sep) — Groups & Invites

**Goal: people can form a group and talk in it.**

- Groups list, group detail, create group, members, group settings
- **Invite links** — generate, share, `/join/[token]` landing on web, expiry and revoke
- Firestore chat: realtime, optimistic send, offline queue, read state
- FCM push (needs an EAS dev build — do it early in this phase)
- Onboarding: auth → profile → interests → neighbourhood

**Exit:** you create a group, send the link to a real friend, they install, join and chat. **Move your concierge group onto the app.**

---

## Phase 2 · Weeks 5–6 (21 Sep – 4 Oct) — Requests & the Admin Console

**Goal: the queue exists, and you work it.**

- Request composer in-app (manual first — the host automates it in Phase 3)
- Vote on windows, confirm headcount
- `priority.ts` — the pure scoring function, fully unit-tested
- `request-queue.ts` — the guarded state machine
- **`/admin` console**: ranked queue, request detail, viability checklist, decline with reason, ask for info, hold
- Status relayed back into the group

**Exit:** a real group submits a request in-app, it appears ranked in your console, and you resolve it there instead of in WhatsApp.

---

## Phase 3 · Weeks 7–8 (5 – 18 Oct) — The AI Host

**Goal: the moat. The host turns conversation into a queued request without you.**

- Agent loop in `packages/ai`, tool set and state machine from `ARCHITECTURE.md` §5
- Booking-intent detection → `extract_request` → vote → submit
- Status relay: queued, quoted, declined, booked
- `suggest_self_serve` — recognising when no booking is needed and backing off
- `host_actions` audit trail · `escalate_to_human` · per-group and global feature flags
- Eval suite: 10+ fixture threads in CI, asserting on chosen actions not wording

**Exit:** three consecutive real requests reach the queue correctly and **you never posted in the group chat.**

---

## Phase 4 · Weeks 9–10 (19 Oct – 1 Nov) — Quotes, Payments, E-Receipts

**Goal: money moves and receipts land.**

- Quote builder in the console: line items, per-head split, S$2 fee, live preview
- PayNow PaymentIntent for the activity + fee; card pre-auth for deposits
- Idempotent Stripe webhooks (Stripe retries — double-capturing is a real-money bug)
- **E-receipt generation** with the prose/numbers split from `ARCHITECTURE.md` §6, plus the validation test that no invented figure survives
- Booking record, confirmation emailed to every member and posted in the thread

**Exit:** a full request runs end to end on real money — quoted, paid, booked, receipted.

---

## Phase 5 · Weeks 11–12 (2 – 15 Nov) — Feed, Profiles, Wibez Meter

**Goal: the public face, and reputation that means something.**

- Feed: recap posts and open-event posts, media upload, likes, comments
- Open events that fill convert into a group
- Server-rendered feed pages on web with OpenGraph — this is your organic reach
- Attendance recording → **Wibez meter** computation and display
- Profile: meter, history, groups
- Settings: notifications, privacy, blocked users, data export, delete account

**Exit:** a post shared outside the app brings someone in who joins a group.

---

## Phase 6 · Weeks 13–14 (16 – 29 Nov) — Safety, then Matchmaking

**Goal: strangers can meet strangers, safely. In that order.**

**Safety first — all of it ships before any matchmaking goes live:**
- Mandatory phone verification on the matched path
- Server-side 18+ enforcement (already there — verify it end to end)
- Report and block, wired into matching as a hard constraint
- `/admin/reports` triage with a 24h SLA
- Group-only first meets, minimum 4, public venues

**Then matchmaking:**
- Personality + interests quiz
- `match_pool`, batched `match_runs`, group formation on compatibility, availability and neighbourhood
- Placement flow and the new-group welcome

**Exit:** a matched group of strangers forms, meets in public, and nobody reports anything.

---

## Phase 7 · Weeks 15–16 (30 Nov – 13 Dec) — Closed Beta

- TestFlight + Play internal track
- Sentry, analytics on the request funnel, ops dashboard
- Privacy policy, ToS, deletion flow (App Store requires these)
- Safety runbook and an on-call plan that is realistically just you
- Onboard 20+ groups. Work the queue daily.

**Exit:** the v0.1 metrics in `PRODUCT.md` §10.

---

## Weekly rhythm

| | |
|---|---|
| **Mon–Fri** | One 1–2 hr build task, delivered at 8pm |
| **Sat** | Run a real activity. Clear the queue. Watch what breaks |
| **Sun** | 30 min review — tracker, `DECISIONS.md`, plan the week |

## Risks, ranked

| Risk | Mitigation |
|---|---|
| **You don't clear the queue** | This is now the #1 risk. An unanswered request is a broken promise in front of a group of friends. Publish an SLA you can actually hit — 24h is fine, silence is not |
| **Admin work doesn't scale** | It isn't supposed to yet. The console exists to make you fast, and the priority score exists to make sure the hours go to the right requests |
| **Empty groups** | Invite links mean groups arrive pre-populated. This is why the invite path ships before matchmaking |
| **Scope creep** | The deferred list in `PRODUCT.md` §9 is a contract. New ideas go to `IDEAS.md` |
| **Safety incident on the matched path** | Phase 6 ships safety before matchmaking. Non-negotiable |
| **Burnout** | 1–2 hrs is a cap, not a target. A 20-minute day still counts |
| **Regulatory surprise on payments** | Lawyer conversation before Phase 4 ships real money |
