# AI evaluation harness

`packages/ai/evals/cases.ts` contains synthetic, non-private cases for
ambiguity, conflicting constraints, missing/stale evidence, retrieved prompt
injection, duplicate triggers, and provider failure. `runner.ts` reports only
the declared sample size, pass count, valid-output rate, matched signals, and
missing signals.

The harness does not claim production quality or latency. A real evaluation
must record the exact model/provider, sample construction, prompt version,
input/output schema failures, hard-constraint failures, source support,
latency, token/search usage, and limitations. Toloka/Tendem work is optional,
requires an approved quote and grant ledger, and must not receive private chat
or become a live-host dependency.
