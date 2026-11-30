# Hybrid inference: design rationale and future work

Reviewed 30 November 2026. The current implementation is specified in
[HYBRID-INFERENCE.md](HYBRID-INFERENCE.md); configuration belongs in
[Firebase setup](../FIREBASE-SETUP.md), the browser/API protocol in
[plan suggestions](../PLAN-SUGGESTIONS.md), and the demonstration in
[judge testing](JUDGE-TESTING.md). This document explains design choices and
records future ideas. It does not duplicate the runtime contract or establish
that a deployed provider worked.

Earlier versions were a broad architecture/UX blueprint with branch-specific
“Built” labels and absolute privacy, cost and live-inference claims. Those labels
are replaced here by links to the implemented mechanisms and explicit evidence
limits. The Firebase hybrid boundary covers selected planning tasks. The separate
Nebius W Assistant and consented receipt OCR follow different provider paths.

## Why split by task data

The design separates private model inputs from public venue research. A task's
data class determines which inference locations are permitted; within permitted
locations, prompt length, connectivity, capability and task preference determine
the route. This is a policy in code, not a decision delegated to a model.

- Raw-chat drafting, personal-note fit checks and limits extraction have no cloud
  fallback in the hybrid planner. Unsupported devices keep manual input available.
- Public composition can prefer cloud, while short public share notes prefer the
  device. Refinement and booking review use cloud-only policy.
- Human review is the boundary between a local chat-derived draft and public
  plan fields. It is not automatic anonymisation of arbitrary free text.
- WIBEZ still stores chat and saved structured limits on its backend. Local
  inference does not make the whole app device-only or offline-capable.

The goal is data minimisation in model calls. Do not claim that no model can
combine private context with public knowledge: a private fit check deliberately
reads venue evidence alongside a member's note, and the separate W Assistant
can receive user-selected group context with consent.

## Why language extraction is followed by code

Draft and limits extraction use copied phrases, checked against the original
input before conversion into dates, integer cents or minutes. Few-shot Singlish
examples guide interpretation without model training. The extracted phrases can
still reflect an incorrect interpretation, and a generated draft description
needs review. Limits are prefilled, never automatically saved.

Fit checks use a different contract: deterministic checks on saved restrictions
plus an optional Nano verdict about a personal note, supported by a quote. This
is assistance with uncertainty, not medical, dietary or price certification.

Cloud answers are also untrusted. The suggestion gate checks selected fields
against retrieved evidence; the booking gate checks source quotes. These checks
cannot establish the truth or freshness of every sentence on a third-party page.
Money calculations and ledger reconciliation remain deterministic code.

## Why research is shared and options are reused

A suggestion version performs bounded retrieval for the group, then its creator's
browser claims the model task. Other members reuse published options and may run
individual private checks. This avoids requiring a new public-generation call
for each member, but retries, refinements and duplicate independent clients can
still incur extra calls; “once per group” is not a billing guarantee.

A run can keep up to eight validated options. The card displays three at a time,
with Show more revealing already-held alternatives without another model/search
call. Server ranking and the attribution gate respond to structured constraints
and reactions. When the pool is exhausted, code can draft a refinement request
from public option fields for the organiser to review. This is distinct from
reading free-text chat reactions to infer preferences, which is not implemented.

Tavily reservations limit accounted retrieval for a key/database. They are not
an account-wide provider budget or a Gemini cost cap. No measured saving or
latency improvement is claimed by this design alone.

## Why ranking and disclosure remain outside the model

The planning engine computes fit and group ranking in code; the attribution gate
limits which ranking result can be released when it would reveal private limits.
The mechanism is described in [PLANNING-ENGINE.md](../PLANNING-ENGINE.md). It does
not certify that arbitrary public descriptions contain no personal information.
Seeded Kallang groups illustrate different constraints, but no exact winner or
badge is guaranteed across versions and environments.

The local hybrid ledger shows attempted modes, source labels and declared field
names. The source label may be derived from the mode when the SDK omits it;
failed cloud-capable attempts can be marked unknown and potentially transmitted.
Consequently neither a ledger badge nor configured mode proves execution location.
See the canonical specification before recording evidence.

## Future ideas and acceptance gates

These are proposals, not approved implementation work or product promises:

| Idea | What must be established first |
| --- | --- |
| Plan skeleton while public research runs | Measure benefit; show generic activity shapes only, with no invented venues or availability. |
| “Not settled yet” check before paid retrieval | Define deterministic criteria and demonstrate fewer unnecessary searches without blocking valid plans. |
| Small local plan edits such as moving a time | Define exactly which edits require new evidence, votes or plan versions; preserve human review. Refinement uses cloud policy today. |
| Interpret free-text reactions locally | Explicit trigger/context disclosure, a schema, evaluation and confirmation before updating shared constraints. |
| On-device receipt reading | Verify image capability on the supported browser and preserve human review and integer-cent validation. This does not implement generated receipts. |
| Offline Explore or wallet writes | Define cached-data freshness and conflict/reconciliation semantics. Current server ledger invariants must remain authoritative. |
| Cross-group venue cache | Demonstrate demand, define evidence expiry and avoid cross-group private-data leakage. |
| Stronger inference provenance | Preserve whether the SDK reported a source or the wrapper derived it, then test diagnostics and ledger behaviour. Documentation changes do not implement this. |

## Excluded claims and approaches

- Unmeasured latency, token, OCR-saving or accuracy percentages. The synthetic
  eval page must be run and its exact environment recorded before reporting results.
- A single hard-coded “best” model or permanent free-tier entitlement. Models are
  settings; provider availability, pricing and quotas need independent validation.
- Sending private budget bounds or member origins to a cloud model to do ranking.
  The current ranking engine is server code, separate from inference.
- A guard that silently strips private data. The implemented field guard rejects
  undeclared field names; it is not a semantic prompt sanitizer.
- A universal Remote Config emergency stop. Hybrid settings are client-fetched,
  may retain enabled defaults on fetch failure and do not cancel in-flight work.
- Automatic booking or a model-generated promise that a venue is available.
- Treating connected calendar busy-block processing as Nano inference. Calendar
  integration is a separate server operation and has its own authorization path.

The original group AI host, multiple-plan chat cards and generated receipt
workflow remain unfinished. Existing suggestions, booking-review UI or receipt
OCR must not be used as evidence that those workflows are complete.
