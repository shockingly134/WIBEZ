# WIBEZ — Days 1–34 (full-time)

> Historical August/September schedule. Use the [documentation index](README.md), [architecture](ARCHITECTURE.md) and [Firebase hybrid specification](hackathon/HYBRID-INFERENCE.md) for the current implementation. The October team plans are historical too.

**Day 1 = Tue 25 Aug 2026 · Beta = Sun 27 Sep 2026.**
Three blocks a day: **AM** 4 hrs (hardest build task) · **PM** 3 hrs (second + third task) · **EVE** 1 hr (market — always).


`[B]` build · `[M]` market · `[R]` review. Saturdays run a real activity. **Sundays are half days and that is not negotiable.**

Every day's build tasks map to a sprint in `ROADMAP.md`. Prompts `P0`–`P11` live in `PROMPTS.md`.

---

## Sprint 0 · Days 1–2 — Fix the drift, then foundations

| Day | Date | Block | Task | Done when |
|---|---|---|---|---|
| **1** | Tue 25 Aug | AM | `[B]` Run **P0b** then **P1** — **delete the v1 leftovers**, then rebuild `packages/db` to the full ARCHITECTURE §3 model — all 25 tables, 13-value `activity_requests` status enum, every index, every FK. Drizzle schema + migration together | `pnpm db:migrate` applies clean to Neon |
| | | PM | `[B]` Port `transition_request()` and the guard trigger to the 13-status legal-transition table. Update `status-guard.test.ts` to cover it. **Point CI at a real `DATABASE_URL` and delete the `describe.skipIf`** | Every legal move passes, every illegal move throws |
| | | PM | `[B]` `packages/core/src/priority.ts` — pure function, the ARCHITECTURE §4 formula, unit tests over all five hard-rule overrides | Override tests pass; no DB import in the file |
| | | EVE | `[M]` **Open the Stripe account and email the lawyer today.** Then pick your one real friend group, open the WhatsApp group, create the queue spreadsheet | Stripe application submitted · lawyer emailed · group live |
| **2** | Wed 26 Aug | AM | `[B]` Run **P2** — API foundations: Neon connection, Firebase auth middleware, `/auth/register` with the **server-side 18+ gate**, `/me`, `requireAdmin`, `{ data }` / `{ error }` envelope | Age-gate and admin-gate tests pass |
| | | PM | `[B]` Finish **P1** — seed script, `pnpm db:seed --users=50`: realistic SG users, groups, requests at **every** queue status, feed posts, wibez scores | Row counts printed; requests exist in all 13 statuses |
| | | PM | `[B]` Typed API client in `packages/core`; token attached to every request. Mobile renders `/me` | Real `/me` on device |
| | | EVE | `[M]` Take request #1 from the group. Log it in `FIELD_NOTES.md` in **their exact words** | Request #1 logged |

> **Sprint 0 gate:** `pnpm typecheck && pnpm test` green before Day 3 starts. Do not carry a red build into Sprint 1.

---

## Sprint 1 · Days 3–7 — Groups, invites, chat

| Day | Date | Block | Task | Done when |
|---|---|---|---|---|
| **3** | Thu 27 Aug | AM | `[B]` **Kick off `eas build --profile development` for iOS and Android first thing** — it queues while you work. Push and Stripe do not work in Expo Go | Build queued, then installed by evening |
| | | AM | `[B]` Run **P3** — groups API: create, list, detail, members, leave, archive. Authorisation on every single route | Endpoints work against seed data; unauthorised returns 403 |
| | | PM | `[B]` Invite tokens: create, preview, accept, revoke. Expiry and max-uses enforced server-side | All four failure cases tested |
| | | EVE | `[M]` Book **activity #1 by hand**. Time yourself. Write the receipt manually | Booked; minutes-taken logged |
| **4** | Fri 28 Aug | AM | `[B]` Groups tab as home: list, group detail shell, members strip, create-group flow + immediate share-invite sheet | You create a group on device and share a link |
| | | PM | `[B]` `/join/[token]` on web. **Best-looking page in the product** — it is the growth path | A friend opens the link and sees a real preview |
| | | PM | `[B]` Onboarding: auth → profile → interests → neighbourhood | New user reaches the Groups tab |
| | | EVE | `[M]` Get one real friend to join via the link. Watch them do it. Write down every hesitation | 1 real invite accepted |
| **5** | Sat 29 Aug | AM | `[B]` Run **P4** — threads created with groups, Firestore wiring, chat screen: realtime, optimistic send, offline queue | Two devices chat live |
| | | PM | `[B]` Firestore security rules **plus rule tests**. Non-members provably denied | Rule tests pass |
| | | EVE | `[M]` **Run a real activity.** Clear the queue. Watch what breaks | Activity run; notes in `FIELD_NOTES.md` |
| **6** | Sun 30 Aug | AM | `[B]` FCM push for new messages, respecting per-group mute | Push lands on a locked device |
| | | PM | `[R]` **Half day.** Review `DECISIONS.md`, update `PROGRESS.md`, replan Sprint 1's tail | Week reviewed |
| **7** | Mon 31 Aug | AM | `[B]` Dev-only account switcher, gated on `__DEV__` **and** the env flag, **with the test proving it cannot ship** | Switch between 3 seeded users; ship-guard test passes |
| | | PM | `[B]` Sprint 1 polish: read state, group settings, mute, leave-group, archive | No dead ends in the Groups tab |
| | | EVE | `[M]` **Move the concierge group into the app.** Book activity #2 with the chat happening in WIBEZ | Group migrated |

