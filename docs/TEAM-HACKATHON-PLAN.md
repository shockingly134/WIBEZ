# WIBEZ four-person engineering plan

> **Current execution plan:** [TEAM-HACKATHON-PLAN-CURRENT.md](TEAM-HACKATHON-PLAN-CURRENT.md). This earlier plan contains superseded age-gate, email-OTP, Firestore-chat and implementation-status assumptions. Keep its detailed user-story catalog and task breakdown as reference; use the current plan for decisions and team handoffs.

## How to use this plan

This is the current team execution plan for Shan, Naresh, Goks, and Satwik. It replaces the dated build schedule in [PLAN-HACKATHON-NEBIUS.md](PLAN-HACKATHON-NEBIUS.md). Work has dependency order and completion gates, not task dates. Only the proposed team meeting section contains calendar dates.

Read this document for requirements, responsibilities, architecture, handoffs, and release gates. Use [TEAM-TASK-BACKLOG.csv](TEAM-TASK-BACKLOG.csv) as the importable task board and [TEAM-DECISION-TREES.md](TEAM-DECISION-TREES.md) for decisions and their consequences. Existing [group implementation patterns](PLAN-GROUPS-INVITES-CHAT.md) and [provider/credit discovery](PLAN-HACKATHON-NEBIUS.md) remain references.

The tasks below describe work to do. Current API, screens, seeds, and AI host are scaffolds; proposed endpoints, data models, tests, and performance targets are not implemented or verified.

## 1. Outcome, scope, and engineering approach

**Product promise:** WIBEZ helps an existing friend group turn conversation into a sourced activity plan and an explicit group decision. Its host speaks only when mentioned or asked. The application targets iOS and Android, using email/password sign-in for an invite-based adult beta.

**Hackathon outcome:** two real users create/join a private group, exchange messages, ask a Nemotron host for help, inspect source-supported options, vote, and see the same selected plan. A live runtime call uses NVIDIA Nemotron through Nebius Token Factory. A judge can reproduce the core flow.

**Core scope:** user research; sign-up/session/email verification/age gate; groups/members/invites; realtime text chat; explicit host requests; constraints and clarifications; Tavily venue evidence; versioned options and votes; shared selected plan; accessible states; authorization and concurrency tests; observable provider costs; working deployment; native test builds; source/docs/demo/submission.

**Conditional enhancements:** push notifications, richer search filters, polished browser judge fallback, plan export/calendar links, multiple themes, and provider routing beyond Super. These enter only after the core flow passes its gates.

**Later production/product work:** concierge booking queue, deposits/payments, receipts, public social feed, reliability scores, stranger matchmaking, automatic reservations, venue partnerships, and monetization experiments. These have a separate backlog so completeness of this plan does not imply expanding the hackathon.

Use short vertical slices and continuous integration. Write enough requirements and diagrams to let four people build independently; revise them from evidence. Avoid a long design-only phase or four disconnected demonstrations. Prove real Nebius inference and a native build early, while research and contracts proceed.

## 2. Confirmed team responsibilities

| Person | Primary responsibility | Implementation ownership | Secondary responsibility |
|---|---|---|---|
| **Shan** | Product discovery, UI/UX, frontend | Mobile/web presentation, navigation, components, design tokens, copy, accessibility | Usability research, product acceptance, demo narrative |
| **Naresh** | Backend/API and integration | Hono routes/services, identity, authorization, mobile data/hooks/session/link adapters, mirror orchestration | API contracts, end-to-end integration, operational error handling |
| **Goks** | Database and data correctness | ERD, Drizzle schema/migrations, SQL constraints, API repositories, Firestore document/rule design, fixtures | Concurrency tests, data recovery, vote/plan invariants, evaluation data preparation |
| **Satwik** | AI, evaluations, and deployment | Nemotron/Tavily adapters, prompts/tools, tracing, AI evaluation, CI/deployment/build pipelines | Host-worker operations, credits/cost evidence, technical submission |

These roles are confirmed by Shan. Every person owns tests for their changes; Satwik coordinates shared automation rather than writing everyone else's tests. Everyone interviews users, reviews PRs, and runs at least one complete journey independently.

**Accountability:** every task has exactly one lead owner and one reviewer. Contributors supply specific pieces. A task owner follows it through integration and acceptance; completing a code fragment is not completion of a feature.

### File ownership and collision rules

| Boundary | Primary editor | Required review |
|---|---|---|
| `apps/mobile/app/**`, mobile presentation components | Shan | Naresh for integration; another teammate for UX acceptance |
| `packages/ui/src/tokens/**`, web presentation/CSS | Shan | Naresh for consuming interfaces |
| Proposed `apps/mobile/src/lib/**`, `providers/**`, data/service hooks | Naresh | Shan for consumability; Satwik for native configuration |
| `apps/api/src/routes/**`, `services/**`, auth middleware | Naresh | Goks for persistence; Satwik for host integration |
| `packages/db/**`, proposed API repositories, Firestore rules | Goks | Naresh; Satwik for migration/deployment wiring |
| `packages/ai/**`, evaluation datasets/harness | Satwik | Naresh for authorization/worker boundary; Goks for data validity |
| CI, deployment and native build configuration | Satwik | Naresh; Goks for database configuration |
| `packages/core/**` | Naresh coordinates changes | Every affected producer and consumer |

The proposed paths are organization targets, not existing files. Share platform-neutral tokens and contracts. Implement native and web primitives separately unless cross-platform sharing is explicitly chosen and proven. Never import the database client into mobile/web components.

Shan owns routes; Naresh implements typed adapters and hooks. Shan can build against agreed fixtures while services are under construction. Integrate a route through a small paired/reviewed change rather than both editing it independently. Assign a temporary integration owner before changing shared package exports, root configuration, or lockfiles.

## 3. Start with users and needs

### Initial audience hypotheses

