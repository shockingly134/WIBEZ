# WIBEZ main application: feature audit and update plan

Audit target: `/Users/shananth/LTA/WIBEZ`. This report does not describe the separate scaffold at `/Users/shananth/Documents/WIBEZ`.

## Result and limits

The application has substantial group, request, booking, finance and community functionality. Its core AI host and production chat transport are not implemented. It is not ready for an unrestricted beta with all advertised features enabled.

Executed: **769 existing tests passed**, **7 of 7 TypeScript packages passed**, migrations applied successfully to a fresh database, and Expo exported **iOS, Android and web bundles** successfully. The mobile test suite contains 43 animation structure tests, not functional screen tests. The AI suite reports success with **no tests**. Bundling is not a native-device runtime test.

Additional bounded probes: **31 cases**, **20 failed expectations**, **11 passed**. Some failures evaluate newly approved behaviour or a still-pending policy rather than the previous implementation contract; those are labelled. These are local race/fault/privacy probes, not a production load-capacity benchmark. Failure injection touched only a disposable database. An early probe fixture lacked required quote columns; that was corrected in the harness and is not an app defect.

Inventoried **32 feature families** and **114 directly declared HTTP handlers**, including handlers registered with named callback functions. The CSV records router-relative paths and mount prefixes. There are **200 tailored follow-up stress scenarios**. An inventory row or green aggregate suite does not mean every endpoint/device/failure combination has passed.

No feature fixes were applied during this audit. The previous startup action added the missing Babel preset and restored locked dependencies; those package changes remain. Your normal app servers remain separate from the audit fixture servers. No configured app database was used for these test mutations, and outbound email/model/payment providers were disabled.

## Confirmed intended beta behaviour

1. Group chat and activity planning are the primary experience.
2. Existing booking, payments, expenses and other extra surfaces should remain visible. Their defects must be fixed and their incomplete capabilities honestly labelled; do not silently hide them.
3. Existing users sign in with email and password. New registration verifies email with an OTP and sets a password. Password recovery uses OTP.
4. Remove date-of-birth collection and the age gate for this beta. This supersedes earlier 18+ planning; existing schema/API/matching assumptions need explicit migration and review before implementation.
5. AI runs when a member types `/plan` or presses an AI button, using recent relevant conversation with disclosed access. It first produces an editable draft.
6. Plans include activity, place, Singapore date/time, estimated cost, member votes and confirmed attendees. Only explicit yes votes count; an organiser finalises.
7. Groups have one owner, ownership transfer and group admins, with member management. Owner handover is necessary before leaving an active group.
8. Blocking prevents new direct contact/invites and hides blocked content; shared-group membership must be explained and necessary finance records retained.
9. Open-event capacity includes its host. Attendees may withdraw. Host controls conversion to a group.
10. Settlement claims remain pending until the payee confirms. Cancelled settlements remain terminal; cancellation cannot erase a confirmed payment.
11. Singapore-only market: SGD, PayNow and Asia/Singapore time. Native iOS/Android remain the requested deployment platforms.
12. AI asks for missing constraints and offers sourced venue/cost suggestions. Material changes after approval reopen voting for the affected plan.
13. Platform-admin access requires a recorded reason; admins cannot impersonate members. Archive blocks new chat, voting and plans, while allowing existing debts to be settled.
14. Matchmaking remains visible but explicitly unavailable until verification and safety prerequisites pass.
15. Export downloads/shares a complete file. Deletion erases personal data while retaining only explained records necessary for other members.
16. Each group can have multiple concurrent plans in the same shared chat. Each plan has an independent ID, draft/version, dates, votes, attendees, status, organiser and related booking/payment records. Updating, confirming or cancelling one plan must not alter another.

Q16–Q19 are confirmed: AI asks for missing details; material plan changes reopen voting; platform-admin access requires a recorded reason and cannot impersonate members; archived groups reject new chat/votes/plans while existing debts may be settled; matchmaking stays visibly unavailable until prerequisites pass; export delivers a complete file and deletion minimises retained personal data. Multiple concurrent plans in one shared group chat are also required. Q20–Q21 are also confirmed: explicit Create new / Update existing choice with a plan picker; the plan creator organises it and may transfer that role independently of group ownership. Additional decisions such as password/session migration, invite rejoin roles, voting ties and post-conversion withdrawals follow those answers. Do not implement inferred answers before the design is confirmed.

## Feature-by-feature inventory