> **Sprint 1 gate:** did they stay in the app or drift back to WhatsApp? Write down exactly why in `FIELD_NOTES.md`. That answer shapes the host's tone in Sprint 3.

---

## Sprint 2 · Days 8–12 — The queue and the console

| Day | Date | Block | Task | Done when |
|---|---|---|---|---|
| **8** | Tue 1 Sep | AM | `[B]` Run **P5** — request composer in-app, `activity_requests` writes, window voting, `request_votes`, headcount confirmation | A request goes draft → voting → queued on device |
| | | PM | `[B]` Wire `priority.ts` into every request write + the 15-min staleness cron | Scores recompute; staleness moves without an event |
| | | PM | `[B]` `apps/api/src/services/request-queue.ts` — thin typed wrapper over `transition_request()`, mapping `P0001`–`P0005` to API error codes. **No transition rules in TypeScript** | Illegal transition returns a clean API error, not a 500 |
| | | EVE | `[M]` Take 2 more requests. **Decline one honestly** and note how it felt to write — that copy becomes the host's | 2 logged, 1 declined in your own words |
| **9** | Wed 2 Sep | AM | `[B]` Run **P6** — `/admin` queue: priority-ranked, filterable by status/activity/date/group, **keyboard-navigable** | You process 10 seeded requests without touching the mouse |
| | | PM | `[B]` `/admin/requests/[id]` — group + member Wibez meters, windows, headcount and who confirmed, budget ceiling, viability checklist, host summary | Full context on one screen |
| | | EVE | `[M]` Work the real queue in the console instead of the spreadsheet | Spreadsheet retired |
| **10** | Thu 3 Sep | AM | `[B]` Console actions: **Quote · Decline · Ask for info · Hold**, each writing a real transition | All four move the row |
| | | PM | `[B]` **Admin role checked server-side on every route and every server action.** Test that routing alone never protects the console | Non-admin gets 403 on direct API call |
| | | EVE | `[M]` Book activity #3 | Booked |
| **11** | Fri 4 Sep | AM | `[B]` Status relayed back into the group thread — live request card in `/groups/[id]` | Group sees status change in real time |
| | | PM | `[B]` Hard-rule overrides end to end: `too_late` auto-decline, unresolved-report hold, `needs_booking = false` never queues, sub-50% headcount stays in voting, quote expiry | Each override demonstrable against seed data |
| | | EVE | `[M]` Recruit group #2. Onboarding starts now — it is calendar-bound, not hours-bound | Group #2 invited |
| **12** | Sat 5 Sep | AM | `[B]` Console throughput pass: batch actions, saved filters, request→quote timer visible | You clear the queue in under 15 min |
| | | PM | `[R]` **Sprint 2 gate** — a real group submits in-app, appears ranked, and you resolve it in the console. Median request→quote measured and under 12h | Recorded in `DECISIONS.md` |
| | | EVE | `[M]` **Run a real activity.** | Activity run |

---

## Sprint 3 · Days 13–17 — The AI host