1. **Organizer:** an adult who repeatedly tries to arrange an outing with existing friends and carries most coordination work.
2. **Participant:** wants a convenient outing without reading every message; needs budget, timing, and preference to be respected.
3. **New invitee:** trusts the inviting friend but needs to understand the group and join without losing context.
4. **Judge/tester:** needs a working, explainable path without setup surprises.
5. **Operator:** needs to diagnose failures and control spend without accessing unnecessary private conversation.

These are hypotheses, not researched personas. Interview approximately eight people across at least three existing friend groups as an initial qualitative sample. Each teammate conducts two interviews. Record evidence and contradictory observations; do not represent this sample as population-level validation.

### Interview tasks and prompts

- Shan prepares a common guide, consent wording, observation template, and recruitment criteria.
- Ask about the last outing actually organized: who initiated it, what delayed agreement, how budget/time/location were decided, and what happened next.
- Ask participants to describe a failed plan, not only a successful one. With permission, discuss redacted examples without copying private chat by default.
- Observe current tools: existing messaging apps, shared notes, polls, venue search, and booking sites.
- Ask what information they need before agreeing, who gets excluded, and how they know everyone agreed.
- Test willingness to invite friends to a new app. Separate interest in AI suggestions from willingness to change chat habits.
- Show a simple prototype after learning current behaviour; watch completion before asking opinions.
- Everyone submits notes. Shan synthesizes themes, Goks separates facts/assumptions, Naresh identifies workflow constraints, Satwik identifies tasks requiring AI versus deterministic rules.

### Needs-to-feature map

| Need | Evidence to seek | Feature response | Learning measure |
|---|---|---|---|
| N1: Reduce organizer effort | Repeated reminders and fragmented decisions | Shared constraints, candidate plans, votes | Time and steps from request to selected plan |
| N2: Respect individual limits | Budget/time preferences get overlooked | Explicit hard constraints and visible conflicts | Correction count and constraint violations |
| N3: Trust venue information | Uncertain prices, stale details, missing availability | Sources, checked time, unknown labels | Unsupported claim count and user comprehension |
| N4: Join without friction | Signup/link handoff abandons invite | Minimal preview and retained invite context | Invite completion and failure reasons |
| N5: Keep ordinary chat comfortable | Users dislike interruptions or surveillance | Explicit host trigger and clear AI processing scope | Unwanted host calls and user trust feedback |
| N6: Know whether agreement exists | Silence or a poll is mistaken for consent | Versioned votes and explicit selection policy | Misunderstood agreement and stale-vote cases |
| N7: Protect private groups | Accidental exposure or removed access | Membership rules, limited preview, audited host reads | Negative access tests and revocation evidence |
| N8: Recover from failures | Offline use, timeouts, duplicate actions | Pending/retry/error states and idempotency | Successful recovery without duplicate state |

Deliver a short research report, actual journey map, prioritized problem statement, and product brief. Retain unvalidated assumptions in an assumption log. The first team gate is agreement on the problem, audience, and smallest demonstrable outcome.

## 4. User stories and acceptance criteria

Each story links to needs, task IDs in the CSV, tests, and demo evidence. Write remaining edge-case examples before moving its tasks to Ready. Story numbers are a catalog, not a priority order: US01–US24, US26–US29 and US32 primarily support the controlled core; US25 includes basic support/privacy now and stronger deletion requirements before public release; US30 is a public-beta gate; US31 records product learning. Each CSV row states its actual scope and priority.