| Feature | Existing implementation | Required update / missing work | Lead |
|---|---|---|---|
| Sign-in and registration | Email OTP request/verify, signup ticket, profile registration, server age gate | Email/password login, OTP-verified registration with password, OTP password recovery, remove DOB/age gate for beta | Naresh |
| Session lifecycle | Database sessions, bearer token/cookie, logout and revocation, dev switcher | Password-era session migration, secure persistence verification on devices | Naresh |
| Group lifecycle | Create/list/detail/edit/archive/leave, member count, mute API | Atomic creation, owner transfer, promotions/removal, explicit archive rules | Naresh |
| Invites and app handoff | Preview/create/revoke/accept, expiry and max uses; share URL | Mobile join route, preserve invite through sign-in, configurable domain, blocked join policy | Shan |
| Chat home and search | Unread counts, last-message previews, filters, live plan preview | Tombstone-safe preview, focus refresh, account-switch refresh | Shan |
| Chat text and transport | API polling transport, optimistic send, text/URL attachment backend, history | Production transport, offline retry, stable message identity, real upload | Naresh |
| Chat edits and deletion | Own edit window, delete tombstones, reply context | Refresh other participants, remove mentions, deleted body absent everywhere | Naresh |
| Replies/reactions/pins/mentions/typing | Reaction toggle, reply, mention metadata, pins, typing TTL | Mention picker, accurate remote updates, pin navigation and scroll stability | Shan |
| Manual activity draft | Activity selection, four weekend choices, headcount/budget, booking switch | Arbitrary Singapore date/time, venue/notes, draft edit/cancel, retry-safe creation | Shan |
| Voting and final plan | In/maybe/out votes, window preferences API, submit/decide, pending voters | Explicit yes attendees, date-vote UI/tallies, organiser finalisation and change policy | Naresh |
| Commitment and reminders | Pending-voter list, recorded nudges, rebook, meter streaks | Actual notification delivery, consent/cooldown, no silent-member opt-in | Satwik |
| Request queue and priority | 13-status DB machine, request overrides, queue summary/ranking | Stable transactional writes, explicit cancellation authority | Naresh |
| Admin quote/requote/accept | Line-item quote totals, chosen window, expiry, acceptance | Deadline check at acceptance, atomic status/quote writes | Goks |
| Booking and attendance | Manual booked record, attendance batch, bundles and admin detail | Provider integration absent; correction policy and first-meet completion rules | Naresh |
| WIBEZ PayNow payment tracking | QR payload, reference, claimed payment, manual admin verify | Automatic reconciliation absent; screen refresh; correct pending/confirmed meanings | Naresh |
| Expense creation and allocation | Equal/exact/percent/shares/adjustment/itemised backend; five UI modes | Strict amount parsing, zero share semantics, payer consent decision | Goks |
| Expense correction and void | Immutable expense shares, revision/supersedes and void API | One atomic replacement with unique predecessor, correction UI | Goks |
| Balances and debt simplification | Net balances, pairwise/simplified transfers, blocked-pair constraints | Confirmed-only settled balance with pending shown separately; focus refresh | Goks |
| Peer settlement lifecycle | Claim/confirm/dispute/cancel, optional idempotency, PayNow/cash | Valid stable UI key, compare-and-set state machine, terminal cancellation | Goks |
| Payout proxy and privacy | Consent to share PayNow number, QR, removal, blocked/matched restrictions | Mutations need user-visible errors; consent withdrawal refresh | Shan |
| Recaps and public feed | Create/read/delete posts, media URLs, list/detail, metadata | Strict group visibility, real media upload, pagination UI, deployment feed identity | Naresh |
| Open events and conversion | Capacity-locked joined interest, withdrawal API, host conversion API | Capacity includes host UI, withdrawal UI, host conversion UI and atomic conversion | Naresh |
| Discover search | Debounced group/people/request/post search | Ignore stale responses, actual person navigation, open-event filter | Shan |
| Matchmaking | Quiz, opt-in pool, eligibility checks, admin dry-run/run, explanations | Phone verification UI, safety controls, lock run, group owner policy | Satwik |
| Profile, score and theme | Profile edit, attendance score/band/streak, appearance modes | Avatar upload, refresh after editing, public-person screen | Shan |
| Reports and blocks | Report/create/list, block/unblock, symmetric feed filtering, admin triage | Mobile report/block entry points, shared-chat hiding and invite prevention | Naresh |
| Export and account deletion | JSON export of six sections, soft delete, outstanding balance/ownership guards | Download/share complete export, minimal personal-data retention, immediate session clear | Goks |
| Admin web operations | Queue/quote, groups/users detail, reports/resolve, bookings, receipts list | Recorded access reason, no member impersonation, UI/device coverage | Naresh |
| Cron and operational integrity | 15-minute in-process cron, advisory lock, expiry, rescore, ledger checks | Durable scheduling, transactional expiry and recoverable failure | Satwik |
| AI planning host | Host toggle persisted; AI package version constant only | /plan and button, recent disclosed context, editable draft, venue evidence, Nemotron/Nebius, evaluation | Satwik |
| Receipts | Schema, immutable data design, core prose-number gate, admin listing | No generation/issuance/in-app display pipeline; no host action/audit pipeline | Satwik |
| Platforms and accessibility | Expo web/iOS/Android bundles, Next web, native-oriented screens | Device runtime evidence, SDK dependency alignment, web confirmation parity | Satwik |