| Day | Date | Block | Task | Done when |
|---|---|---|---|---|
| **13** | Sun 6 Sep | AM | `[B]` Run **P7** part 1 — agent loop in `packages/ai`, the 12 tools from ARCHITECTURE §5, `host_actions` written **before** dispatch | Host answers in a seeded thread; every action audited |
| | | PM | `[R]` **Half day.** Replan. Re-read `PRODUCT.md` §9 and confirm zero scope drift | Scope check clean |
| **14** | Mon 7 Sep | AM | `[B]` Booking-intent detection → `extract_request`. Tune against real threads from `FIELD_NOTES.md` | 8/10 fixture threads extract correctly |
| | | PM | `[B]` `open_vote` → `tally_vote` → `submit_request`, driving the ARCHITECTURE §5 state machine | A fixture thread reaches `queued` with no human |
| | | EVE | `[M]` Feed today's real chat transcripts into the fixtures | Fixtures grown |
| **15** | Tue 8 Sep | AM | `[B]` Status relay: queued · quoted · info_needed · declined · booked. **Decline copy lifted verbatim from `FIELD_NOTES.md`** | Each status posts in the group in your voice |
| | | PM | `[B]` `suggest_self_serve` — recognise no-booking-needed and **back off**. An over-eager host is worse than no host | A picnic thread never enters the queue |
| | | EVE | `[M]` Recruit groups #3 and #4 | 4 groups live |
| **16** | Wed 9 Sep | AM | `[B]` Eval suite: 10+ fixture threads in CI, **asserting on chosen actions, not wording** | Evals green in `pnpm test` |
| | | PM | `[B]` `escalate_to_human` + per-group and global feature flags, toggleable without a deploy | Host disabled for one group while live for others |
| | | EVE | `[M]` Turn the host on for your concierge group. Say nothing in the chat | Host live |
| **17** | Thu 10 Sep | AM | `[B]` Host guardrail tests: never invents a fact, never promises a booking before `bookings.status = 'confirmed'`, never pretends to be human | Three guardrail tests pass |
| | | PM | `[R]` **Sprint 3 gate** — three consecutive real requests reach the queue correctly and **you never posted in the group chat** | Recorded |
| | | EVE | `[M]` Book activity #4 — host-submitted this time | Booked |

---

## Sprint 4 · Days 18–23 — Quotes, payments, e-receipts

> **Blocked on Day 1's Stripe account and lawyer thread.** If either is outstanding on Day 17, chase it that evening.

| Day | Date | Block | Task | Done when |
|---|---|---|---|---|
| **18** | Fri 11 Sep | AM | `[B]` Run **P8** part 1 — quote builder in the console: line items, per-head split, S$2 fee, live receipt preview | A quote renders from real line items |
| | | PM | `[B]` `quotes` table wired: expiry, accept, reject, auto-expire cron | Quote expiry releases the seat and tells the group |
| | | EVE | `[M]` Recruit to 6 groups | 6 live |
| **19** | Sat 12 Sep | AM | `[B]` PayNow PaymentIntent for activity + fee. Card pre-auth (`capture_method: 'manual'`) for deposits | Test-mode payment succeeds |
| | | PM | `[B]` **Idempotent Stripe webhooks.** Replay the same event 5× and assert nothing double-captures | Replay test passes |
| | | EVE | `[M]` **Run a real activity.** Take payment through the app for the first time | Real money moved |
| **20** | Sun 13 Sep | AM | `[B]` E-receipt generation — ARCHITECTURE §6 prose/numbers split. Model receives pre-formatted strings and writes around them | Receipt renders |
| | | PM | `[R]` **Half day.** Review. Update `PROGRESS.md` | Reviewed |
| **21** | Mon 14 Sep | AM | `[B]` **The validation gate**: every currency figure in generated prose must appear verbatim in the SQL-computed set or the receipt is rejected and regenerated. Ship the test with the feature | Gate rejects a deliberately hallucinated figure |
| | | PM | `[B]` Receipts immutable once issued; a correction is a new receipt referencing the old | Immutability test passes |
| | | EVE | `[M]` Book activity #5 fully in-app | Booked in-app |
| **22** | Tue 15 Sep | AM | `[B]` `bookings` record, vendor ref, confirmation emailed to every member and posted in the thread | Every member gets the receipt |
| | | PM | `[B]` `/admin/bookings` ledger and `/admin/receipts` with resend | Both usable |
| | | EVE | `[M]` Recruit to 10 groups | 10 live |
| **23** | Wed 16 Sep | AM | `[B]` Money hardening: refunds, cancellation, partial capture release, failed-payment recovery | Each path tested |
| | | PM | `[R]` **Sprint 4 gate** — a full request runs end to end on real money, then a webhook replay changes nothing | Recorded |
| | | EVE | `[M]` Log everything the real receipt needed that you had not planned for | `FIELD_NOTES.md` updated |

---

## Sprint 5 · Days 24–28 — Feed, profiles, Wibez meter