| Story | User story | Minimum acceptance |
|---|---|---|
| US01 | As a new user, I can sign up with email/password and complete my profile. | Auth identity maps to one server user; invalid input is rejected; profile private fields are not exposed to peers. |
| US02 | As a user, I can verify email, reset password, sign in again, and sign out. | Return links work; token/session refresh is handled; sign-out clears live subscriptions and local session state. |
| US03 | As an eligible adult, I can participate after the server checks eligibility. | Missing/unverified profile and under-18 DOB fail server gates. Self-declared DOB is eligibility input, not verified identity. |
| US04 | As an invitee, I can open a link before signing in and resume joining afterwards. | Token survives auth and verification; an invalid token yields a useful state; no private content is exposed. |
| US05 | As an organizer, I can create a private group. | Group and owner membership commit atomically; repeat submission does not create duplicates. |
| US06 | As a member, I can see only my active groups. | Loading/empty/error states exist; nonmember group IDs cannot reveal detail. |
| US07 | As a member, I can see members and understand permissions. | Owner/member roles are accurate; privileged actions remain server-authorized. |
| US08 | As an organizer, I can create and share an expiring invite. | Token is random, preview is minimal, expiry/use limit are visible, and token is not logged. |
| US09 | As an organizer, I can revoke an invite. | New acceptance is rejected after revocation's transaction order; an already completed membership is handled separately. |
| US10 | As an invitee, I can accept an invite once. | Repeated acceptance consumes no extra slot; two users racing the last slot cannot both win. |
| US11 | As a member/owner, I can leave/remove members safely. | Ownerless active groups are prevented; API access fails after removal; chat revocation policy is documented and tested. |
| US12 | As a member, I can send and receive group text messages. | Two devices share ordered history; sender cannot be forged; normal messages never invoke AI. |
| US13 | As a member, I can recover from offline/failed sending. | Pending/sent/failed states are distinguishable; reconnect/retry does not duplicate message IDs. |
| US14 | As a member, I can chat without the host interrupting. | Ordinary chat creates zero host jobs/provider calls; host is clearly identified when it responds. |
| US15 | As a member, I can explicitly ask the host for planning help. | Server verifies stored trigger and member; repeated trigger returns one persisted run; status/retry are visible. |
| US16 | As a participant, I can see and correct extracted constraints. | Hard and soft preferences remain distinct; currencies use integer cents; date/time ambiguity is not guessed away. |
| US17 | As a participant, I receive a clarification when information conflicts or is missing. | Host identifies unresolved information; a new answer updates the relevant planning context. |
| US18 | As a participant, I can inspect evidence for venue claims. | Each factual venue claim links to supporting evidence; checked time and unknown availability are visible. |
| US19 | As a participant, I can compare compatible options. | Options explain tradeoffs; known hard-constraint violations are rejected or explicitly marked incompatible. |
| US20 | As a member, I can edit a draft without silently overwriting another edit. | Expected-version check rejects stale writes; material edit creates a new version; old votes stay historical. |
| US21 | As an eligible voter, I can cast or replace one vote. | Vote belongs to current version and valid option; unique constraint prevents duplicate votes; tally is shared. |
| US22 | As a group, we can see whether a plan is selected or still unresolved. | Declared policy governs quorum/ties/confirmation; uncast votes are never represented as consent; selection is not booking. |
| US23 | As a member, I can recover from host timeout, disabled host, or spending cap. | Error is actionable; retry policy is bounded; ordinary chat/manual decision remains usable. |
| US24 | As a user, I understand AI processing and data sharing. | Clear disclosure explains selected group context, provider processing, and redacted telemetry; no private chat enters public search. |
| US25 | As a user, I can access account settings, support, and deletion information. | Controls work or show an explicit support process; no fake deletion button; public-release deletion requirements are implemented before public release. |
| US26 | As a user with accessibility needs, I can complete the main journey. | Named controls, readable contrast, large text, safe areas, keyboard clearance, and screen-reader journey are verified. |
| US27 | As a judge, I can reproduce the full flow. | Working link/build, test instructions and suitable test accounts exist; public source explains required integrations. |
| US28 | As an operator, I can detect failures and stop excessive AI spend. | Redacted run logs, usage counters, alerts, limits and global/per-group flags work. |
| US29 | As an operator, I can restore data and recover interrupted work. | Fresh migration/seed and restore proof exist; mirror/host jobs retry without corrupting state. |
| US30 | As a public-beta user, I can report or block abuse. | Reporting/block semantics, moderation/support and effects on chat/host are defined and tested before open public beta. |
| US31 | As a returning group, we can plan another outing. | Research records repeat use independently from the first coached session. |
| US32 | As an operator, I can distinguish job intent, provider attempt, and saved result. | Audit records preserve sequence; duplicated external billing is possible on ambiguous failure but saved results stay idempotent. |

### Write executable examples for risky stories

**Invite race:** Given an invite has one remaining use, when two different eligible users accept concurrently, then one gains membership, one receives `INVITE_FULL`, and the usage count increases once.

**Host silence:** Given a normal stored message without an explicit host trigger, when it is delivered or a client calls the host endpoint with that ID, then no model call occurs and the API rejects invocation.

**Stale plan:** Given votes exist for version 2, when a material constraint changes to version 3, then version-2 votes are historical and cannot confirm version 3.

**Removed user:** Given a user was removed while a host run was in progress, when the worker attempts publication, then authorization is checked again and no private result is published through that user's request.

**Unsupported fact:** Given retrieval has no evidence of slot availability, when a candidate is generated, then availability is unknown and no booking/availability claim is asserted.

## 5. Requirements beyond features

| Requirement | Task owner | Verification target |
|---|---|---|
| Security | Naresh; Goks reviews rules | Unauthenticated/nonmember/forged-sender/admin bypass cases fail through API and Firestore tests. |
| Data integrity | Goks | Unique membership/vote/run keys; atomic invite consumption; expected-version conflicts; fresh migration proof. |
| Privacy | Shan disclosure; Naresh enforcement | DOB/email/credentials/private chat excluded from preview, peer DTOs, public search, and unapproved evaluation exports. |
| Reliability | Naresh and Satwik | Recover process crash, bounded provider retry, duplicate delivery, and mirror replay; saved result remains unique. |
| Accessibility | Shan | Core journey on VoiceOver/TalkBack and large text; platform touch targets; chosen theme contrast; no color-only state. |
| Performance | Satwik measures; Naresh/Shan fix | Record API p50/p95 and host end-to-end latency; show immediate local pending feedback. Set service targets after baseline measurement. |
| Cost | Satwik | Per-run/search budgets, bounded output/context, hard global cap, alerts, and real measured costs. |
| Maintainability | Each owner | Typed boundaries, small services, reviewed contracts, reproducible setup, documented dependencies. |
| Operability | Satwik; Goks for data | Health/readiness, provider-error metrics, build IDs, logs, rollback and restore procedures. |
| Compatibility | Satwik and Shan | Supported iOS/Android devices, cold start, invite handoff, keyboard and safe areas are verified. |
| Evidence | Shan and Satwik | Traceable user findings, declared evaluation sample, real demo, limitations and accurate claims. |

Quality targets in this plan are proposed gates, not achieved results. Record test environment and sample size. Do not add performance promises based on provider marketing.

## 6. Feature ownership across frontend and backend

