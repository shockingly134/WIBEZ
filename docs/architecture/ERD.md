# WIBEZ data model: ERD and invariants

Owner: Goks (data correctness). Reviewer: Naresh. Source of truth: `packages/db/src/schema.ts` and the hand-written migrations in `packages/db/migrations/`. This page describes the core planning journey (groups, chat, plans, votes, host runs) plus the money tables a plan can own. It covers the state after migration 0018.

## Entities

```mermaid
erDiagram
  users ||--o{ group_members : "belongs via"
  groups ||--o{ group_members : has
  groups ||--o{ group_invites : issues
  groups ||--|| threads : "has one chat"
  threads ||--o{ dev_messages : contains
  groups ||--o{ activity_requests : "has many plans"
  users ||--o{ activity_requests : "organises (organiser_id)"
  activity_requests ||--o{ plan_revisions : "one per material version"
  activity_requests ||--o{ request_votes : "current answers"
  activity_requests ||--o{ request_vote_history : "every answer ever"
  activity_requests ||--o{ quotes : priced
  quotes ||--o{ bookings : "booked against"
  bookings ||--o{ receipts : evidenced
  activity_requests ||--o{ payments : "paid toward"
  activity_requests ||--o{ expenses : "optionally for"
  expenses ||--|{ expense_shares : "split into"
  groups ||--o{ settlements : "settles balances"
  activity_requests ||--o{ attendance : "who came"
  groups ||--o{ host_runs : "asks its host"
  activity_requests ||--o{ host_runs : "target or result"
  host_runs ||--o{ host_actions : logs
  host_runs ||--o{ plan_evidence : "backs claims with"
```

A **plan is an `activity_requests` row** (ADR08). There is no separate planning table: quotes, bookings, payments, expenses, attendance, nudges and host runs already reference the request, so every money and attendance record already belongs to exactly one plan. Several plans can be open in one group at once; none of them is the group's "current plan".

## Invariants and where they are enforced

"DB" means a constraint, trigger or function in Postgres: it holds for every writer, including future ones. "API" means route code: it holds only for requests that go through that route.

| # | Invariant | Enforced by | Test |
|---|---|---|---|
| 1 | A group has at most one active owner | DB `group_members_one_owner` | `groups-chat-regressions.test.ts` |
| 2 | A removed member is recorded as removed, not merely gone; removal says who did it | DB `group_members_removed_*` checks (0018) | `invites.test.ts` › rejoining after removal |
| 3 | A removed member rejoins only through an invite created after the removal | API `invites.ts`, under the group lock (ADR06) | same |
| 4 | Invite capacity and expiry are rechecked inside the acceptance transaction; the last slot admits one person | API `invites.ts` with `FOR UPDATE` | `invites.test.ts`, `groups-chat-regressions.test.ts` |
| 5 | Every plan has an organiser, and the organiser is an active member when assigned | DB `plan_before_insert/update` (P0017) | `plan-identity.test.ts` › the organiser |
| 6 | Status changes only through `transition_request()` | DB guard trigger; for the app role also column privileges (0018) | `status-guard.test.ts`, `app-role.test.ts` |
| 7 | A material edit (time, price, place, activity, booking need) bumps `version` and supersedes every current vote | DB `plan_before_update` + `plan_record_revision` | `plan-identity.test.ts` › the material version |
| 8 | Writing `version` is a compare-and-set; a stale writer gets P0015, never a silent overwrite | DB `plan_before_update` | `plan-identity.test.ts`, `plan-versions.test.ts` |
| 9 | A vote is about one version of one plan and comes from an active member | DB `vote_before_write` (P0015, P0016), `FOR SHARE` against concurrent edits | `plan-identity.test.ts` › votes (incl. two race tests) |
| 10 | Vote history and plan revisions are append-only and written only by triggers | DB triggers (SECURITY DEFINER) + P0018; app role has SELECT only | `plan-identity.test.ts`, `app-role.test.ts` |
| 11 | One create intent is one plan; distinct intents are distinct plans | DB `activity_requests_intent_key` | `plan-identity.test.ts`, `plan-versions.test.ts` (8 racing retries) |
| 12 | A booking's quote belongs to the booking's plan; a receipt's booking and quote agree | DB composite FKs (0016) | `plan-identity.test.ts` › money stays with its plan |
| 13 | An expense's plan is in the expense's group | DB `expenses_request_group_fk` (validated in 0016) | `critical-integrity.test.ts` |
| 14 | A WIBEZ-collected share's payment is that member's payment for that plan | DB `guard_share_payment` (P0019) | `plan-identity.test.ts` |
| 15 | Expense shares sum to the total exactly | DB deferred constraint trigger (0009) | `expense-invariant.test.ts` |
| 16 | Confirmed and cancelled settlements are terminal | DB `settlement_transition_guard` (0012) | `critical-integrity.test.ts` |
| 17 | One host trigger is one run | DB `host_runs_idempotency_key` | `host-runs.test.ts` › a trigger |
| 18 | Two workers never hold one run; an expired lease is reclaimed at most `max_attempts` times | DB `claim_host_run()` with `SKIP LOCKED` | `host-runs.test.ts` › workers |
| 19 | A result is published only if the requester is still a member and the plan is still at the version the run read | DB `host_run_before_update` (applies to direct UPDATEs too) | `host-runs.test.ts` › publishing |
| 20 | A finished run is final | DB P0021 | `host-runs.test.ts` › a finished run |
| 21 | A "supported" claim has a source and a checked time; live availability is never "supported" | DB `plan_evidence_*` checks | `host-runs.test.ts` › evidence |
| 22 | A run, its evidence and its target plan share one group | DB composite FKs | `host-runs.test.ts` |
| 23 | Chat in an archived group is read-only | DB `protect_archived_chat` (P0014) | `groups-chat-regressions.test.ts` |
| 24 | Money is integer cents; provider cost is integer micro-USD | Column types | — |

