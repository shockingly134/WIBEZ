# WIBEZ — Days 1–30 (v2)

**Day 1 = Mon 24 Aug 2026.** One task per day, sized for 1–2 hours.
`[B]` build · `[M]` market · `[R]` review. Saturdays run a real activity. Sundays review.

A 20-minute day still counts as a day.

---

## Week 1 · 24–30 Aug — Scaffold + start the manual queue

| Day | Date | Task | Done when |
|---|---|---|---|
| **1** | Mon 24 Aug | `[B]` Run **P0** — scaffold the monorepo with the four-tab Groups-first app and the `/admin` section. Create the GitHub repo and push. | `pnpm install` and `pnpm typecheck` pass; pushed |
| **2** | Tue 25 Aug | `[B]` Accounts and secrets: Neon, Firebase `wibez-dev`, Stripe test, Anthropic key. Fill `.env`. | API connects to Neon; `/health` returns 200 |
| **3** | Wed 26 Aug | `[M]` Start the manual queue. Pick **one real friend group**, tell them WIBEZ will book things for them, open a WhatsApp group and a spreadsheet with the columns from `ARCHITECTURE.md` §3. | Group live, spreadsheet created, 1 request logged |
| **4** | Thu 27 Aug | `[B]` Run **P1** — the full schema. Every table, every enum, every index. | Migration applied |
| **5** | Fri 28 Aug | `[B]` Finish **P1** — the seed script with `--users=50`, requests at every queue status, feed posts. | `pnpm db:seed` runs; row counts shown |
| **6** | Sat 29 Aug | `[M]` **Book activity #1 by hand.** Quote it, collect payment by PayNow, write the receipt manually. Time yourself. | Booked; receipt sent; minutes-taken logged |
| **7** | Sun 30 Aug | `[R]` Review. What did the manual receipt need that you hadn't planned for? Log it in `DECISIONS.md`. | Week reviewed, Week 2 planned |

## Week 2 · 31 Aug – 6 Sep — Auth + many users

| Day | Date | Task | Done when |
|---|---|---|---|
| **8** | Mon 31 Aug | `[B]` Run **P2** part 1 — API auth middleware, `/auth/register` with the server-side 18+ gate, `/me`, `requireAdmin`. | Age-gate and admin-gate tests pass |
| **9** | Tue 1 Sep | `[B]` Run **P2** part 2 — mobile phone OTP plus dev email/password, onboarding screens, Firebase emulator. | You log in on your own phone |
| **10** | Wed 2 Sep | `[B]` The dev-only account switcher, gated on `__DEV__` **and** the env flag, with the test proving it can't ship. | Switch between 3 seeded users |
| **11** | Thu 3 Sep | `[B]` Typed API client in `packages/core`; token attached to every request. | Mobile renders `/me` |
| **12** | Fri 4 Sep | `[M]` Take 2 more requests from your group. Decline one honestly and note how that felt to write — it's the host's decline copy later. | 2 logged, 1 declined with a real reason |
| **13** | Sat 5 Sep | `[M]` **Book activity #2 by hand.** | Booked and receipted |
| **14** | Sun 6 Sep | `[R]` **Phase 0 gate** — is the group asking for more? Go / no-go in `DECISIONS.md`. | Recorded |

## Week 3 · 7–13 Sep — Groups and invite links

| Day | Date | Task | Done when |
|---|---|---|---|
| **15** | Mon 7 Sep | `[B]` Run **P3** part 1 — groups API: create, list, detail, members, authorisation on every route. | Endpoints work against seed data |
| **16** | Tue 8 Sep | `[B]` Run **P3** part 2 — invite tokens: create, preview, accept, revoke, expiry, max uses. Test every failure case. | All 4 failure tests pass |
| **17** | Wed 9 Sep | `[B]` Groups tab as the home screen — list, group detail shell, members strip. | Your seeded groups render on device |
| **18** | Thu 10 Sep | `[B]` Create-group flow plus the immediate share-invite sheet. | You create a group and share a link |
| **19** | Fri 11 Sep | `[B]` `/join/[token]` on web. Make it the best-looking page in the product — it's the growth path. | A friend opens the link and sees the preview |
| **20** | Sat 12 Sep | `[M]` **Book activity #3.** Then get one real friend to join a group via the link. | 1 real invite accepted |
| **21** | Sun 13 Sep | `[R]` Review. Fix whatever confused them on the join flow. | Top 3 fixed or ticketed |

## Week 4 · 14–20 Sep — Chat

| Day | Date | Task | Done when |
|---|---|---|---|
| **22** | Mon 14 Sep | `[B]` `eas build --profile development` for iOS and Android. Do it now — push and Stripe don't work in Expo Go. | Dev build on your phone |
| **23** | Tue 15 Sep | `[B]` Run **P4** part 1 — threads created with groups, Firestore wiring. | A thread exists per group |
| **24** | Wed 16 Sep | `[B]` Run **P4** part 2 — chat screen: realtime, optimistic send, offline queue. | Two devices chat live |
| **25** | Thu 17 Sep | `[B]` Firestore security rules + rule tests. Non-members provably denied. | Rule tests pass |
| **26** | Fri 18 Sep | `[B]` FCM push for new messages, respecting per-group mute. | Push lands on a locked device |
| **27** | Sat 19 Sep | `[M]` **Move the concierge group into the app.** Book activity #4 with the chat happening in WIBEZ. | Group migrated |
| **28** | Sun 20 Sep | `[R]` Did they stay in the app or drift back to WhatsApp? Write down exactly why. | Answer in `FIELD_NOTES.md` |

## Week 5 · 21–22 Sep — Into the queue

| Day | Date | Task | Done when |
|---|---|---|---|
| **29** | Mon 21 Sep | `[B]` Run **P5** part 1 — `priority.ts` as a pure function with unit tests over every hard-rule override. | All override tests pass |
| **30** | Tue 22 Sep | `[B]` Run **P5** part 2 — `request-queue.ts` state machine with the full legal-transition table tested. Then re-read `PRODUCT.md` §9 and confirm no scope drift. | Transition tests pass; scope check clean |

---

**Day 31 onward** continues into Phase 2 of `ROADMAP.md` — the admin console. The 8pm task generates these and appends them here, so you don't need to plan ahead.

## If you fall behind

Drop the build day, keep the market day. A group that stops asking you for bookings is much harder to restart than a week of code.