| Feature | Lead owner | Frontend | API / integration | Data / rules | AI / operations |
|---|---|---|---|---|---|
| Research, product brief, stories | Shan | Shan | Naresh workflow review | Goks evidence structure | Satwik AI feasibility |
| Design system and navigation | Shan | Shan | Naresh hook contracts | Goks DTO review | Satwik build compatibility |
| Signup/session/eligibility | Naresh | Shan forms | Naresh | Goks user schema | Satwik native/CI config |
| Groups/members/settings | Naresh | Shan screens | Naresh | Goks constraints/repositories | Satwik integration CI |
| Invite lifecycle | Goks | Shan preview/share | Naresh auth/link/accept routes | Goks atomic transaction/tests | Satwik domain deployment |
| Realtime chat | Naresh | Shan thread/composer | Naresh native listeners/hooks | Goks Firestore rules/mirror model | Satwik emulator CI |
| Host jobs and status | Satwik | Shan host UX | Naresh authorized ingress/worker boundary | Goks job/action/outbox persistence | Satwik provider/worker logic |
| Constraints/clarification | Satwik | Shan editable summary | Naresh state endpoints | Goks revisions | Satwik extraction/validation |
| Search and evidence | Satwik | Shan source/option cards | Naresh safe orchestration | Goks evidence persistence | Satwik Tavily/tools |
| Plan edits/votes/selection | Goks | Shan comparison/tally | Naresh policy and endpoints | Goks versions/transactions | Satwik candidate schema/evals |
| Quality/usability/privacy | Shan coordinates acceptance | Shan | Naresh feature tests | Goks concurrency/rules tests | Satwik harness and AI evaluation |
| Deployment/recovery | Satwik | Shan install/judge walkthrough | Naresh API/mirror operations | Goks migration/backup proof | Satwik CI/release/budget |
| Submission/demo | Shan | Shan script/visuals | Naresh judge path/setup | Goks data/architecture evidence | Satwik model/cost/eval evidence |

Cross-cutting coordination is shared; the CSV specifies the lead for each concrete deliverable. Review the owner load when importing it, then split oversized tasks without losing acceptance checks.

## 7. Architecture and contracts before parallel code

```mermaid
flowchart LR
  M[Expo iOS and Android] -->|verified identity and API DTOs| A[Hono API]
  M -->|member rules| F[Firestore messages]
  A --> P[Postgres domain state]
  A --> Q[Durable jobs and outbox]
  Q --> W[API worker]
  W --> N[Nemotron on Nebius]
  W --> T[Tavily public evidence]
  W --> L[Redacted LangSmith traces]
  W -->|validated plan and reply intent| P
  W -->|idempotent host message| F
  A -->|versioned membership mirror| F
```

The worker is part of the API backend deployment and uses its repositories. It is not a client or a second ungoverned database access path. Postgres/Firestore have no shared transaction. Prefer a durable outbox and reconciliation over pretending two-store writes are atomic.

### Data model tasks for Goks

Design the ERD and lifecycle for:

- **Users:** stable UUID, unique Firebase UID, display name, restricted DOB/eligibility data, lifecycle state. Avoid putting private profile fields in public DTOs.
- **Groups and membership:** owner, active/archive state, unique member key, role, membership generation/version, join/leave status. Define last-owner behaviour.
- **Invites:** token digest, group, expiry, max uses/current uses, revoked state, creator. Acceptance and membership/outbox update occur in one transaction.
- **Plans and immutable versions:** stable plan header, current version, constraint snapshot, candidate options, participant/voter snapshot, host run reference and status.
- **Evidence:** source URL, supported claim/excerpt, checked time, canonical relation to an option/version. A source link alone is not proof of every claim.
- **Votes:** one current choice per eligible voter per version; option must belong to that version; retained historical votes; stale-write handling.
- **Host runs/actions:** unique group/trigger key, caller, context cutoff/revision, state, attempts, leases/timeouts, intended action, validated result, provider usage/error metadata.
- **Outbox:** stable event ID, aggregate/membership version, operation, attempts, next attempt, processed status; support idempotent ordered application and dead-letter review.
- **Firestore:** group thread/message documents, server-owned membership mirror, stable message IDs, sender/type/content/timestamps and allowed fields. Clients cannot impersonate the host or change membership documents.

Remove schema/migration drift and define one migration source of truth. Current SQL RLS and privileged transition guards have static risks; do not call them tested security controls. Do not spend core effort extending deferred booking tables. Recheck whether any teammate has deployed a database before replacing an unused baseline.

### Proposed application API contracts

The following are design proposals, not currently implemented endpoints or third-party APIs. Agree exact paths and request/response fixtures in a small API specification before integration.

| Operation | Proposed route | Essential guard |
|---|---|---|
| Profile/session eligibility | `GET/PATCH /v1/me` | Verified Firebase identity; restricted fields |
| List/create group | `GET/POST /v1/groups` | Eligible user; create idempotency |
| Group details/settings | `GET/PATCH /v1/groups/:groupId` | Active membership; owner for changes |
| Members/leave/remove | Group member routes | Active membership; owner safeguards |
| Create/revoke invites | Group invite routes | Owner policy and token privacy |
| Safe invite preview | `GET /v1/invites/:token` | Minimal public DTO; no raw token logs |
| Accept invite | `POST /v1/invites/:token/accept` | Eligible identity; atomic capacity check |
| Request host | `POST /v1/groups/:groupId/host-runs` | Stored explicit trigger; membership; limits |
| Read run status | `GET /v1/groups/:groupId/host-runs/:runId` | Current membership; safe error DTO |
| Read current plan | `GET /v1/groups/:groupId/plans/current` | Current membership |
| Revise plan | Plan revision route | Expected version and editing permission |
| Cast/replace vote | Version-scoped vote route | Eligible snapshot plus current membership |
| Select a plan | Version-scoped selection route | Policy, expected version and eligible confirmer |

Use the existing `{ data }` / `{ error: { code, message } }` envelope. Define stable errors for unauthenticated/ineligible/nonmember, invalid/expired/revoked/full invite, mirror pending, stale version, invalid option, host disabled/budget exhausted, and temporary provider failure. Never expose provider stack traces or secret values.

Naresh coordinates `packages/core` contract exports. Goks maps persistence; Satwik produces validated host output; Shan verifies that the shapes express loading, unknowns, conflicts, and recovery. Create synthetic fixtures for every state. Fixtures let UI start in parallel; acceptance still requires real integration.

### Proposed product defaults to decide together