## Reproduced failures

| Probe | Expected result | Actual result |
|---|---|---|
| S01 | Outsider cannot read a group-only post | {"status": 200, "caption": "Private audit caption"} |
| S02 | Outsider cannot comment on a private post | {"status": 201} |
| S03 | Deleted content absent from home preview | {"preview": "Deleted secret audit body"} |
| S04 | Removing mention clears metadata | {"mentions": ["061956dc-a9f7-4eda-a8a5-c0345572b960"]} |
| S10 | One conversion creates one group | {"created": 8, "statuses": [201, 201, 201, 201, 201, 201, 201, 201]} |
| S11 | Only one expense correction survives | {"created": 8, "statuses": [201, 201, 201, 201, 201, 201, 201, 201]} |
| S14 | Confirm and cancel cannot both succeed on same state | {"bothSucceeded": 20, "trials": 20, "finalStates": ["cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled", "cancelled"]} |
| S15 | Cancelled settlement remains terminal (policy assumption) | {"dispute": 200, "confirm": 200, "status": "confirmed"} |
| S16 | Past-deadline quote cannot be accepted | {"status": 200, "requestStatus": "accepted"} |
| S17 | Email OTP burst respects email quota | {"success": 20, "limited": 0} |
| S18 | Concurrent first acceptance has no server errors | {"statuses": [201, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500]} |
| S19 | Export includes messages written by user | {"keys": ["exported_at", "user", "groups", "requests", "attendance", "payments"]} |
| S21 | Mobile-generated settlement key accepted | {"keyLength": 91, "status": 400, "error": "invalid_body"} |
| S22 | Blocked outsider cannot join group with blocker (new intended rule) | {"status": 201} |
| S23 | Equal-time messages not skipped by paging | {"tiedOnPage1": 5, "tiedOnPage2": 0} |
| S24 | Archive blocks new live activity (policy pending) | {"status": 200} |
| S25 | Nonmember admin read bypass does not allow chat writing (policy pending) | {"status": 201} |
| S26 | Failed group creation rolls back whole group | {"status": 500, "orphanGroups": 1} |
| S30 | Organiser cannot invent attendees without yes votes (new approved rule) | {"before": 0, "after": 5, "status": 200} |
| S31 | Post detail supplies the declared client display contract | {"status": 200, "missing": ["author_name", "author_avatar", "group_name", "like_count", "liked_by_me"]} |

Browser evidence adds three actual UI failures: cross-member edits remain stale after polling, negative expense input becomes a positive charge, and event detail crashes because the API omits the author name expected by the Avatar component. Source review identified additional gaps and candidates; see BUG-REGISTER.csv. Its evidence column distinguishes executed reproduction from source review and intended-behaviour changes.

Useful passing controls: unauthorized callers cannot list groups, outsiders cannot read private group chat, members cannot use admin APIs, invalid UUIDs are rejected, 12 simultaneous final-seat event joins admit exactly one guest, stable settlement keys deduplicate, the last invite use admits one person, already-member replay avoids server errors, and archived groups reject new messages. These controls do not negate the failures on adjacent paths.

## Prioritised work packages

### A. Agree the specification and make failures reviewable

- Shan owns the user journey map, every screen state, feature wording, accessible controls and the approved behaviour list.
- Naresh maps every API action to roles, prerequisites, errors, request/response schemas and idempotency expectations.
- Goks defines transaction boundaries, unique constraints, state transitions, data ownership and migration effects.
- Satwik defines test gates, isolated fixtures, native build matrix, model/provider requirements, observability and demo evidence.
- For each bug, add the exact original failing regression at the real seam before changing implementation. Record expected versus actual, role, persisted state, source and reproduction command.
- Keep design mismatch, unimplemented functionality, runtime defect, source candidate and environment limitation separate.

### B. Repair privacy, authentication and consistency blockers

1. Fix private-post reads and every associated interaction, deleted-message previews, blocked invites/content, and admin privilege boundaries.
2. Build password registration/login/recovery with OTP verification. Specify password hashing, reset rate limits, token lifetimes, enumeration-safe responses, session revocation and migration of existing OTP-only accounts.
3. Remove beta DOB/age requirements coherently across frontend, shared schemas, API and matching eligibility; do not just remove a form field that the backend still requires.
4. Make group creation, event conversion, expense revision and quote acceptance atomic, with database constraints protecting duplicates.
5. Fix OTP admission races and same-user invite races; keep final-use locks already demonstrated to work.
6. Implement a guarded settlement state machine, valid stable client idempotency keys and confirmed-only settled balances. Prevent different users/payloads from colliding on a reused key.
7. Validate full amount strings; do not normalise invalid money into a different valid charge.