| Day | Date | Block | Task | Done when |
|---|---|---|---|---|
| **24** | Thu 17 Sep | AM | `[B]` Run **P9** — feed: recap and open-event posts, media upload, likes, comments | Post → appears in feed |
| | | PM | `[B]` Open events that fill convert into a group | A filled event becomes a real group |
| | | EVE | `[M]` Get every active group to post one recap | Feed has real content |
| **25** | Fri 18 Sep | AM | `[B]` Server-rendered feed pages on web with OpenGraph — **this is your organic reach** | A shared link previews correctly on WhatsApp |
| | | PM | `[B]` Run **P10** part 1 — attendance recording → Wibez meter computation and display | Meter moves after an activity |
| | | EVE | `[M]` Share a recap outside the app. Track whether anyone lands | Shared; landings measured |
| **26** | Sat 19 Sep | AM | `[B]` **Feed the meter into `priority.ts` reliability** and confirm rankings actually move | A reliable group outranks a flaky one on identical requests |
| | | PM | `[B]` Profile: meter, activity history, groups | Profile renders real data |
| | | EVE | `[M]` **Run a real activity.** Record attendance in-app | Attendance recorded |
| **27** | Sun 20 Sep | AM | `[B]` Settings: notifications, privacy, blocked users, data export, delete account | All five screens work |
| | | PM | `[R]` **Half day.** Review, replan the final sprint | Reviewed |
| **28** | Mon 21 Sep | AM | `[B]` **Soft-delete users and posts. Attendance rows survive deletion** — they feed other people's meters | Delete-account test proves attendance persists |
| | | PM | `[R]` **Sprint 5 gate** — a post shared outside the app brings someone in who joins a group | Recorded |
| | | EVE | `[M]` Recruit to 15 groups | 15 live |

---

## Sprint 6 · Days 29–34 — Safety, then ship

| Day | Date | Block | Task | Done when |
|---|---|---|---|---|
| **29** | Tue 22 Sep | AM | `[B]` Run **P11** *safety half only* — report and block, end to end. Blocks enforced everywhere — feed, groups, invites | Blocked user is invisible, provably |
| | | PM | `[B]` `/admin/reports` triage with a **24h SLA** and a visible timer | Triage queue works |
| | | EVE | `[M]` Recruit to 18 groups | 18 live |
| **30** | Wed 23 Sep | AM | `[B]` **Verify server-side 18+ enforcement end to end, including the dev path.** Then wire mandatory phone verification — cheap now, required before v0.2 matchmaking | Under-18 registration provably impossible |
| | | PM | `[B]` Sentry, analytics on the request funnel, ops dashboard | Funnel visible: request → quote → paid → attended |
| | | EVE | `[M]` Work the queue | Queue clear |
| **31** | Thu 24 Sep | AM | `[B]` Privacy policy, ToS, deletion flow. **The App Store rejects without these** | All three published |
| | | PM | `[B]` TestFlight + Play internal track submission | Submitted |
| | | EVE | `[M]` Recruit to 20 groups | **20 live** |
| **32** | Fri 25 Sep | AM | `[B]` Safety runbook + an on-call plan that is realistically just you | Runbook written |
| | | PM | `[B]` Whatever TestFlight review kicked back. Buffer day — you will need it | Build accepted |
| | | EVE | `[M]` Work the queue | Clear |
| **33** | Sat 26 Sep | AM | `[B]` Load and soak: 50 seeded groups, the priority cron under load, webhook replay storm | No degradation |
| | | PM | `[M]` **Run a real activity.** Full flow, real money, real receipt, real attendance | Clean run |
| | | EVE | `[M]` Onboard the last groups | Beta cohort complete |
| **34** | Sun 27 Sep | AM | `[R]` **Beta gate** — measure against `PRODUCT.md` §10: 20+ groups · 10+ requests/week · median request→quote under 12h · ≥85% quoted→booked · zero safety incidents | Recorded in `DECISIONS.md` |
| | | PM | | **Ship.** | Closed beta live |

---

## If you fall behind

Cut in this order, and only in this order:

1. **Feed polish** (Sprint 5) — the meter matters, the media upload does not
2. **Console throughput extras** — batch actions and saved filters are nice, the ranked list is not
3. **Sprint 5 entirely** — push feed and meter to v0.2, ship the beta on groups + queue + host + money

**Never cut:** the schema (Sprint 0), the 18+ gate, report/block, the receipt validation gate, or webhook idempotency. Those are the four places where cutting corners costs real money or real people.

**Never cut the evening market hour.** A group that stops asking you for bookings is far harder to restart than a week of code. Full-time coding does not accelerate the calendar.
