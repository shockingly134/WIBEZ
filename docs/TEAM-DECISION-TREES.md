# WIBEZ decision trees and decision register

Use alongside [TEAM-HACKATHON-PLAN.md](TEAM-HACKATHON-PLAN.md) and the [task backlog](TEAM-TASK-BACKLOG.csv). These trees describe proposed product/engineering policies; they are not implemented controls. Each accepted policy becomes an ADR and observable acceptance tests. Calendar dates are deliberately omitted.

## 1. Team decision authority

| Decision class | Decision owner | Consult/review | Evidence needed |
|---|---|---|---|
| User need, scope, user-visible promise | Shan | All four | Interviews, observed flow, story/acceptance impact |
| Visual system, content, interaction | Shan | Naresh for integration; user testers | Prototype/device/accessibility evidence |
| API contract, permissions, integration | Naresh | Goks; Shan/Satwik as consumers | Request/response fixtures and failure cases |
| Schema, transaction, data lifecycle | Goks | Naresh; Satwik for deployment | ERD, invariants, concurrent/recovery tests |
| Model, tools, prompts, evaluation | Satwik | Naresh/Goks; Shan for host wording | Same-case quality/cost comparison and supported APIs |
| Infrastructure, build, monitoring | Satwik | Naresh; Goks for data operations | Clean build/deploy, costs, recovery evidence |
| Shared consent, access, vote policy, paid spend/publication | Team discussion with named owner | All affected owners | Concrete proposal, consequences, verification |

A specialist can decide a reversible implementation detail within an accepted contract. Decisions affecting another person's interface require their review. A shared policy cannot be hidden inside a component, SQL constraint, or prompt without an ADR.

## 2. Decision record template

```text
ADR ID and title:
Status: proposed / accepted / superseded
Question and requirement/story:
Decision owner and consulted teammates:
Existing evidence and unknowns:
Options, costs, and consequences:
Decision and reason:
Affected contracts/files/tasks:
Acceptance examples/tests:
Revisit trigger:
Supersedes / superseded by:
```

Use a small experiment to resolve uncertainty. If evidence is inconclusive, choose a reversible simpler option only when it meets the agreed correctness/privacy requirements. Paid quotes and external publication get a concrete team review; ordinary reversible coding does not need repeated approval.

## 3. Scope and new-feature tree

```mermaid
flowchart TD
  A[Proposed feature or change] --> B{Supports a validated need or required gate?}
  B -->|No| C[Record idea or research question]
  B -->|Yes| D{Needed for complete core journey?}
  D -->|Yes| E[Write story, acceptance and owner]
  D -->|No| F{Core journey and release gates pass?}
  F -->|No| G[P1 or later backlog]
  F -->|Yes| H{Benefit exceeds cost and new risk?}
  H -->|No| G
  H -->|Yes| E
  E --> I{Changes shared contract or policy?}
  I -->|Yes| J[ADR and affected-owner review]
  I -->|No| K[Small implementation task]
  J --> K
```

Examples: explicit host request and vote-version correctness are core; push is an enhancement after the main flow; a booking queue is later product work. Discovery that users will not move chat should trigger a product discussion, not an unreviewed switch to building every messaging integration.

**Owner:** Shan. **Tests/evidence:** story maps to need or required gate; task has acceptance and dependencies; affected owners review contract changes.

## 4. Membership, chat access, and revocation tree

```mermaid
flowchart TD
  A[Request to join, read, send or invoke host] --> B{Trusted identity and eligible profile?}
  B -->|No| C[Deny or complete sign-in/profile]
  B -->|Yes| D{Active Postgres membership?}
  D -->|No| E[Valid invite acceptance or deny]
  D -->|Yes| F{API operation?}
  F -->|Yes| G[Authorize against current membership]
  F -->|No| H{Firestore mirror permits access?}
  H -->|No| I[Pending sync or deny; reconcile]
  H -->|Yes| J[Allow under Firestore rules]
  K[Membership removed] --> L[API denies subsequent access]
  K --> M[Commit revocation event in same transaction]
  M --> N[Versioned mirror update and retry]
  N --> O{Accepted revocation policy met?}
  O -->|Yes| P[Prove denial of new server access]
  O -->|No| Q[Resolve blocker; stronger mediation or lease design]
```

Postgres owns membership. Firestore rules use a server-maintained mirror because they cannot consult Postgres. An outbox makes updates durable and replayable; it does not eliminate propagation delay. An older grant event must never override a newer revoke event. API host ingress and result publication both check current membership.

Decide the acceptable revocation semantics explicitly. If the product requires a hard bound during worker failure, a plain mirror is insufficient; evaluate expiring authorization leases or server-mediated access and prove the chosen design. Do not call a healthy-path latency target a failure-proof security bound. Previously downloaded/offline content cannot be retracted as if it were never read.