### C. Complete the core group-to-plan journey

1. Add invite deep links and preserve pending acceptance through registration/login. Obtain/configure the owned domain, universal/app links and installed/uninstalled app landing behaviour.
2. Deliver a real production chat transport with membership/block rules, offline/resume behaviour, send deduplication, edit/delete/reaction events, stable paging and history merging.
3. Add `/plan` parsing and a visible AI button. Disclose context access; do not include blocked/deleted/out-of-scope messages in context. Enforce server-side membership before reading context or writing a draft.
4. Use the required NVIDIA open-source model through Nebius. Implement structured draft validation, known/unknown fields, sourced suggestions, budget boundaries, retry/cancellation and token-cost limits. No actual venue reservation occurs through a draft.
5. Present editable plan cards for multiple concurrent plans within the same chat. Provide an active-plans view and direct links to each card, with independent date/attendance votes and explicit attendee consent. Organiser confirms each plan independently; material changes reopen only that plan’s voting. Keep completed/cancelled plans in history rather than overwriting them. See `audit-main-app/MULTIPLE-PLANS.md` for the acceptance criteria and confirmed Q20–Q21 flow.
6. Implement group ownership transfer, admins, removal and consistent archived-group behaviour.
7. Fix Singapore-time construction, stale navigation caches, search races, loading/errors and reader scroll state.

### D. Stabilise all visible extra features

- Booking/admin: deadline-safe quotes, role-safe cancellation/acceptance, attendance corrections, manual reconciliation wording, and refreshed payment status.
- Expenses: validate payer/participants, expose correction controls, atomic revisions, pending/disputed/confirmed balances and departed-member access.
- Feed/events: private visibility, actual media handling, pagination, host-counted capacity, withdrawals, host conversion and duplicate protection.
- Matchmaking: explicitly show unavailable state until the selected prerequisites pass; when enabled, lock pool claims, define group ownership and verify safety/phone or chosen replacement eligibility.
- Profile/data: complete export delivery, retention inventory, immediate session clearing, avatar/public-profile gaps and visible mutation errors.
- Receipts: keep listing honest; generation is absent. If retained as an advertised capability, implement issuance, number validation and immutable revisions before claiming it works.

### E. Verification and release evidence

- Run baseline suites plus each newly failing regression on fresh migrated databases.
- Exercise each feature in STRESS-TEST-MATRIX.csv with two members, owner, group admin, platform admin, outsider, former member and deleted identity.
- Test offline, denied access, expired login, delayed responses, repeated taps, lost successful responses and reconnect for each mutation.
- Validate iOS and Android on actual simulator/device runtimes; include cold start, keyboard, background/resume, deep links, accessibility and phone network addressing.
- Use bounded concurrency first. Measure latency, errors and database state. A load-capacity test needs an agreed target user count and seeded deployment; do not claim these local probes establish capacity.
- Test production flags separately: dev accounts disabled, chat available through production implementation, public feed legitimately public, mail configured, secrets server-side and provider errors graceful.
- Demonstrate hackathon model calls and end-to-end planning with real provider evidence. AI cannot be tested end to end while its package remains a stub.
- Stop expanding tests once a feature's concrete risks and required gates have been addressed. Close bugs only with reproduction evidence and regression results.

## Deliverables and how to use them

- FEATURE-INVENTORY.csv: one row per feature family, implementation and required update.
- BUG-REGISTER.csv: 51 open findings, evidence class, priority, source, update and owner.
- API-ROUTE-INVENTORY.csv: directly declared endpoint inventory with source line and mount prefix.
- STRESS-TEST-MATRIX.csv: six tailored scenarios per family; planned scenarios are not represented as passed.
- stress-results.json: actual additional probe outcomes, including approved-policy differences.
- stress-probes.ts, extra-probes.ts, fault-probes.ts, contract-probes.ts: reproducible audit harnesses; they intentionally catch current failures and use disposable data only.
- TESTING.md: isolation and reproduction instructions. Existing suite summaries are attached without OTP mail output or credentials.

## Completion policy

This is an evidence-backed first audit and a full coverage plan, not certification that every feature works. Open interviews and device/provider checks remain explicit. Q16–Q19 are now settled; Q20–Q21 are also settled; downstream details remain explicit. No irreversible release or deployment is part of this audit. Once the behaviour tree is confirmed, implementation can proceed in the work-package order above, preserving the visible extras you requested.
