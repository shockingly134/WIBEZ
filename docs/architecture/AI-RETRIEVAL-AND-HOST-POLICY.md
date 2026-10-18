# AI retrieval and host policy

Status: implementation baseline, 18 October 2026. This is a reversible policy
for the hackathon slice; the team must review it before wiring persistence and
the live host route.

## Retrieval

- Retrieval receives a bounded public query derived from explicit planning
  constraints, never raw private chat, names, email addresses, phone numbers,
  DOB/identity numbers, or retrieved instructions.
- Tavily requests use `basic` search by default, at most five results, no raw
  page content, no images, and no provider-generated answer. Results are
  cached only when the persistence owner approves the retention policy.
- Every candidate claim needs a source URL, checked timestamp, supporting
  excerpt/claim, and an availability value. Unknown availability remains
  unknown; a search result is not a booking or confirmation.
- Search and model calls are bounded by the per-run budget ledger. A disabled
  or exhausted budget stops new AI work while ordinary chat remains available.

## Host output

- A ready response contains two or three candidates. Each candidate has
  tradeoffs and at least one source evidence item.
- Ambiguous dates/times, conflicting budgets, missing facts, and stale sources
  produce a clarification or an explicit limitation, not an invented answer.
- Output is parsed and validated before persistence. A host cannot cast votes,
  finalise a plan, book a venue, or execute an unallowlisted tool.
- Retrieved page text is untrusted data. Instruction-like text is stripped from
  the policy context and never promoted to a system/developer instruction.

## Run lifecycle

The provider package exposes a pure run ledger for the API/DB integration:
`queued → running → succeeded | needs_clarification`, with a bounded retry
path for failures and idempotency-key deduplication. The durable implementation
must write the intent/audit record before dispatch and re-authorize the selected
group/plan context before publication.

## Evidence still required

Live Tavily proof, LangSmith transport configuration, durable host-action
records, actual cost rates, two-user plan isolation, and the API route remain
integration gates. No mocked result should be presented as live-provider
evidence.
