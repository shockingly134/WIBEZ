# WIBEZ — Days 1–30

**Day 1 = Mon 24 Aug 2026.** One task per day, sized for 1–2 hours. `[B]` = build, `[M]` = market.
Saturdays are for running a real session. Sundays are a 30-minute review.

A 20-minute day still counts as a day. Momentum beats intensity.

---

## Week 1 · 24–30 Aug — Set up the ground

| Day | Date | Task | Done when |
|---|---|---|---|
| **1** | Mon 24 Aug | `[B]` Run prompt **P0** — scaffold the monorepo. Create the GitHub repo, push. | `pnpm install` and `pnpm typecheck` pass; first commit pushed |
| **2** | Tue 25 Aug | `[B]` Accounts + secrets: Neon Postgres, Firebase project (`wibez-dev`), Stripe test account, Anthropic API key. Fill `.env`, confirm `.env.example` matches. | API connects to Neon; `/health` returns 200 locally |
| **3** | Wed 26 Aug | `[M]` Write the recruitment post. Pick **one neighbourhood** and one weekly badminton slot. Post to 3 places (uni chats, r/singapore, your own contacts). | 3 posts live, a WhatsApp group created |
| **4** | Thu 27 Aug | `[B]` Run prompt **P1** — full Drizzle schema + Singapore seed data. | Migration applied, seed runs, row counts shown |
| **5** | Fri 28 Aug | `[M]` Book a real court for Saturday. Collect $5 deposits by PayNow manually. Confirm 4–8 people. | Court booked, deposits in, group confirmed |
| **6** | Sat 29 Aug | `[M]` **Session #1.** Play. Then write down every question people asked and every logistics friction you hit. | Session ran; notes in `docs/FIELD_NOTES.md` |
| **7** | Sun 30 Aug | Review. Update the tracker. Log any decisions in `docs/DECISIONS.md`. | Week 1 reviewed, Week 2 planned |

## Week 2 · 31 Aug – 6 Sep — Auth + Session #2

| Day | Date | Task | Done when |
|---|---|---|---|
| **8** | Mon 31 Aug | `[B]` Run prompt **P2** part 1 — API auth middleware, Firebase Admin, `/auth/register` with the server-side 18+ gate, `/me`. | Age-gate tests pass |
| **9** | Tue 1 Sep | `[B]` Run **P2** part 2 — mobile phone OTP + onboarding screens against the Firebase emulator. | You log in on your own phone |
| **10** | Wed 2 Sep | `[B]` Typed API client in `packages/core`; token attached to every request. | Mobile calls `/me` and renders your name |
| **11** | Thu 3 Sep | `[M]` Recruit for session #2. Aim for 2 new faces plus returners from #1. | 6+ confirmed |
| **12** | Fri 4 Sep | `[B]` Design pass: pick the palette, type scale and spacing; put them in `packages/ui`. Don't gold-plate — 90 minutes, then stop. | Tokens committed, used on one screen |
| **13** | Sat 5 Sep | `[M]` **Session #2.** Note specifically: who flaked, and what excuse they gave. | Session ran; flake reasons logged |
| **14** | Sun 6 Sep | Review + **Phase 0 gate**: 2 sessions run. Are people coming back? | Go / no-go recorded in `DECISIONS.md` |

## Week 3 · 7–13 Sep — The slot board

| Day | Date | Task | Done when |
|---|---|---|---|
| **15** | Mon 7 Sep | `[B]` Run prompt **P3** part 1 — `GET /slots` with filters, ranking and block exclusion; `GET /slots/:id`. | Endpoints return seeded slots correctly |
| **16** | Tue 8 Sep | `[B]` Run **P3** part 2 — the `slot-membership` service. Join, leave, waitlist, auto-lock at `min_size`. **Write the concurrency test.** | Race-condition test passes |
| **17** | Wed 9 Sep | `[B]` Mobile Discover screen — filterable slot list with real data. | Slots render on your phone from the API |
| **18** | Thu 10 Sep | `[B]` Slot detail screen + join/leave with optimistic UI and rollback. | You join a seeded slot from the app |
| **19** | Fri 11 Sep | `[B]` Web `/slots` and `/slots/[id]`, server-rendered with OpenGraph tags. | A shared link previews properly in WhatsApp |
| **20** | Sat 12 Sep | `[M]` **Session #3** — and put this one on the app. Create the real slot in your admin/seed and have 2 people join through it. | 2 real joins through the app |
| **21** | Sun 13 Sep | Review. Fix whatever those 2 people got confused by. | Top 3 confusions fixed or ticketed |

## Week 4 · 14–20 Sep — Dev build + chat foundations

| Day | Date | Task | Done when |
|---|---|---|---|
| **22** | Mon 14 Sep | `[B]` `eas build --profile development` for iOS and Android. Do this now — Stripe and push don't work in Expo Go. | Dev build installed on your phone |
| **23** | Tue 15 Sep | `[B]` Web admin screen: create and edit slots without SQL. | You create a real slot from the browser |
| **24** | Wed 16 Sep | `[B]` Run prompt **P4** part 1 — Firestore threads, auto-create group + thread when a slot locks. | Locking a slot creates a thread |
| **25** | Thu 17 Sep | `[B]` Run **P4** part 2 — the chat screen: realtime messages, optimistic send, offline queue. | Two devices chat in realtime |
| **26** | Fri 18 Sep | `[B]` Firestore security rules + rule tests. Only confirmed members read or write. | A non-member is provably denied |
| **27** | Sat 19 Sep | `[M]` **Session #4** — run the coordination in the WIBEZ chat instead of WhatsApp. | Group coordinated in-app |
| **28** | Sun 20 Sep | Review. Did in-app chat hold up, or did they drift back to WhatsApp? Write down why. | Answer recorded in `FIELD_NOTES.md` |

## Week 5 · 21–22 Sep — Push, then into Phase 2 proper

| Day | Date | Task | Done when |
|---|---|---|---|
| **29** | Mon 21 Sep | `[B]` FCM push via `expo-notifications` — new message and slot-locked notifications. | Push arrives on a locked device |
| **30** | Tue 22 Sep | `[B]` Chats tab: thread list, last message, unread counts. **Then re-read `docs/PRODUCT.md` §3** and confirm you haven't started building anything on the deferred list. | Chats tab works; scope check passed |

---

**Day 31 onward** continues into Phase 2/3 of `ROADMAP.md`. The daily 8pm task will keep generating these — you don't need to plan them now.

## If you fall behind

Don't reschedule everything. Drop the *build* day and keep the *market* day. Code debt is recoverable; a badminton group that stops meeting is not.
