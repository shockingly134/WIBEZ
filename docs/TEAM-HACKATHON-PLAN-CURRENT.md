# Historical plan

This October/Nebius/four-person plan is superseded for the 28 November Firebase
hybrid-AI submission. Use the [documentation index](README.md), [architecture](ARCHITECTURE.md) and
[hybrid inference specification](hackathon/HYBRID-INFERENCE.md) for the current
implementation. The [27 November release audit](RELEASE-READINESS-2026-11-27.md)
records owners, code, PRs, validation and blockers at that date only. The
original text below is retained as historical evidence.

# WIBEZ hackathon team plan — current main app

Updated 13 October 2026. This is the execution plan for Shan, Naresh, Goks, and Satwik. Work packages have dependency order and acceptance gates, not task dates. Only team meetings have proposed calendar dates.

The implementation lives in `/Users/shananth/LTA/WIBEZ`. The original [engineering plan](TEAM-HACKATHON-PLAN.md), [owned backlog](TEAM-TASK-BACKLOG.csv), [decision trees](TEAM-DECISION-TREES.md), [credit research](PLAN-HACKATHON-NEBIUS.md), and [main-app audit](https://github.com/shockingly134/WIBEZ/blob/feat/v2-queue-and-console/docs/MAIN-APP-AUDIT-AND-PLAN.md) supply deeper evidence. The old plan's DOB/18+ gate, email OTP screens, and Firestore chat proposal are superseded: beta has no DOB gate; registration and recovery now use Firebase email links; existing users use WIBEZ email/password; production chat currently uses the authenticated PostgreSQL API with roughly three-second polling. The latter changes still need real email and device tests.

## 1. Outcome and submission contract

**Product promise:** Existing friend groups turn a messy conversation into multiple clear activity plans. A member explicitly invokes `/plan` or taps an AI button, chooses Create new or Update existing, reviews an editable draft, and the group votes. Only explicit yes votes make attendees; each plan's organiser finalises it. One shared group chat can contain several independent plans.

**Track:** Best Apps and Agents. The [official event page](https://nebiusglobalaihackathon.devpost.com/) requires a working project running on Nebius Token Factory or Nebius AI Cloud and at least one NVIDIA open source model. The demo must show a real model call, not a scripted AI response. Nebius hosting is encouraged, not required. Submission needs a working demo URL or test build, public repository with top-level open source license and setup README, project description, feedback on used Nebius/NVIDIA tools, and public YouTube video no longer than three minutes. Explain substantial work added to the pre-existing project. Event deadline is **30 October 2026 at 10:00am PDT = 31 October at 1:00am Perth**. Confirm the submission's exact form before publishing.

**Judge journey:** Two real accounts sign in, create/join one private group, exchange messages, start two plans in the same chat, invoke the Nemotron host for one, review recent-context disclosure and sourced options, edit one draft, cast independent yes/no votes, finalise one plan, and see both plans retain their correct state. Show an unresolved price or availability as unknown. The host never claims a venue is booked.

**Scope rule:** Groups, invites, chat, AI-assisted planning, votes and attendees are the critical path. Existing booking, money, feed and matchmaking screens remain visible as Shan requested; show honest status and repair any privacy, money or crash blocker. Do not let optional extras delay the end-to-end judge journey. Public store publication is not needed to demonstrate working iOS/Android test builds.

## 2. Team ownership and working agreement

| Person | Accountable for | Frontend contribution | Backend/data/operations contribution | Reviewer |
|---|---|---|---|---|
| **Shan** | Product, user needs, UI/UX, demo narrative | Mobile navigation; group/chat/plan/vote/invite screens; design tokens; web judge path; copy; accessibility; all empty/loading/error states | API contract review from user perspective; acceptance criteria and usability evidence | Naresh for contracts; another teammate for usability |
| **Naresh** | API and integration | Typed data hooks, session/link adapters, transport and stale-response handling; pair with Shan on screens | Hono routes, authorization, session lifecycle, group and plan policy, idempotent host ingress, API errors | Goks for state integrity; Shan for payload usability |
| **Goks** | Database correctness and migrations | Review UI implications of data status, vote counts and finance meanings; provide deterministic fixtures | Postgres schema/migrations, transaction boundaries, constraints, plan versions/votes, organiser transfer, ledger and concurrency tests, backup/restore | Naresh for service integration; Shan for user-visible states |
| **Satwik** | AI, evaluation, deployment | Host status/source-card contracts, model error wording, native build and judge access support | Nebius Nemotron adapter, Tavily retrieval, LangSmith traces, host worker/retry/cost limits, evaluations, CI, environments, release operations | Naresh for trust boundary; Goks for persisted AI facts |

Each task has one lead, one reviewer, a linked user story, acceptance evidence, and a handoff. Shared `packages/core` contracts require producer and consumer review. Shan owns presentation files; Naresh owns API routes and integration hooks; Goks owns `packages/db`; Satwik owns `packages/ai` and deployment. Assign an integration owner before changing shared configuration, migrations, or lockfiles. Each person tests their work and performs one independent full user journey.

## 3. Start with user needs, stories and evidence

Recruit known Singapore friend groups. Each teammate interviews two people from at least three groups. Ask about the last real outing: who initiated it, where agreement stalled, what budget/time/location conflicts arose, which existing tools they used, and why they would or would not move planning into WIBEZ. Observe tasks before showing a prototype. Shan synthesises; everyone records contradictory evidence. Do not present eight interviews as population validation.

| Need | Core story | Observable acceptance |
|---|---|---|
| Less organiser effort | Member starts planning from chat | One explicit action creates a draft; ordinary chat makes zero AI calls |
| Private group trust | Invitee joins safely | Link survives sign-in; expired/revoked/full invite fails; outsider reads no chat |
| Comfortable chat | Friends exchange messages | Two devices converge; failed/retried sends do not duplicate; edits/deletes propagate |
| Respect limits | Members correct constraints | Budget, Singapore date/time and unknowns are editable; incompatible options are labelled |
| Trust suggestions | Member inspects venue evidence | Factual venue claim has source and checked time; availability is not invented |
| Clear agreement | Members vote per plan | Only explicit yes makes attendee; organiser finalises; silence never counts |
| Multiple outings | Group runs overlapping plans | Plan A and B have separate organiser, versions, votes, attendees, status and money association |
| Recover from failure | Member retries safely | Lost response, timeout, offline state and stale edit show recoverable status without duplicate work |

Write one story card for each state-changing action: actor, preconditions, happy path, authorization, empty/error/offline paths, concurrency/retry rule, screen state, data written, and proof. Link `need → story → task → test/observation → demo claim`. Use the old plan's US01–US32 as a catalog, but remove the old age-gate story and replace OTP-only wording with Firebase email-link registration/recovery. Record research assumptions separately from findings.

## 4. Decision tree and policies

Use [decision trees](TEAM-DECISION-TREES.md) for scope, access, invites, AI, evidence, voting and release. For each cross-person decision, write an ADR with question, options, chosen policy, impacted contract, tests and revisit trigger. Specialist owners may decide reversible details inside agreed contracts; all four review consent, privacy, finance, public claims and release policy.

Confirmed product decisions to encode in tests:

- One group has one chat and multiple concurrent plans; `/plan` offers Create new or Update existing with a picker. Different plans may have different organisers; the creator starts as organiser and can transfer the role.
- AI uses disclosed recent relevant chat only after an explicit command or button. Draft stays editable. Missing facts prompt clarification; material edits reopen voting only for affected plan.
- Only explicit yes votes count as attendees; organiser finalises. A selected plan is not a venue booking.
- One group owner may transfer ownership and promote group admins. Blocking stops new contact/invites, hides blocked content and explains shared-group limits. Archive stops new chat/plans/votes while old debt can be settled.
- Payment claims stay pending until recipient confirms; cancellation is terminal. Open-event capacity includes host, guest withdrawal is allowed, and host controls conversion. Singapore uses SGD/PayNow and Asia/Singapore display time.
- Keep extra screens visible in beta. Clearly mark any operation unavailable or unverified. Matchmaking stays unavailable until its safety prerequisites pass. Export must produce a complete file; deletion minimises personal data and explains retained obligations.

Decisions still needing explicit ADRs before dependent code: voting tie/quorum, late attendee withdrawal, transfer acceptance, post-confirmation edits, exact AI context retention, per-group cost ceiling, and whether a venue with unknown availability can be finalised as an unbooked plan. Choose the simplest reversible policy that preserves explicit consent and truthful status.

## 5. Work packages and completion gates

### WP0 — Verify actual baseline and provider access

**Shan:** Inventory screens and states; compare [feature inventory](https://github.com/shockingly134/WIBEZ/blob/feat/v2-queue-and-console/docs/audit-main-app/FEATURE-INVENTORY.csv) with the current app. **Naresh:** Confirm API/session/chat flows and code changes since the 9 October audit. **Goks:** Apply migrations to a disposable database and reconcile the bug register. **Satwik:** Redeem/check credits, confirm available Nemotron model IDs with [Nebius model listing](https://docs.tokenfactory.nebius.com/api-reference/models/list-models), run one real server-side completion using the [quickstart](https://docs.tokenfactory.nebius.com/quickstart), and check native signing/distribution accounts.

**Done:** One factual status board with Open/Partial/Fixed evidence; no stale all-Backlog status. Exact model/region/account availability recorded without secrets. One native build path proven. Old documentation is labelled superseded where appropriate.

### WP1 — Requirements, contracts and UI prototype

**Shan:** Interview guide, journey map, story/acceptance set, mobile wireframes for sign-in → invite → group chat → plan picker → AI draft → vote → final card; light/dark tokens, 44/48-point touch targets, large text and screen-reader annotations. **Naresh:** Define existing/needed API DTOs and stable error codes with fixture responses. **Goks:** ERD and invariants for per-plan identity, votes and financial association. **Satwik:** Host input/output schema, evidence fields, model failure states, measurable evaluation rubric.

**Done:** Two users can complete the prototype without coaching; every screen has loading/empty/error/pending/stale states; approved contracts support all those states. Keep paths aligned with existing `apps/mobile`, `apps/api`, `packages/core`, `packages/db` rather than inventing routes from the old scaffold plan.

### WP2 — Auth, groups, invites and chat foundation

**Shan:** Finish Firebase-link browser handoff copy, invite preview, account return path, group/role controls, responsive chat, retry indicators and accurate archived/blocked states. **Naresh:** Finish verified-link ticket integration, authenticated group/chat APIs, safe stale-response handling, member/role guards and idempotent message actions. **Goks:** Atomic group/invite writes, unique constraints, migration and concurrency checks. **Satwik:** Firebase Console configuration, HTTPS web callback/domain, iOS/Android app links and device tests; deploy monitored API/chat runtime.

**Done:** Two real accounts can register, join by invite and chat across devices. Recovery email arrives; expired link and wrong account fail safely. Removed member cannot read/write. Repeat invite/message actions do not duplicate state. Current API polling is acceptable for the demo if measured and explained; do not claim push/realtime subscription.

### WP3 — Multiple plans, voting and organiser policy

**Shan:** Active-plan index and plan cards in same chat; Create/Update picker; editable draft; Singapore date/time choice; independent vote/tally/attendee views; organiser transfer UI; deep link to correct plan; correct empty and conflict states. **Naresh:** Per-plan lifecycle, permission checks, create/update/vote/finalise/cancel routes, version preconditions, explicit attendance semantics and API integration. **Goks:** Stable plan IDs, organiser relation, immutable version/vote records, indexes and constraints; ensure quotes/expenses/payments reference intended plan. **Satwik:** Provide plan-specific AI run contract and evaluate interleaved conversations for cross-plan leakage.

**Done:** Run all eight cases in [multiple-plans specification](https://github.com/shockingly134/WIBEZ/blob/feat/v2-queue-and-console/docs/audit-main-app/MULTIPLE-PLANS.md): three overlapping plans, opposite votes, one-plan edit/revote, one-plan cancellation, concurrent AI runs, correct money association, safe retry and independent organisers. Silent members never become attendees.

### WP4 — Nemotron host and evidence

**Satwik:** Build server-only Nebius adapter with an actual NVIDIA Nemotron model; start with one model, then compare Nano/Super/Ultra only if evaluation justifies routing. Add Tavily public venue search, structured output validation, prompt-injection resistance, redacted LangSmith tracing, bounded context/calls/timeout/retry, and spend cap. **Naresh:** Authenticate stored `/plan` trigger and selected plan identity, authorise context before read and again before publish, persist run status and idempotent result. **Goks:** Store run/action/audit/evidence with durable retry identity and version checks. **Shan:** Show disclosure, working/retry/clarify states, sources, unknown availability, editable draft and explicit publish step.

**Done:** Ordinary chat causes zero model calls. One explicit trigger creates one run/result despite retry. Two simultaneous plan contexts do not mix. Model output is validated before persistence and cannot vote, invent a booking or execute unapproved external action. One live Nebius run, source lookup, trace and usage record are retained as judge evidence. Use [Nebius structured output](https://docs.tokenfactory.nebius.com/ai-models-inference/json), [Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search) and [LangSmith tracing](https://docs.langchain.com/langsmith/trace-with-openai-compatible) patterns only after checking installed SDK versions.

### WP5 — Existing extras and release blockers

**Shan:** Audit every visible extra screen for honest copy, tap/keyboard access, error feedback, refresh and safe navigation. **Naresh:** Complete open-event withdrawal/conversion and public/private feed access, admin reason logging and account-data flows. **Goks:** Finish money state/ledger corrections, export completeness, deletion retention, event conversion invariants and backup/restore. **Satwik:** Matchmaking safety gate, reliable scheduled jobs, receipt/AI claims, and operational monitoring. Every owner fixes their feature's defects listed in the [bug register](https://github.com/shockingly134/WIBEZ/blob/feat/v2-queue-and-console/docs/audit-main-app/BUG-REGISTER.csv).

**Done:** No visible screen leaks private content, crashes, silently changes money, counts nonvoters as attendees, or promises AI/booking/receipt behaviour absent from the build. Unfinished secondary actions are visibly unavailable with an explanation. Release gate may require more work than demo gate because extras remain visible.

### WP6 — Quality, evaluation and deployment

**All:** Unit tests for pure rules; integration tests for role, privacy, migrations, state transitions and concurrency; contract tests for mobile/API; two-device native journeys; offline/reconnect and lost-response retries; accessibility and small-screen checks; user observation. **Satwik:** CI, provider evaluation harness, cost/latency/error dashboard, deployment, secrets, rate limits, health checks, rollback and judge access. **Goks:** Fresh migration/seed, restore proof and data integrity. **Naresh:** Production configuration and API smoke tests. **Shan:** no-coaching usability sessions, copy/accessibility pass and demo walkthrough.

**Done:** Fresh checkout runs documented setup. Required test suites pass without hidden skips. Physical or simulator iOS and Android flows are recorded; a working judge URL/test build reaches the same backend. Evaluate ambiguous dates, conflicting budget, missing venue facts, source injection, duplicate commands and provider failure. Report sample size, valid output rate, source support, hard-constraint failures, latency and actual cost; targets are not results. No secrets, private chat transcripts or developer account switcher enter public build.

### WP7 — Submission and handover

**Shan:** Project story, English submission, 3-minute-or-shorter public YouTube demo, screenshots and user-evidence wording. **Naresh:** README setup, API architecture, demo accounts/path and reproducibility. **Goks:** ERD, migration/constraint evidence and known data limits. **Satwik:** Exact NVIDIA model and Nebius call evidence, provider usage/costs, deployment access, evaluations and operational handover. All four review final claims against live behaviour.

**Done:** Public repo has top-level license and setup README; demo/test build works for outsiders; video demonstrates actual product and actual Nebius model use; submission identifies new work since existing WIBEZ baseline; Devpost confirmation saved. Keep judge access alive after submission. Do not wait for the 31 October meeting to submit.

## 6. Credit plan and production path

Credits are separate balances, subject to actual redemption/expiry and eligible charges. Satwik owns a ledger of grant, issuance, expiry, spend and reserve. Use only real account rates, not guessed model IDs/prices.

| Credit | Use | Guard |
|---|---|---|
| $25 Nebius Token Factory | Live Nemotron implementation, evaluations and judge reserve | Cap calls/context/retries; do not assume it pays for Nebius hosting |
| $100 LangSmith | Redacted traces, dataset/evaluation and failure analysis | It does not pay Nebius inference; protect group chat content |
| $25 Tavily | Public venue evidence and freshness checks | Search public constraints, not user identities/chat; cache permitted results |
| $50 Toloka | Small synthetic/redacted human quality pilot | Obtain all-in quote, evaluate blinded cases, stop at budget |
| $50 Tendem | One bounded UX or public research deliverable | Quote/approval first; never put paid task approval in host loop |

After hackathon, test whether groups return for a second outing. Move to paid provider/hosting plans where promotional terms forbid production, budget Postgres/API/Firebase/domain/native developer accounts, and add privacy, moderation, support, backup, monitoring and store-release work. Booking/payment automation needs its own verified financial controls and unit economics. Demo success alone does not establish production readiness.

## 7. Team workflow and meeting proposals

Board states: **Ready → In progress → Review → Integrated → Accepted**. A task is Ready only with story, owner, reviewer, dependencies, contract, error cases and proof. Done means merged/integrated, tested in relevant environment, documented, reviewed by consumer and demonstrated. Limit each person to one primary in-progress slice; integrate continuously rather than four long-lived branches. Daily async update: evidence completed, current task, blocker/decision, next handoff.

Requested cadence is one weekday and Saturday night. Proposed **Tuesday and Saturday, 7:00–8:00pm Perth**; exact time awaits team agreement. These are meeting dates only, not build deadlines:

| Date | Decision and demonstration |
|---|---|
| Tue 13 Oct | Current baseline, owners, provider/account access, accepted demo contract |
| Sat 17 Oct | User needs/stories, invite/chat journey and multi-plan prototype |
| Tue 20 Oct | Plan/vote contract, model proof, integration and unresolved ADRs |
| Sat 24 Oct | Live two-user demo, usability, privacy and device defects |
| Tue 27 Oct | Independent judge walkthrough, submission materials and blocker decisions |
| Sat 31 Oct | Retrospective and judge-availability handover, after submission |

Tuesday: integrated demo, findings, decisions, handoffs. Saturday: full journey/usability, defect triage, release risks and next work. Shan chairs product; Naresh integration; Goks data; Satwik AI/operations. Rotate notes; every decision ends with owner and verification evidence.

## 8. Decision checkpoints and stop conditions

1. If no live Nemotron response or no valid account/model ID: Satwik resolves provider access before investing in AI UI. Mocked outputs support layout work only.
2. If invite/sign-in fails on device: preserve the join target through a tested browser callback and provide a working judge test build; do not claim native deep links passed.
3. If AI output lacks facts or evidence: ask clarification or mark unknown. Never convert uncertain suggestion into booking confirmation.
4. If plan version changes during AI run or vote: reject stale output/vote with a clear retry, preserving other plans.
5. If privacy, money, or authorization regression fails: block demo/public release of that path, even if its screen looks finished.
6. If provider credits end: freeze model experiments, keep judged app running with a paid/eligible fallback, and preserve measured results.
7. If an extra feature cannot meet its release gate: show an accurate unavailable state while keeping the section visible, and log its owner/follow-up.

The original 182-row CSV is useful task inventory, but every row still says Backlog. Reconcile its status and remove superseded age/Firestore/OTP tasks before treating it as a live board. The 9 October audit reported 30 fixed, 11 partial and 10 open bugs plus 805 automated tests; those numbers are historical evidence, not today's certification. Current live email delivery, Nebius calls, device runtime and end-to-end multi-plan behaviour still require proof.