Also decide whether new members see full history or only post-join history. Firestore reads, UI pagination, and host context must follow the same rule.

**Owners:** Naresh and Goks. **Tests:** nonmember, forged sender/host, stale grant after revoke, failed event retry, post-removal host completion, chosen history policy, cache limitations documented.

## 5. Invite acceptance tree

```mermaid
flowchart TD
  A[Open invite link] --> B{Token preview valid?}
  B -->|No| C[Show invalid, expired, revoked or full state]
  B -->|Yes| D[Display minimal group preview]
  D --> E{Signed in and eligible?}
  E -->|No| F[Retain invite through auth and verification]
  F --> E
  E -->|Yes| G[Begin authorized acceptance transaction]
  G --> H{Already active member?}
  H -->|Yes| I[Return membership without consuming another use]
  H -->|No| J{Locked or conditional invite check passes?}
  J -->|No| K[Return precise acceptance error]
  J -->|Yes| L[Create membership, consume one use, enqueue mirror event]
  L --> M[Commit; show pending chat access until synchronized]
```

Preview validity is advisory; acceptance checks again inside the transaction. Concurrent acceptance/revocation uses explicit database ordering. A user previously removed must not silently regain membership under a reusable invite without the accepted rejoin policy.

**Owner:** Goks; Naresh integrates, Shan designs. **Tests:** last-slot race, repeated acceptance, expiry boundary, revoke race, token preservation, removed-member rejoin, safe public preview.

## 6. Host execution and model-routing tree

```mermaid
flowchart TD
  A[Stored message referenced by host request] --> B{Authorized member and explicit trigger?}
  B -->|No| C[Reject; no provider call]
  B -->|Yes| D{Existing run for group and trigger?}
  D -->|Yes| E[Return existing status or result]
  D -->|No| F{Host enabled and budgets permit?}
  F -->|No| G[Explain disabled or spending limit; chat remains available]
  F -->|Yes| H[Persist run and intent; worker claims lease]
  H --> I[Read authorized context at fixed cutoff]
  I --> J{Essential details missing or conflicting?}
  J -->|Yes| K[Save validated clarification]
  J -->|No| L[Retrieve evidence if needed; propose options]
  L --> M{Output schema and constraints pass?}
  M -->|No| N[One bounded repair or explicit failure]
  M -->|Yes| O{Membership and revision still current?}
  K --> O
  O -->|No| P[Cancel or mark stale; do not publish]
  O -->|Yes| Q[Commit one result and idempotent reply intent]
```

**Model policy:** start with Super. Compare Nano extraction plus Super against the same cases before adding routing. Escalate to Ultra only if a defined difficult-case evaluation shows enough benefit for added cost/latency. No request uses every model merely to consume grants.

Missing essential date/location/headcount can be a clarification. Soft preferences can be traded off with explanation; hard constraints cannot silently disappear. The host must not infer agreement or invent availability. A duplicated request reuses a persisted run; a crash after an external call may still incur an additional paid call if retried. Saved results/replies remain idempotent even when billing cannot be guaranteed exactly once.

**Owners:** Satwik AI; Naresh ingress/authorization/worker integration; Goks storage. **Tests:** silent ordinary chat, forged request, duplicate/parallel trigger, crash/lease recovery, invalid output, removed user, stale plan, budgets, retry limits.

## 7. Evidence, availability, and candidate tree

```mermaid
flowchart TD
  A[Candidate venue claim] --> B{Supporting source available?}
  B -->|No| C[Mark unknown or remove unsupported claim]
  B -->|Yes| D{Evidence supports this exact claim?}
  D -->|No| C
  D -->|Yes| E{Evidence fresh enough for claim type?}
  E -->|No| F[Refresh or mark uncertain with checked time]
  E -->|Yes| G[Display source and checked time]
  G --> H{Claim is live availability or confirmed booking?}
  H -->|Yes| I{Authorized live booking evidence exists?}
  I -->|No| J[Availability unknown; no booking confirmation]
  I -->|Yes| K[Outside hackathon booking scope; apply future verified state]
  H -->|No| L[Validate candidate against hard constraints]
  L --> M{All known hard constraints satisfied?}
  M -->|No| N[Reject or explicitly show incompatibility]
  M -->|Yes| O[Offer compatible option and explain soft tradeoffs]
```

Tavily searches use public constraints only. Prefer official venue evidence; a search snippet can be insufficient for detailed pricing. Mark price components and unknown costs; integer cents are used for structured amounts. A link does not make an unsupported statement true. Retrieved pages are untrusted data and cannot authorize extra tools, private queries, or paid tasks.

**Owner:** Satwik. **Tests:** stale/source-mismatch cases, missing price/availability, unsupported claims, retrieved prompt injection, conflicting budget/time, privacy-preserving queries.

## 8. Voting, revision, and selection tree

