# ADR08 — Plan identity, versions, material edits and concurrency

**Status:** proposed. Implemented in migration 0015; awaiting Naresh (API) and Shan (labels) review.
**Owner:** Goks. **Consulted:** Naresh, Shan, Satwik.
**Stories:** MULTIPLE-PLANS cases 1–8; TEAM-DECISION-TREES §8; Q16, Q20, Q21.

## Question

A group's single chat can hold several plans at once. What is a plan, which edits make earlier votes meaningless, and how do concurrent edits, votes and AI results avoid overwriting each other?

## Options considered

1. **A new `plans` table, with an optional booking request.** This separates "we agreed" from "we booked" cleanly. But votes, attendance, nudges, quotes, payments, expenses and the 13-state queue all reference `activity_requests`, so it would mean migrating every one of those and rewriting most of Naresh's routes during the hackathon.
2. **The activity request is the plan.** Add what it lacks: an organiser, a material version, version-scoped votes with history, and a create-intent key. Every existing money and attendance link already points at exactly one plan. *Chosen.*

"Selected" versus "booked" stays distinguishable without a second table. A plan finalised without a booking is `self_serve`. A plan finalised for booking is `queued`. Only `booked`, which requires `bookings.status = 'confirmed'`, means a venue holds seats.

## Decision

- **Organiser.** `activity_requests.organiser_id` starts as the creator. It transfers by update, independently of group ownership, and must be an active member whenever it is assigned (P0017).
- **Material version.** `version` starts at 1. The database increments it when any of these change: `preferred_windows` (time), `budget_per_head_cents` (price), `venue_preference` (place), `activity_type` (what), or `needs_booking` (whether money is involved). Copy edits (`title`, `description`, `notes`) and the headcount target do not count; `decide` raises the target, and that is not a new plan. Rewriting a field with the same value is not a change.
- **Compare-and-set.** A caller never chooses a version. Writing `version = n` asserts "I read version n", and a mismatch fails with P0015. The API exposes this as an optional `expected_version` on `PATCH /requests/:id` and `plan_version` on votes; a mismatch returns 409 `stale_plan_version`.
- **Fresh votes.** A material edit supersedes every current vote: the votes move to `request_vote_history` as `superseded` and `headcount_confirmed` resets to 0. This implements Q16 ("material changes reopen voting") for the affected plan only.
- **Vote scope.** Each vote carries the version it is about, stamped by the database. A vote naming an older version is refused. Votes come only from active members (P0016). The vote trigger takes `FOR SHARE` on the plan, so a vote racing a material edit either lands after it (counting for the new version) or before it (and is superseded). Neither ordering leaves a stale vote counted; both are tested.
- **History.** `plan_revisions` stores a snapshot per version. `request_vote_history` stores every cast, change, withdrawal and supersession. Both are append-only and written only by SECURITY DEFINER triggers.
- **Create intents.** `client_intent_id` is unique per (group, creator). A retried create returns the existing plan with 200; genuinely separate creates make separate plans.

## Consequences

- Clients that ignore `version` keep working, but get no stale-write protection. The mobile edit and vote screens should start sending `expected_version` / `plan_version` (Shan / Naresh).
- `PATCH` no longer trims window preferences after a time change, because those votes are superseded. The old test was replaced with the approved behaviour.
- An AI update run records the version it read; publishing to a changed plan marks the run `stale` (migration 0016).

## Still open, deliberately not decided here

- **Late withdrawal and departures.** A member who leaves keeps their current votes. Should leaving withdraw them from open plans? (Team decision; affects attendance.)
- **Organiser departure.** Who may reassign an organiser who has left: the group owner, any admin, or nobody (plan stalls)?
- **Post-confirmation edits.** The API allows edits only in `draft` and `voting`. Whether a queued or self-serve plan may be edited, and what happens to its quote, is open.
- **Electorate snapshot, quorum and ties.** These belong to ADR09 (Shan). Nothing in this schema prevents a snapshot table later.
- **B20.** `decide` still writes `in` for silent members (Naresh). Until that is fixed, history records those as cast.

## Acceptance tests

`packages/db/src/__tests__/plan-identity.test.ts` (31 tests) and `apps/api/src/__tests__/plan-versions.test.ts` (8 tests) cover: organiser defaults, transfer, and non-member refusal; every material field; same-value rewrites; a stale CAS; two concurrent edits with exactly one winner; vote stamping and stale-vote refusal; non-member and departed-member votes; cross-plan isolation; both vote/edit race orders; history actions; append-only history; cascade on plan deletion; history outliving a deleted user; create intents (including 8 racing retries); and three money-association cases.

## Revisit when

User testing shows copy edits do confuse voters, a booking integration needs a separate plan entity, or ADR09 adopts an electorate snapshot.