- Single replaceable vote per member; immutable plan versions.
- Snapshot active members when voting opens. Membership changes or material constraint changes mark voting stale and require explicit reopening.
- Distinguish **selected plan** from **everyone agreed**. Owner may select an option with visible tally; unanimous agreement can be shown only when all eligible members explicitly support the same option. Never infer consent from silence.
- Owner cannot leave an active group without an agreed transfer/archive action.
- Explicit Ask host action is the primary accessible trigger; mention support must use server-verifiable stored metadata. Ordinary chat remains silent.
- Grant only the chat history policy chosen for new members; host context follows the same access policy.
- API membership revocation is immediate for later API calls. Direct Firestore revocation follows the mirror policy; failed propagation and offline cached data cannot be described as immediate deletion. Choose stronger access mediation/leases if a hard bound is required.

Record these as proposals until the team accepts their ADRs. [Decision trees](TEAM-DECISION-TREES.md) explain alternatives and required tests.

## 8. Ordered work packages and completion gates

All checklist tasks are expanded into owned rows in the CSV. Work packages can overlap after their dependencies are met. Each implementation package explicitly requires copying documented patterns and checking installed versions.

### WP0 — evidence and documentation discovery

**Tasks:** audit current screens/API/schema/scripts; read official SDK examples; record existing baseline and gaps; verify account/model access and exact IDs; check developer accounts/domain; inventory secrets/grants; create task board and decision log.

**Owners:** Satwik provider/build proof; Goks persistence audit; Naresh API/auth audit; Shan UX audit.

**Copy/read:** Nebius JavaScript quickstart and model listing; Expo upgrade/Firebase guides; Hono middleware; Drizzle transactions; existing plans' Phase 0.

**Allowed patterns already discovered:** Firebase Admin `getAuth().verifyIdToken(idToken)` (choose token-revocation checks deliberately); Hono typed `createMiddleware`; Drizzle `db.transaction` and insert/returning; native Firebase Auth email/password methods and Firestore listeners after version verification; Nebius `client.chat.completions.create` and `GET /v1/models`; LangSmith `wrapOpenAI` from `langsmith/wrappers/openai`; Tavily `POST /search` with bearer auth. The provider and group plans contain exact source links and copy examples. WIBEZ endpoint proposals are separate from these verified third-party methods.

**Verify:** each discovery note includes source, actual API/pattern, local path, copy location, confidence and remaining gaps. Produce one actual completion and one native build proof as soon as setup permits.

**Guard:** documentation availability does not mean compatibility; check installed versions. No invented SDK helper or guessed model ID. Live account access remains a test, not an assumption.

### WP1 — research, requirements, and product decisions

**Tasks:** interviews, synthesis, personas as hypotheses, current/future journey, need/story map, story priorities, nonfunctional requirements, risk log, scope exclusions, acceptance examples, success measures.

**Owner:** Shan; all four collect evidence.

**Reference:** needs/stories above; `PRODUCT.md`, `FIELD_NOTES.md`, current scaffold.

**Verify:** every core story has observable acceptance; core promise is explainable by all teammates; assumptions are distinct from user evidence; scope/role decisions recorded.

**Guard:** do not equate enthusiasm with adoption or fake usage with validation. Avoid importing the broader booking roadmap into core scope.

### WP2 — UX specification and prototype

**Tasks:** information architecture; minimal navigation; auth/invite/chat/plan/vote flows; low-fidelity prototype; usability feedback; design tokens/components; screen-state matrix; content, AI disclosure, accessibility annotations; interaction and data contracts.

**Owner:** Shan; Naresh pairs on integration feasibility.

**Copy/read:** existing `packages/ui/src/tokens/*`; UI/UX skill's native checklist; [React Native accessibility](https://reactnative.dev/docs/accessibility) and [keyboard handling](https://reactnative.dev/docs/keyboardavoidingview).

**Verify:** participants complete invite and plan flows in prototype; every screen has relevant empty/loading/error/offline/pending/stale states; native controls are labelled; small-screen/large-text designs work.

**Guard:** the skill's automatic design-system searches returned web-oriented layouts. Use verified native guidance and existing branding; do not freeze its generated landing-page typography/layout as the app design. Version-labelled search examples must match the chosen Expo/RN versions.

### WP3 — architecture, contracts, runtime, and data foundation

**Tasks:** ERD; context/sequence/state diagrams; decision records; API/DTO fixtures; schema/migrations/seeds; local Auth/Firestore/Postgres environments; SDK alignment; native assets/build configuration; CI/test scripts; server-only provider adapters; environment validation.

**Owners:** Goks data; Naresh contracts/runtime integration; Satwik automation/providers; Shan fixture-driven components.

