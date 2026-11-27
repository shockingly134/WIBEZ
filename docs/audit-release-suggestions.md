# Suggestion and retrieval release audit — 27 November 2026

Reviewed `main` at `454c825`, plus the relevant open PR #22 changes at
`af50a69`. PR #22 adds the privacy ledger, share note and ranking changes; it
does not address the concurrency findings below. No live provider calls were
made. Line references in the initial findings refer to that baseline.

## Confirmed defects recorded before implementation

| ID / severity | Exact location | Failure scenario and evidence | Proposed fix |
| --- | --- | --- | --- |
| S1 / high | `apps/api/src/services/plan-suggestions.ts:329` (`chooseSuggestion`), especially lines 336–366 | Two tabs choose different suggestions concurrently. Both read a ready set; the shared deterministic plan intent creates one plan, but both calls independently overwrite `chosen_suggestion_id` and re-vote with their own windows. A simultaneous refine can also start after the readiness read. The chosen option, plan and vote can consequently disagree. There is no transaction/row lock around the read, create, vote and final update. | Serialize selection with a locked set and perform plan creation, vote and set update in one transaction; reject a competing different choice and keep same-choice retries idempotent. Exercise concurrent choices/refines with the test database. |
| S2 / high | `apps/mobile/src/ai/venue-suggestions.ts:10–37`; `apps/mobile/src/lib/use-suggestion-set.ts:30–65` | Sign out/switch account while a model request is running. Clearing the pending map does not invalidate the outstanding promise: it later repopulates the map and submits using the API client's current session. The polling callback can similarly repopulate cleared screen state. Existing tests cover network retries, not identity changes. | Invalidate asynchronous generation and polling work using a session generation counter; after a session change, ignore old claims/results and never submit them. Add deferred-promise regression tests. |
| S3 / medium | `apps/api/src/services/plan-suggestions.ts:252–262` (`removeSuggestion`) | Removal checks an unlocked set snapshot and never checks `status = chosen`. An unshared option can be removed after it has already become a plan; a request that started before sharing can also remove a newly shared option. | Lock and re-read the set before removal, serialize with choose/share/refine, and reject removal after selection. |

## Verified design and existing coverage

- Retrieval reserves credits before dispatch using one PostgreSQL upsert and a
  conditional increment (`apps/api/src/services/tavily-usage.ts:25–34`). Existing
  integration coverage races fifteen reservations against a limit of five and
  checks that blocked searches never dispatch. Timeout/error reservations are
  retained conservatively. Accounting is explicitly scoped to one key and one
  database, by UTC month; it cannot account for another service/database using
  that key.
- Search and extract fixtures need both exact development flags and an explicit
  development/test environment. Fixtures have fictional labels and reserved
  source URLs; they bypass both HTTP and credit reservations. Existing tests
  verify this and prohibit an automatic fixture fallback after provider failure.
- The queued search path checks current membership and group AI settings, then
  stores bounded source evidence before handing off to the browser. The API
  locks the set and host run when accepting output, verifies version/lease and
  validates all output against server-held evidence. Creator-only access,
  membership departure, stale versions, replaced browser claims, malformed
  output and concurrent claims already have regression coverage.
- The public-field suggestion prompt contains the planner's description,
  refinement, budget, headcount, dates and retrieved public evidence. It does
  not query chat or private planning limits. Descriptions may themselves contain
  user-entered private text; the UI disclosure and consent still matter.
- The evidence gate verifies venue/source matches and numeric prices, and
  removes unsupported amounts, times and booking claims. It does not prove
  arbitrary descriptive prose true or that a sourced price is current or applies
  to the requested date/group size. Demo claims should describe sourced options,
  not verified bookings or universal factual correctness.

## Unverified and product decisions

- Provider contracts, current model availability, production Firebase Auth,
  App Check and the hosted search→browser inference→share→choose journey remain
  live acceptance checks. Mocked tests do not establish these.
- The API retains both a claimed numeric browser protocol used by the current
  frontend and a string-price handoff protocol. Both enforce creator/version
  authorization and the evidence gate, but only the claimed protocol counts
  three browser attempts. Consolidation is a follow-up; this API does not enforce
  global Firebase AI spend, which needs project/provider controls.
- Whether failed generations consume one of five refinements is an existing
  product policy, not counted as a defect in this audit.

## Implemented and checked locally

- S1: choosing now locks identity/membership/group and the suggestion set, then
  creates the plan, casts the vote, updates selection and completes the audit in
  one transaction. The existing helpers accept an optional transaction; their
  default call sites keep existing behavior. The new concurrent-choice test
  failed before the fix with two successful selections and passes after it with
  one success, one conflict, and consistent venue/windows/vote.
- S2: clearing pending generations increments an epoch. Claims, model output and
  submission completions from a previous session are discarded; the polling
  hook also rejects stale fetches/results and does not start inference after a
  session change during Firebase initialization. Two deferred-promise tests
  reproduced the old behavior, then passed. This cannot cancel a provider call
  already dispatched. Future Firebase client integration must emit the existing
  session-change event when changing identity; the current unused
  `setFirebaseToken` setter does not do that.
- S3: option removal locks the same set and rejects chosen state before writing.
  A regression proved that removing the chosen option succeeded before the fix;
  it now returns `suggestion_already_chosen`.
- Verification: **101/101** API integration tests passed across suggestion sets,
  Tavily reservations, fixture isolation, requests, plan versions and critical
  integrity, using isolated local PostgreSQL and mocked providers. **7/7** mobile
  venue-generation unit tests passed. API and mobile TypeScript checks passed.
  These results validate the checked behaviors; no live retrieval, Gemini,
  Firebase authentication or hosted journey was exercised.
- The later full suite exposed a fixture-isolation error in the new race test:
  its winning plan could share a venue with the pre-existing idempotency test
  in the same group. The race now uses its own group; the original assertion
  that exactly one plan exists remains unchanged.