## Error codes raised by the database

| Code | Meaning | API error |
|---|---|---|
| P0001–P0005 | Queue transitions (0001) | mapped in `services/request-queue.ts` |
| P0006 | Receipt is immutable | — |
| P0010, P0011 | Expense shares do not sum; expense is immutable | `services/expenses.ts` |
| P0012 | Settlement is terminal or its money changed | `services/expenses.ts` |
| P0014 | Group is archived | 403 `group_archived` |
| P0015 | Stale plan version | 409 `stale_plan_version` |
| P0016 | Not an active member (vote or host request) | 403 `not_a_member` |
| P0017 | Organiser is not an active member | 400 `organiser_not_member` |
| P0018 | History row is append-only | 500 (no route writes history) |
| P0019 | Payment belongs to another member or plan | 409 `payment_plan_mismatch` |
| P0020 | Worker does not hold the run's lease | for the host worker |
| P0021 | Illegal change to a host run | for the host worker |

## Known data limits

- **RLS is not load-bearing.** Policies exist on six tables, but the API does not set `app.current_user_id`. Authorisation is enforced in route code and in the triggers above. The least-privilege role gets explicit unrestricted policies rather than relying on an RLS bypass.
- **The API still connects as the owner** until deployment switches it to the `grant_app_role()` role. The full API suite passed 494/495 under that role; the one failure is a test that deliberately disables a ledger trigger, which the role is correctly not allowed to do.
- **`decide` writes `in` votes for silent members** (bug register B20, Naresh). Vote history records these as cast, so until B20 is fixed, history overstates explicit consent for decided plans.
- **A departing member's votes stay counted.** Leaving or being removed does not withdraw current votes. Whether it should is part of the open late-withdrawal ADR (see ADR08).
- **No electorate snapshot.** Who could vote on a version is derivable from `group_members.joined_at/left_at`, but nothing is snapshotted when voting opens (ADR09 is Shan's).
- **Organiser departure is not handled.** An organiser who leaves keeps `organiser_id`. Reassignment policy is open (ADR08).
- **Historical rows** can leave a composite FK `NOT VALID`. Migration 0016 validates each one only where existing rows are clean, warns otherwise, and `pnpm db:verify` reports anything still unvalidated.
