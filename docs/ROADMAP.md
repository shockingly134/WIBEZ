# WIBEZ — 12-Week Roadmap to Closed Beta

**Start: Mon 24 Aug 2026 · Target closed beta: Sun 15 Nov 2026 · Budget: 1–2 hrs/day**

Two tracks run in parallel. The build track is code. The **market track is you, in Singapore, talking to humans** — and it is not optional. A perfect app with an empty slot board is a dead app.

---

## Phase 0 · Weeks 1–2 (24 Aug – 6 Sep) — Concierge + Foundations

**Goal: prove the activity works by hand, and have a repo that runs on three platforms.**

| Build track | Market track |
|---|---|
| Monorepo scaffold (Turbo + pnpm) | Run **5 real badminton sessions** in one neighbourhood |
| Expo app boots with tab nav | Recruit 15–20 people via uni groups / Reddit / existing chats |
| Next.js site boots | Book courts manually. Collect $5 deposits by PayNow manually |
| Postgres + Drizzle schema, migrated | Be the AI host, by hand, in a WhatsApp group, five times |
| Firebase Auth phone OTP working end-to-end | Log every question people ask and every reason someone flakes |

**Exit criteria:** `pnpm dev` runs all three apps. You can log in on your phone. **5 sessions run, ≥80% show-up, ≥3 repeat attendees.**

> If the market track fails here, stop and change the vertical or the neighbourhood. Do not proceed to Phase 1 on hope.

---

## Phase 1 · Weeks 3–4 (7 – 20 Sep) — The Slot Board

**Goal: a stranger can find a slot and join it.**

- Slot list + detail screens on mobile; SEO-indexable browse pages on web
- Join / leave a slot, waitlist behaviour, capacity and `min_size` enforcement
- Onboarding: phone OTP → profile → interests → neighbourhood → 18+ attestation
- Admin screen (web) for you to create slots without touching SQL
- Seed the board with the real sessions you're already running

**Exit criteria:** someone who is not you installs a dev build, signs up, and joins a real slot without instructions.

---

## Phase 2 · Weeks 5–6 (21 Sep – 4 Oct) — Groups & Chat

**Goal: joining a slot produces a working group conversation.**

- Firestore chat: threads, messages, read state, typing, offline queue
- Auto-create thread + group when a slot hits `min_size`
- Push notifications via FCM (needs the dev build from Week 3)
- Persistent groups — existing friend groups can form and plan their own activities
- Report + block, wired into the matching query

**Exit criteria:** a slot fills, the chat opens automatically, everyone gets a push, and the group agrees on a plan in-app instead of in WhatsApp.

---

## Phase 3 · Weeks 7–8 (5 – 18 Oct) — The AI Host

**Goal: the moat. The host converts a formed group into a met group without you.**

- Agent loop in `packages/ai` with the tool set from ARCHITECTURE §4
- Trigger 1: propose a concrete plan when a slot locks
- Trigger 2: nudge on silence · Trigger 3: handle a drop-out · Trigger 4: 12h reminder
- `plans` + `plan_votes` + `host_actions` fully wired
- Eval suite with fixture threads, running in CI
- Feature flag + `escalate_to_human` queue

**Exit criteria:** three consecutive real slots where the group meets and **you never posted in the chat.**

---

## Phase 4 · Weeks 9–10 (19 Oct – 1 Nov) — Money & Trust

**Goal: deposits, fees and scores are real.**

- Stripe card pre-auth for the $5 deposit (manual capture, cancel on check-in)
- Stripe PayNow for activity payment + $2 booking fee
- Check-in codes at the venue; attendance recording
- Wibez Score computation and display
- Booking record flow — you still book manually, the app tracks and emails confirmations
- Refund / dispute path and no-show capture policy, written down and visible to users

**Exit criteria:** a full slot runs end to end with real money: deposit held, activity paid, everyone checked in, deposits released, scores updated.

---

## Phase 5 · Weeks 11–12 (2 – 15 Nov) — Closed Beta

**Goal: 50 people, one neighbourhood, running weekly without you firefighting.**

- TestFlight + Play internal track builds
- Sentry, analytics on the three loops, a basic ops dashboard
- Safety runbook: report triage under 24h, incident escalation, suspension flow
- Privacy policy, ToS, deletion flow (App Store will require these)
- Onboard 50 beta users. Run 10+ slots per week.

**Exit criteria:** the v0.1 success metrics in PRODUCT.md §9.

---

## After the beta (do not start these early)

Second vertical (hawker dinners) → membership tier at a real price → personality matching validated against attendance data → in-app games → posts & stories → venue partnerships and rebates → Singpass (post-incorporation) → trip and birthday planners → second city.

---

## Weekly rhythm

| | |
|---|---|
| **Mon–Fri** | One 1–2 hr build task. Delivered at 8pm daily. |
| **Sat** | Run a real session. Watch what breaks. |
| **Sun** | 30 min review — update the tracker, note decisions in `docs/DECISIONS.md`, plan the week. |

## Risks, ranked

| Risk | Mitigation |
|---|---|
| **Empty slot board** | Concierge phase first; you personally guarantee supply for 12 weeks |
| **Flaking** | Deposits + Wibez Score + AI host reminders — all three, they compound |
| **A safety incident** | Public venues, 4+ groups, no 1:1, 24h report response, real human review |
| **Scope creep** (your biggest personal risk) | The deferred list in PRODUCT.md §3 is a contract with yourself. New ideas go in `docs/IDEAS.md`, not into the sprint. |
| **Burnout at week 6** | 1–2 hrs is the *cap*, not the target. A 20-minute day still counts as a day. |
| **Regulatory surprise on deposits** | Lawyer conversation before Phase 4 ships real money |