**Copy/read:** [Drizzle inserts](https://orm.drizzle.team/docs/insert), [transactions](https://orm.drizzle.team/docs/transactions), compatible standalone `drizzle-zod` with current Drizzle 0.x, [Expo upgrades](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/), [Nebius quickstart](https://docs.tokenfactory.nebius.com/quickstart).

**Verify:** fresh checkout/setup, empty-database migration/seed, typecheck and relevant tests, both native builds, one live Nemotron response, safe DTO import into mobile.

**Guard:** resolve mismatched Expo dependencies and missing asset paths. Do not silently skip required DB/emulator tests; no credentials in repo/mobile. Do not erase a deployed migration baseline.

### WP4 — identity, groups, and invites

**Tasks:** Auth/session lifecycle; verified profile and server age gate; group CRUD and permission policy; memberships; invite digest/expiry/revoke/capacity; atomic acceptance/outbox; native share; preview; link preservation; universal/app links; safe leave/remove behaviour.

**Owners:** Naresh application integration; Goks transactions/rules; Shan screens; Satwik domain/build wiring.

**Copy/read:** [Firebase Admin token verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens), [native Firebase Auth](https://rnfirebase.io/auth/usage), Hono typed middleware, Drizzle transaction patterns, existing invite-link discovery.

**Verify:** two real accounts; gated participation; last-slot race; repeat acceptance; revocation race; link cold/warm starts; removal denies API; public preview contains no private fields.

**Guard:** derive UID/actor/role from trusted token and server state. A transaction alone does not prevent capacity races: use locks/conditional updates and unique constraints. No Firebase Dynamic Links.

### WP5 — chat and membership propagation

**Tasks:** native message adapter/listeners; Firestore rules; versioned membership outbox consumer; retries/reconciliation; stable message IDs; history pagination; pending/offline/failure UI; explicit host-message permissions; listener cleanup.

**Owners:** Naresh integration, Goks rules/outbox; Shan chat UI; Satwik emulator automation.

**Copy/read:** [native Firestore usage](https://rnfirebase.io/firestore/usage), [rule conditions](https://firebase.google.com/docs/firestore/security/rules-conditions), [emulator tests](https://firebase.google.com/docs/firestore/security/test-rules-emulator).

**Verify:** two-device messaging and reconnect; failed mirror replay; old event cannot regrant removed member; forged sender/host and nonmember writes fail; unread/history policy matches specification.

**Guard:** Firestore rules cannot query Postgres. Do not claim that cross-store revocation or deletion of offline caches is instantaneous. Define and show membership-sync pending state.

### WP6 — host jobs, constraints, and source retrieval

**Tasks:** durable run ingress/claim/lease/recovery; trigger verification and idempotency; context cutoff; action audit; provider timeout/limit policy; extraction and clarifications; Tavily search/evidence; schema/constraint validation; redacted tracing; reauthorization before publication; idempotent saved plan and host reply.

**Owners:** Satwik AI/worker functions; Naresh authorized orchestration; Goks storage/jobs/outbox; Shan host/clarification states.

**Copy/read:** Nebius [function calling](https://docs.tokenfactory.nebius.com/ai-models-inference/function-calling) and [structured output](https://docs.tokenfactory.nebius.com/ai-models-inference/json); [Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search); [LangSmith provider tracing](https://docs.langchain.com/langsmith/trace-with-openai-compatible).

**Verify:** silent ordinary chat; authorized explicit request; bounded calls; missing/conflicting data prompts clarification; evidence supports claims; process crash/duplicate completion produces one persisted result; removal/stale revision blocks publication.

**Guard:** do not run a detached in-memory promise as durable work. External inference billing is not guaranteed exactly once under ambiguous failures. Retrieval text cannot become privileged instructions. Do not automatically approve paid human tasks.

### WP7 — plan versions, votes, and selection

**Tasks:** candidate comparison and manual corrections; immutable revision creation; voter snapshot; vote upsert; tally; optimistic concurrency; selection policy; stale/reopened voting; selected summary and historical state.

**Owners:** Goks invariants/transactions; Naresh policy/routes/hooks; Shan screens; Satwik schema/evaluation consistency.

**Copy/read:** Drizzle transactions and current shared schemas; team ADRs for votes, revisions, and membership changes. These are WIBEZ domain rules, not provider APIs.

**Verify:** concurrent edits and stale votes fail clearly; duplicate vote has one row; option belongs to version; no vote from ineligible/removed member; incomplete/tied votes never become unanimous; selection never becomes a booking claim.

**Guard:** no client-only quorum calculation as authority; no mutable options after votes without revision; no model votes on behalf of a person.

### WP8 — testing, user acceptance, and evaluation

**Tasks:** feature unit/integration tests; authorization/rules/concurrency cases; contract fixtures; device end-to-end journeys; accessibility; real group observation; AI adversarial/regression dataset; blind human review; model comparison; cost/latency summary; prioritized defects.

**Owners:** each feature owner; Shan acceptance; Satwik harness; Goks concurrency/evaluation data; Naresh integration recovery.

**Copy/read:** [LangSmith evaluation quickstart](https://docs.langchain.com/langsmith/evaluation-quickstart); [Toloka template](https://platform.toloka.ai/docs/cookbook/preset-project/); [Tendem guide](https://tendem.ai/blog/tendem-mcp-for-agent-builders); official native/rules test guides above.

**Verify:** report dataset size, valid-output rate, hard-constraint failures, supported claims, fabricated confirmations, and latency/cost. Proposed target: at least 95% structurally valid outputs; zero fabricated booking confirmations and unauthorized group-access cases. Have a teammate who did not implement each flow execute it.

**Guard:** no claimed metrics without results; no private chat to external reviewers without permission; no requirement for 100% line coverage or tests that merely restate low-impact implementation.

### WP9 — deployment, operations, and release readiness

**Tasks:** environments/secrets; production-like deploy; migrations/backups; worker start/health/recovery; domain/HTTPS/link association files; native signing/builds/test distribution; smoke checks; alerts/budget cap; judge access; rollback/restore/reconciliation runbooks; privacy/support copy.

**Owners:** Satwik deployment; Naresh runtime; Goks data; Shan release UX/install walkthrough.

**Copy/read:** Expo build/link docs, deployment host's current official guide, and existing provider/credit plan. Nebius-hosted API is optional; a Token Factory runtime call supplies the required inference integration.

**Verify:** clean install on iOS/Android; independent judge path; providers and usage visible; new deploy can be rolled back safely; restore has been exercised; no dev switcher/emulator host/secret in release; budget/expiry supports continued judging access.

**Guard:** avoid making full public store approval the only judge access route. Do not assume Token Factory grant funds separately billed compute or commercial production.

### WP10 — submission, handover, and retrospective

**Tasks:** license/dependency attribution; README/setup/architecture; changes from baseline; model/provider feedback; honest evidence; public short demo; submission draft; clean judge walkthrough; team review; publication confirmation; maintain accessible demo; retrospective and production backlog.

**Owners:** Shan narrative/acceptance; Satwik technical evidence/publication coordination; Naresh setup/judge flows; Goks schema/data evidence.

**Copy/read:** [official event rules](https://nebiusglobalaihackathon.devpost.com/rules) and existing submission checklist. Working test access, public source/license, English materials, and a public video under three minutes are required. The detailed cutoff/access dates remain in the earlier hackathon reference.

**Verify:** public links work; no secrets/private chats in materials; claims match tested behaviour; live runtime integrations work; concrete submission is reviewed by teammates before publishing; retain confirmation.

**Guard:** submission video cannot substitute for a working project; clearly label synthetic examples and limitations. Keep demo usable through judging, with paid fallback if grants expire.

## 9. Shan's frontend deliverables

Prepare a screen inventory with route, user story, component list, data/hook contract, permission, and states:

1. Welcome/sign-in/sign-up/profile DOB/email verification/password reset.
2. Groups home: empty/populated/loading/error and create action.
3. Create group and safe success/share invite flow.
4. Public web invite preview: valid/invalid/expired/revoked/full, app/open/install instructions.
5. Members/settings: roles, invite management, leave/remove, host availability.
6. Chat: history, composer, stable pending messages, Ask host, host identity and status.
7. Constraints and clarification: editable summary, hard/soft distinction, missing/conflicting details.
8. Candidate options: budget/time/place/tradeoffs/evidence/unknowns.
9. Vote and selected-plan summary: own vote, tally, unresolved state, stale version, explicit selection.
10. Profile/settings/support/privacy and honest account-deletion process.
11. Landing/judge instructions aligned with actual planning capability.

Build components for screen layout, text/button/input, field errors, avatar/member row, message bubble/composer, status banner, source link/card, constraint chip/editor, candidate card, vote control/tally, modal and empty/error states. Extend semantic tokens for surface/text/border/action/status, radius, icon size, pressed/disabled/focus, and motion.

Verify body contrast at least 4.5:1; meaningful controls/nontext contrast at least 3:1; touch targets at least 44pt on iOS/48dp on Android; screen-reader names/states; safe areas and keyboard clearance; large text; reduced motion; password-manager/paste support. Test the supported device/theme policy rather than assuming two themes or tablet support. The existing app is portrait-only with tablet support disabled; changing that is a recorded scope decision.

No mock success, dummy hrefs, booking promises, or hidden disabled controls. Shan is not required to own Firebase wiring, SQL, provider calls, or build signing; interfaces make that separation practical.

## 10. Testing strategy and release gate

| Level | Cases | Owner / reviewer |
|---|---|---|
| Unit/domain | Input validation, cents/date parsing, allowed state transitions, constraint checks | Implementer; another domain owner |
| Contract | DTO fixtures, request errors, nullable/unknown fields, client compatibility | Naresh; Shan/Goks/Satwik affected consumers |
| DB integration | Migrations, FKs/unique keys, invite races, vote/version races, outbox ordering | Goks; Naresh |
| Firestore rules | Nonmember, removed member after sync, forged sender/host, protected field writes | Goks; Naresh |
| API integration | Auth/eligibility, roles, resource ownership, idempotency, jobs, failures | Naresh; Goks/Satwik |
| AI regression | Ambiguity/conflicts, unsupported facts, injection, invalid schema, provider limits | Satwik; Goks human rubric |
| Native/device | Signup/invite/chat/host/vote/selection on iOS and Android | Shan/Naresh; other teammates independently |
| Accessibility/usability | Large text, screen readers, keyboard, no-coaching completion | Shan; all participate |
| Operations | Crash/restart, stale event replay, backup restore, budget stop, deploy rollback | Satwik/Goks; Naresh |

Block release for unauthorized access, secret exposure, broken main journey, lost/corrupt shared state, fabricated booking confirmation, or unreliable judge access. Log nonblocking visual issues with explicit priority. CI must fail when a required DB/emulator prerequisite is missing, not report a skipped critical test as success.

## 11. Team workflow, Definition of Ready, and Definition of Done

### Task board

Import the CSV into the team's preferred board without automatically creating external issues. Columns: Backlog, Ready, In Progress, Review, Integrated, Accepted; use a visible Blocked label with dependency/reason. Priority: P0 core/gates, P1 enhancement, POST later production. Keep one principal implementation task per person in progress; review and unblock before starting another.

The initial backlog contains **182 tasks: 163 P0, nine P1, and ten POST**. Lead-owner counts are Shan 52, Naresh 49, Goks 36, and Satwik 45. Counts are not effort estimates; a concurrency or native-build task can be larger than several UI tasks. Rebalance after sizing, and preserve named review responsibility. Optional tasks do not block mandatory submission work; a dependency on an optional result is used only within an optional enhancement.

Every task includes ID, title, story/need, owner, contributors, reviewer, dependencies, target files, acceptance, and priority. Split work that cannot be demonstrated in a small PR. No task dates are required. Record estimates only after owners inspect the work.

**Ready:** problem and acceptance are clear; interface and permission policy agreed; dependencies/fixtures available; owner/reviewer named; any blocking ADR resolved; target files identified.

**Done:** acceptance observed; relevant tests pass; code matches chosen documentation/version; reviewer approves; integrated main branch works; security/privacy/error states considered; docs/fixtures updated; evidence linked. A mocked UI can finish its component task but cannot finish a live feature's acceptance.

### Git and review

- Use small branches such as `codex/US10-invite-acceptance`; reference task/story IDs.
- Keep main deployable. Protect it with PR review and required checks where the repository plan supports them; copy [GitHub's branch-protection guidance](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).
- PR body: purpose, story/task, changed contracts, verification, screenshots when useful, migration/recovery implications, known limitations.
- One nonauthor approval minimum; contracts/security/data migrations require the affected specialist. Do not have every person review every trivial change.
- Reviewer checks acceptance, access control, failure handling, types, data/concurrency implications, relevant tests and product wording.
- Integrate each vertical slice promptly. Pair on shared-boundary failures; do not postpone all integration to release.
- Use synthetic demo fixtures and secret stores. No passwords/API keys/private chats in Git, screenshots, board comments, or public demo material.

### Decision process

Keep decisions short: question, options, evidence, decision owner, consulted people, outcome, consequences, verification, revisit trigger. Existing confirmed choices are retained. Reopen them only with material evidence or a requirement they cannot meet.

Shan decides reversible visual/copy choices within agreed scope; Naresh API/service structure; Goks schema/data invariants; Satwik model/tool/operations configuration within budgets. Shared scope, consent/privacy, vote policy, access semantics, paid spend, and external publication decisions go to the team. A tie leads to a small evidence-producing spike or reversible simpler option; do not let a tie silently change safety/correctness requirements.

## 12. Meetings: one weekday and Saturday night

Requested cadence: twice weekly, one weekday and Saturday night. Proposed slot is **Tuesday and Saturday, 7:00–8:00pm Perth (AWST)**. The cadence is confirmed; exact weekday/time are proposals. These are meeting dates only, not implementation deadlines or booked invitations.

| Meeting date | Primary agenda | Required output |
|---|---|---|
| Tuesday 6 October 2026 | Kickoff: roles, current state, audience hypotheses, research and board | Owners, interview guide, access blockers, first Ready tasks |
| Saturday 10 October 2026 | Needs/stories/prototype and scope | Prioritized stories, acceptance examples, product decisions |
| Tuesday 13 October 2026 | Architecture/contracts/data and boundary review | ERD/API fixtures, accepted ADRs, integration responsibilities |
| Saturday 17 October 2026 | Demonstrate the newest integrated journey | Evidence of working flow, defects, dependencies and next slice |
| Tuesday 20 October 2026 | Host behaviour, evidence quality and spending | Evaluation findings, model/tool decisions, cost controls |
| Saturday 24 October 2026 | Usability, device testing, privacy and operational readiness | User observations, release blockers, recovery evidence |
| Tuesday 27 October 2026 | Submission/judge walkthrough and open blocker review | Reviewed materials, tested access, publication owner/checklist |
| Saturday 31 October 2026 | Retrospective and ongoing demo operations | Lessons, ownership through judging, paid fallback and next backlog |

Use the agenda that fits actual readiness; move unresolved topics without assigning task dates. Outside meetings, post concise asynchronous updates: completed evidence, current task, blocker/needed decision, next handoff. Urgent access/security/integration blockers should not wait for a meeting.

**Tuesday structure:** 10 minutes current integrated demo; 10 research/quality findings; 20 decisions/contracts; 15 dependencies/task ownership; 5 record outcomes.

**Saturday structure:** 20 minutes full demo/usability or testing results; 15 defects/risks; 15 decisions and next slices; 10 retrospective and board cleanup.

Shan chairs product/UX discussion, Naresh architecture/integration, Goks data/correctness, Satwik AI/operations. Rotate note-taking. End with decision, owner, and evidence needed; do not leave work assigned vaguely to “everyone.”

## 13. Credits, risk management, and production handover

Satwik maintains a credit ledger with account, grant, eligible charges, issuance/expiry, balance, alerts, usage and judging reserve. Goks owns sanitized Toloka datasets/rubric; Satwik runs quoted evaluation; Shan reviews usability feedback. Tendem may provide a bounded public research or UX deliverable after quote review. Neither human service belongs in the live host critical path.

Use the existing credit plan's measured-spend strategy. Prototype grants are separate balances; expiry and production restrictions must be checked. No team member's access requires sharing another person's credentials. Select the exact model's license and deployment terms before production.

| Risk | Owner | Mitigation/evidence |
|---|---|---|
| New app adoption competes with existing chat | Shan | Observe invite completion and independently repeated planning |
| Shan becomes frontend bottleneck | Naresh | Typed hooks/fixtures; finish one flow at a time; contribute wiring/tests |
| Cross-store membership divergence | Goks / Naresh | Transactional outbox, version ordering, retry/reconciliation, revocation ADR |
| Incorrect or stale venue facts | Satwik | Evidence validation, checked times, unknown labels, hard-constraint tests |
| Host/job duplicates or process crash | Naresh / Satwik | Persisted run/action IDs, leases, idempotent saved result/reply |
| Provider spend/expiry | Satwik | Caps/alerts/ledger, limited retries, paid fallback through judging |
| Native package/build/distribution issues | Satwik / Naresh | Early build proof, accounts/signing checks, optional browser judge path |
| SQL schema/security drift | Goks | Fresh DB verification, constrained application role, no claimed untested RLS |
| Disconnected feature branches | Naresh | Reviewed contracts and continuous vertical-slice integration |
| Submission overstates results | Shan / Satwik | Evidence traceability and independent final walkthrough |

Production backlog includes repeat-use learning, paid runtime economics, account deletion/retention, public UGC report/block/moderation, robust backups/restore, stricter revocation if required, operations/support, broader device/store review, and safe booking/payment state machines if demand justifies them. Public-beta gates are distinguished from the controlled hackathon demo. No claim of profitability or production readiness follows from a successful demo alone.

## 14. Deliverables and traceability

Retain: research notes and synthesis; need/story map; prioritized backlog; navigation/journeys/prototype; component/state specifications; ADRs/decision trees; ERD/API/DTO fixtures; migrations/rules/seeds; implemented slices; test/evaluation reports; real field notes; builds/deployment configuration; operational runbooks; credit/cost evidence; public README/license/video/submission; retrospective and production backlog.

Trace each important result as **need → user story → acceptance example → task/PR → test or observation → demo claim**. For example, N6 links to US20–US22, version/vote tasks, stale-write and missing-vote tests, and the demo's shared-decision segment. Unsupported claims do not enter the submission.
