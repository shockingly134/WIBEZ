# Satwik's progress

Updated 18 October 2026. This is the running progress log for Satwik's AI,
evaluation, deployment, and operations work. Secrets and account identifiers
are not stored here.

## Part 1 — access and baseline

## Status

| Task | Status | Evidence |
|---|---|---|
| D04 — provider SDK/API verification | Ready for review | Official provider documentation, account model discovery, and repository package manifests were checked below |
| D05 — grants, balances, and expiry | Blocked on account access | The plan contains proposed grant amounts, but no account ledger, issuance dates, balances, or expiry dates are available locally |
| D06 — native signing and distribution | Partial: app identifiers/assets are present; build/distribution access is unverified | Xcode command-line tools are present, but full Xcode/simctl, Android SDK/adb, EAS CLI, and developer-account evidence are absent |
| D10 — live Nemotron capability proof | Ready for review | Live model listing, plain completion, and JSON-mode completion succeeded; the credential is not stored |
| R06 — interview two organizers/participants | Blocked on the prerequisite interview template and real participants | No interview was fabricated; evidence must come from two consented conversations |

## D04 — verified provider patterns

| Provider | Verified request pattern | Repository compatibility gap |
|---|---|---|
| Nebius Token Factory | OpenAI-compatible client contract with `baseURL=https://api.tokenfactory.nebius.com/v1/`; `GET /v1/models`; chat completions | `packages/ai` now has a server-only native-fetch adapter; external OpenAI SDK installation remains optional |
| Nebius structured output | `response_format` supports `json_schema` or `json_object`; model support must be checked per model card | Adapter supports JSON mode and has injectable tests; domain host schemas are still next |
| Tavily | `POST https://api.tavily.com/search` with bearer auth; use bounded `max_results`, explicit search depth, and `include_usage` | No Tavily client/adapter or API key is configured |
| LangSmith | Use `wrapOpenAI` for the OpenAI-compatible provider and `traceable` around surrounding logic; redact inputs first | No LangSmith dependency, tracing configuration, or redaction layer exists |