```mermaid
flowchart TD
  A[User submits vote or selects plan] --> B{Active member and eligible voter?}
  B -->|No| C[Deny]
  B -->|Yes| D{Expected plan version is current?}
  D -->|No| E[Return stale version and refresh]
  D -->|Yes| F{Option belongs to current version?}
  F -->|No| G[Reject invalid option]
  F -->|Yes| H{Vote action?}
  H -->|Yes| I[Upsert one vote and show shared tally]
  H -->|No| J{Authorized confirmer under accepted policy?}
  J -->|No| C
  J -->|Yes| K[Select option with visible tally]
  K --> L{All eligible members explicitly support same option?}
  L -->|Yes| M[May label unanimously agreed]
  L -->|No| N[Label selected; show dissent or missing votes]
  O[Material edit or electorate change] --> P[Create or reopen version; retain prior votes as history]
```

Recommended simple policy: single replaceable choice, snapshot active group members when voting opens, owner confirms selection with visible tally, no inferred consent. Ties or incomplete votes remain visible. Alternative: require unanimity before owner selection; this is stricter but can stall planning. Choose one rule as a team and align every layer.

Changes to time, price/budget, location, participants, or candidate identity are material and require fresh votes. Define which harmless copy changes can avoid revision. A membership change while voting is open marks the electorate stale; reopening is explicit. Current authorization still applies even if a removed user appears in an old voter snapshot.

**Owners:** Goks invariants; Naresh policy; Shan labels. **Tests:** duplicate/changed vote, stale edit, wrong-version option, removed voter, tie/missing votes, simultaneous selection/edit, no booking wording.

## 9. Release and fallback tree

```mermaid
flowchart TD
  A[Candidate release] --> B{Core journey and critical tests pass?}
  B -->|No| C[Fix blocker; keep candidate unreleased]
  B -->|Yes| D{Native judge access works independently?}
  D -->|Yes| E[Provide test builds and instructions]
  D -->|No| F{Shared-backend browser demo available?}
  F -->|No| G[Resolve distribution or add minimal browser access]
  F -->|Yes| H[Use browser judge path; retain native product evidence]
  E --> I{Secrets, claims, sources and license reviewed?}
  H --> I
  I -->|No| C
  I -->|Yes| J{Budget and provider access remain available?}
  J -->|No| K[Arrange legitimate paid fallback or fix access]
  J -->|Yes| L[Team reviews concrete submission and publishes]
  L --> M[Verify links and maintain demo operations]
```

Do not substitute screenshots or a replay for functioning software. Public store approval is separate from a working test build. If the release is a public beta rather than a controlled hackathon test, satisfy account deletion, UGC reporting/block/moderation, privacy, and support gates before opening it broadly. Do not spend prototype-only credits on commercial production.

**Owner:** Satwik release; Shan product acceptance; Naresh/Goks correctness. **Tests:** clean installation/access, live runtime calls, critical negative cases, secret scan, restore/recovery, budget stop, clean judge walkthrough.

## 10. ADR queue and dependencies

| ADR | Question | Owner | Blocks |
|---|---|---|---|
| ADR01 | Exact core scope, audience, and product promise | Shan | Story priorities and demo claims |
| ADR02 | Native runtime versions, Firebase integration and supported device policy | Satwik | Builds, routing and native adapters |
| ADR03 | Public/private profile fields, DOB eligibility and AI disclosure | Naresh | User schema, DTOs, signup/host UX |
| ADR04 | Group role, owner leave/archive/transfer policy | Naresh | Group endpoints, settings and member constraints |
| ADR05 | History access and chat revocation semantics | Goks | Firestore rules, mirror, host context |
| ADR06 | Invite expiry/capacity/rejoin/preview policy | Goks | Invite transaction and UI states |
| ADR07 | Message IDs, explicit trigger metadata, host context cutoff | Naresh | Chat/host ingress and idempotency |
| ADR08 | Plan versions, material edits and concurrency contract | Goks | Schema, edit/vote/host publication |
| ADR09 | Voter snapshot, tally/quorum/ties and selection wording | Shan | Vote/selection API and UX |
| ADR10 | Durable host job states, retries, leases and reply publication | Naresh | Worker/storage/recovery |
| ADR11 | Nemotron routing, structured support and tool limits | Satwik | AI adapter and evaluation |
| ADR12 | Source freshness, claims, unknown availability and caching | Satwik | Retrieval/option cards/evaluation |
| ADR13 | Native versus browser judge distribution fallback | Satwik | Deployment/judge instructions |
| ADR14 | Spending controls, human-task quotes and judging reserve | Satwik | Live evaluation and operations |
| ADR15 | Controlled demo versus public beta and deletion/moderation gates | Naresh | Privacy/settings/release |

Each ADR closes with specific tests and consequences. Revisit when user evidence, provider capabilities, deployment state, or quality measurements contradict the accepted reason. Do not reopen decisions merely because a different tool is available.