Sources: [Nebius quickstart](https://docs.tokenfactory.nebius.com/quickstart),
[Nebius model listing](https://docs.tokenfactory.nebius.com/api-reference/models/list-models),
[Nebius structured output](https://docs.tokenfactory.nebius.com/ai-models-inference/json),
[Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search),
and [LangSmith OpenAI-compatible tracing](https://docs.langchain.com/langsmith/trace-with-openai-compatible).

### Live Nebius discovery and proof

The authenticated model listing returned these Nemotron-family IDs:

- `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`
- `nvidia/Nemotron-3_5-Lightning`
- `nvidia/Nemotron-3-Ultra-550b-a55b`
- `nvidia/nemotron-3-super-120b-a12b`
- `nvidia/Nemotron-3.5-Super-VL`

The selected capability-proof model was
`nvidia/nemotron-3-super-120b-a12b`.

Results from the live account:

- Plain chat completion: succeeded with `finish_reason=stop`; response marker `WIBEZ_NEBIUS_PROOF`.
- Plain completion usage: 41 completion tokens, 41 prompt tokens, 82 total.
- JSON-mode completion: valid JSON returned with `proof=WIBEZ_JSON_PROOF` and `finish_reason=stop`.
- JSON-mode usage: 33 completion tokens, 44 prompt tokens, 77 total.

The first 32-token probe was intentionally not counted as the proof because the
model used the entire output budget for reasoning and emitted no visible content.

## D05 — credit inventory

These are planning allocations from the current team plan, not verified account
balances:

| Grant | Planned use | Verified account facts |
|---|---|---|
| Nebius Token Factory — $25 | Nemotron implementation, evaluation, judging reserve | Unknown: issuance, balance, expiry, eligible charges |
| LangSmith — $100 | Redacted traces and evaluation | Unknown: redemption, eligible plan/charges, expiry |
| Tavily — $25 | Public venue evidence | Unknown: redemption, balance, expiry, rate/credit policy for this grant |
| Toloka — $50 | Synthetic/redacted quality pilot | Unknown: redemption, quote, commission, expiry |
| Tendem — $50 | One bounded UX/public-evidence review | Unknown: redemption, quote, eligible use, expiry |

No provider key, grant email, billing record, or account console export is
present in the repository or environment. The reserve is therefore unassigned
until issuance and expiry are confirmed. Do not treat the planning amounts as
spendable funds.

## D06 — native build/distribution baseline

The mobile app declares:

- iOS bundle identifier: `com.wibez.app`
- Android package: `com.wibez.app`
- Expo SDK: `~53.0.0`
- Expo Router: `~4.0.0`
- React Native: `0.76.5`
- Required icon, splash, adaptive-icon, and favicon assets are present under `apps/mobile/assets/`

Local checks:

- Node is available (`v26.0.0`).
- Xcode command-line tools are selected, but full Xcode is not installed/active; `xcodebuild` cannot run and `simctl` is unavailable.
- Android `adb` is unavailable.
- EAS CLI, Fastlane, pnpm, and workspace dependencies are unavailable locally.
- No Apple Developer, Google Play, EAS, signing, or distribution account evidence is available.

Fallback: retain the browser judge path and use a test build from a machine with
full Xcode/Android SDK and the team's signing accounts. Native store publication
is not required for the hackathon judge path.

## D10 — live proof completed

The model-list request and two bounded server-side completions were run from an
authenticated environment. Exact model IDs, response status, finish reasons,
and measured usage are recorded above. The API key was passed transiently and
was not written to the repository, environment files, logs, or this document.

## Part 2 — provider foundation

Updated 18 October 2026.

| Task | Status | Evidence |
|---|---|---|
| A09 — retrieval claims, freshness, and tool limits | In progress | Added bounded public-query policy, Tavily adapter, evidence mapping, source/checked-time rules, and injection boundary; API/domain integration remains |
| A10 — compatible native runtime/build policy | Review | Added `docs/architecture/NATIVE-RUNTIME-POLICY.md`; Expo/RN versions and native blockers are recorded in Part 1 |
| F01 — align Expo/RN/Router versions | Not started | Requires package-manager bootstrap and dependency installation |
| F02 — native assets/configuration/builds | Blocked | Assets/configuration are present; full native toolchain/account proof is still unavailable |
| F11 — CI typecheck/lint/test/secret checks | In progress | Existing Postgres CI now includes the tracked-file secret scanner; full hosted CI remains to be observed |
| F12 — server-only Nebius adapter and capability tests | In progress | Added `packages/ai/src/nebius.ts` with model listing, completions, JSON mode, timeout, safe errors, and injected tests |
| F13 — redacted tracing foundation | In progress | Added metadata-only tracing for Nebius/Tavily; LangSmith transport wiring remains pending account/dependency setup |
| I13 — domain HTTPS and platform association | Blocked | Requires domain/DNS and native account access |

## Part 2 — implementation batch completed on the Satwik branch

The branch is `codex/satwik/F12-F13-nebius-provider-foundation`, tracking the
same remote branch. The current implementation adds:

- `packages/ai/src/retrieval.ts`: server-only Tavily client with bounded public
  queries, privacy rejection, no raw page content, usage capture, safe errors,
  and evidence conversion.
- `packages/ai/src/constraints.ts` and `host-output.ts`: explicit hard/soft/
  unknown constraint vocabulary and validation requiring two or three sourced
  candidates or a clarification response.
- `packages/ai/src/tool-policy.ts`: one allowlisted public-search tool and
  retrieved-instruction stripping.
- `packages/ai/src/budget.ts` and `host.ts`: per-run/global budget stop controls,
  idempotency-key deduplication, bounded retry lifecycle, and safe state
  transitions for the API/DB integration to persist.
- `packages/ai/evals/`: synthetic cases and a small reporting harness for
  ambiguity, conflicts, evidence, injection, duplicate triggers, and provider
  failure. It reports declared sample size and results without inventing live
  quality or latency numbers.
- `.github/workflows/ci.yml`, `tools/check-secrets.mjs`, and
  `docs/runbooks/CI-AND-SECRETS.md`: CI secret guard before migrations and
  tests.
- `apps/api/src/services/ai-provider.ts`, `apps/api/src/env.ts`, and
  `/readiness`: server-only provider construction and redacted readiness
  metadata. Missing credentials produce an unavailable provider rather than a
  fake fallback; keys are not returned by the endpoint.
- `docs/architecture/AI-RETRIEVAL-AND-HOST-POLICY.md` and
  `docs/architecture/NATIVE-RUNTIME-POLICY.md`: reviewable policy decisions and
  remaining integration gates.

Verification on 18 October 2026: production AI sources typecheck with the
temporary TypeScript 5.6.3 toolchain; 12 AI/evaluation tests pass with
temporary Vitest 2.1.9; `tools/check-secrets.mjs` passes against 241 tracked
text files; `git diff --check` passes. The full workspace CI still requires the
team's pnpm/bootstrap, database, and native/runtime environments.

### F12/F13 implementation notes

- The adapter uses Node's server-side `fetch`; the API key is never accepted by
  mobile-facing types or placed in a client bundle.
- Requests support model selection, bounded token output, temperature, JSON
  object mode, and strict JSON-schema mode.
- Errors are status-coded and do not echo provider response bodies or keys.
- Trace events contain provider, model, timing, message count, character counts,
  finish reason, usage, and error code only. Message content and search/private
  group data are intentionally absent.
- Tests use an injected fetch implementation so provider behavior can be tested
  without spending credits.
