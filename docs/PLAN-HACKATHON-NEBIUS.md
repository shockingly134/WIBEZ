# WIBEZ: Nebius hackathon implementation and production plan

> Historical October Nebius event plan and provider/credit research. Its schedule, scaffold status, Firebase/Firestore proposals and age gate do not describe the current beta. The active planning implementation uses Firebase hybrid inference; start with the [documentation index](README.md), [architecture](ARCHITECTURE.md) and [hybrid specification](hackathon/HYBRID-INFERENCE.md). The optional general assistant still has a separate Nebius path. The original research below is retained as dated evidence, not current provider pricing or eligibility advice.

Prepared 5 October 2026. Planning only; the integrations and acceptance tests described below have not been implemented or passed.

## Outcome and recommendation

Enter the Best Apps and Agents track with this proposition: **WIBEZ turns a messy friend-group conversation into a sourced activity plan the group can agree on.** Preserve the group-first iOS/Android product, email/password beta, server-side 18+ gate, and host that responds only when mentioned or explicitly asked.

Build one complete path: sign in, create a group, invite a friend, chat, ask the host, compare two or three supported options, vote, and save a shared plan. Start with a few known Singapore friend groups and one neighbourhood. Include an indoor fallback for court-sport planning; do not attempt the entire concierge business before submission.

The project fits because group coordination needs constraint reasoning and current information. Its competitiveness depends on showing that reasoning, useful evidence, and an understandable shared decision. A generic activity chatbot would be a weak entry. There are no recorded real concierge trials yet, so claims of demand must come from new observations.

The repository is an early scaffold: `apps/api/src/index.ts` serves health only, `packages/ai/src/host.ts` exports a version constant, and the mobile dependencies are inconsistent. Auth, invites, realtime chat, and the host require implementation. The dated schedule below is historical; use the four-person team plan's dependencies and acceptance gates. Developer-account status still needs verification.

## Eligibility, deadline, and submission

The matching event is the [Nebius x NVIDIA Global AI Hackathon](https://nebiusglobalaihackathon.devpost.com/). Its [rules](https://nebiusglobalaihackathon.devpost.com/rules) set the cutoff at **30 October 2026, 10:00am PDT: 31 October, 1:00am Perth**. Target submission on 29 October. A runtime Token Factory call qualifies; separate Nebius app hosting is optional. Use an NVIDIA open source model. Existing work is permitted with substantial new work documented. Keep free judge access through **15 December, noon PST: 16 December, 4:00am Perth**.

Deliver a working demo/test build, public repository with an open source license and setup README, English submission, public YouTube demo under three minutes, track selection, vendor/model feedback, and a description of the new work. Preserve the August scaffold baseline and identify the October additions. Record the submission URL and confirmation.

## Scope and demo story

Example: four friends propose Saturday badminton; one has a lower budget, one cannot arrive until evening, and another asks for an indoor alternative. The host extracts explicit constraints, asks about an unresolved date or location, retrieves relevant public venue information, and proposes options with evidence and remaining unknowns. Members vote; everyone sees the same selected plan.

Acceptance requires actual multi-user state, actual Nebius inference, and actual Tavily retrieval. Show one disagreement being resolved and one unknown being handled honestly. Clearly distinguish listed prices, estimated costs, unknown availability, and confirmed bookings. There are no confirmed bookings in this slice.

Defer payments, booking automation, concierge queue, receipts, matchmaking, public feed, reliability scoring, and venue partnerships. Native release review and optional human-service integrations must not become dependencies of the core demo. If native judge distribution is blocked, add a small browser demo using the same API and host; retain iOS/Android builds as the product target.

## Architecture and model choices

- **Expo mobile:** group list, invite flow, chat, host request, shared plan card, and votes. Use the installed UI/UX skill during interface implementation. Show sources and missing details inside the card.
- **Firebase Auth / Firestore:** identity and realtime messages. Keep Postgres membership authoritative; mirror membership for Firestore rules with retries and reconciliation.
- **Hono API / Postgres:** authorization, groups, invites, plans, votes, host runs, and budgets. Keep all provider keys and privileged database access here.
- **`packages/ai`:** a small typed planning service using Nebius's OpenAI-compatible interface. The existing Anthropic package is a stub, so implement the documented Nebius client directly rather than expanding it.
- **Nemotron 3 Nano:** inexpensive constraint extraction where evaluation supports it. **Super:** generate and compare plans. **Ultra:** optional escalation for difficult conflicts only if it measurably improves results.
- **Tavily:** public venue evidence. **LangSmith:** redacted traces and evaluation. **Toloka / Tendem:** bounded development-time review, outside the interactive request path.

Begin with a single Super call to prove the useful result. Add Nano extraction after measuring quality and cost; extra routing is not required for qualification. Database queries and votes stay deterministic. Do not spend tokens on ordinary chat or run an unrestricted agent loop.

Cap each host run initially at four model calls, two basic searches, and one bounded repair attempt within that call limit. Bound context and output, measure reasoning-token usage, use timeout and limited retry policies, and apply per-user/per-group rate limits plus a global spending stop. Idempotency uses the initiating message ID. Model output is untrusted until validated.

Token Factory credits fund inference. Do not assume they fund AI Cloud compute. If later deploying Hono to a Nebius Serverless Endpoint, copy the [endpoint quickstart](https://docs.nebius.com/serverless/quickstart/endpoints) and price it separately. [Endpoint billing](https://docs.nebius.com/serverless/pricing-quotas) includes allocated running compute even while idle; [local storage is ephemeral](https://docs.nebius.com/serverless/overview). Keep persistent state in managed databases. This deployment is optional for the submission.

## Phase 0 — documentation discovery and account proof, 5 October

**Implement:** Read the cited documentation and inspect installed package versions before feature edits. Register/redeem available grants, record issuance/expiry/eligible charges, enable usage alerts, and discover available model IDs. Record the August scaffold commit and current changes. Check native developer accounts and distribution paths immediately. This plan does not authorize publishing the submission or accepting paid task quotes automatically.

**Allowed APIs and copy locations:**

| Service | Verified pattern to copy | Source |
|---|---|---|
| Nebius | `GET /v1/models`; `new OpenAI({baseURL, apiKey})`; `client.chat.completions.create({model, messages})` | [Model listing](https://docs.tokenfactory.nebius.com/api-reference/models/list-models); [JavaScript quickstart](https://docs.tokenfactory.nebius.com/quickstart) |
| Nebius tools | `tools[].function.parameters`; `message.tool_calls`; tool results with `role: "tool"` and `tool_call_id` | [JavaScript function-calling example](https://docs.tokenfactory.nebius.com/ai-models-inference/function-calling) |
| Nebius structured output | `response_format` with `json_schema` or `json_object`, subject to selected model support | [Structured-output examples](https://docs.tokenfactory.nebius.com/ai-models-inference/json) |
| LangSmith | `wrapOpenAI` from `langsmith/wrappers/openai`; `traceable` for surrounding logic | [TypeScript provider example](https://docs.langchain.com/langsmith/trace-with-openai-compatible) |
| Tavily | `POST https://api.tavily.com/search`, bearer authentication, `search_depth`, `max_results`, `include_usage` | [Search request and response](https://docs.tavily.com/documentation/api-reference/endpoint/search) |
| Auth / chat | Native Firebase modular Auth APIs, Admin `verifyIdToken`, native Firestore listeners, emulator rule tests | [Existing Phase 0 discovery](PLAN-GROUPS-INVITES-CHAT.md#phase-0-documentation-discovery-and-design-contract) |
| Toloka | Template project, dataset upload, forecast review, export results | [Template cookbook](https://platform.toloka.ai/docs/cookbook/preset-project/); [CLI](https://platform.toloka.ai/docs/integration/cli/) |
| Tendem | UI task quote and approval; optional remote MCP at `https://mcp.tendem.ai/mcp` | [Official MCP guide](https://tendem.ai/blog/tendem-mcp-for-agent-builders); [examples](https://github.com/Toloka/tendem-mcp/tree/main/examples) |

Nebius's general base URL is `https://api.tokenfactory.nebius.com/v1/`; the cookbook also shows a US regional endpoint. Use the endpoint supported by the account and model. Super's documented ID is `nvidia/nemotron-3-super-120b-a12b`; Nano ID casing differs across examples, so use the actual `/v1/models` result. Copy from the [Nemotron cookbook](https://github.com/nebius/token-factory-cookbook/tree/main/models/nemotron), then verify against the account.

**Verify:** Model discovery and one real completion succeed; provider usage is visible; grants and expiry are recorded without storing secrets in Git; native distribution has a documented path.

**Guards:** Do not invent SDK helpers or normalize model IDs. Do not assume every model supports every JSON-schema or reasoning parameter. Check the selected artifact's license before production; current vendor license labels differ. Do not assume partner balances are transferable.

## Phase 1 — working AI planning proof and runtime, 5–7 October

**Implement:** Copy Nebius's JavaScript quickstart into a server-only adapter in `packages/ai`. Define shared Zod contracts for constraints, candidate options, sources, unknowns, and a plan version in `packages/core`. Use synthetic chat to produce a validated draft through an authenticated development path. Wrap calls with LangSmith after redacting inputs. Align Expo dependencies and create native Firebase development builds following the existing first-milestone plan.

**References:** Phase 0 APIs; [chat-completion reference](https://docs.tokenfactory.nebius.com/api-reference/inference/create-chat-completion); [Expo upgrade walkthrough](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/); [Expo Firebase guide](https://docs.expo.dev/guides/using-firebase/); existing plan Phases 1–2.

**Verify:** Ten synthetic examples produce valid plans or explicit clarification; one missing date stays unknown; malformed output cannot be saved; provider keys never enter a mobile bundle; fresh typecheck succeeds; native development builds launch on both platforms.

**Guards:** Do not claim successful integration from a mocked response. Do not log private chat into traces by default. Do not postpone inference proof until after all mobile work. Avoid treating Expo Go as verification of native Firebase.

## Phase 2 — real groups, invites, and chat, 8–12 October

**Implement:** Copy the Auth, Hono middleware, Drizzle transaction, Firestore rules, and invite-link patterns in first-milestone Phases 2–4. Build email/password sign-in, verification/reset, server age gate, group creation, atomic invite acceptance, and two-device messaging. Add authoritative membership checks and a recoverable Firestore membership mirror. Obtain a domain and configure association files for native invite links.

**References:** [Existing implementation plan](PLAN-GROUPS-INVITES-CHAT.md); [Firebase token verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens); [Drizzle transactions](https://orm.drizzle.team/docs/transactions); [Firestore rule tests](https://firebase.google.com/docs/firestore/security/test-rules-emulator); [iOS links](https://docs.expo.dev/linking/ios-universal-links/); [Android links](https://docs.expo.dev/linking/android-app-links/).

**Verify:** Two real accounts join one group and exchange messages; revoked/expired invites fail; accepting twice creates one membership; unauthorized users cannot read chat or invoke the host; membership-removal failure/retry is observable. Confirm both iOS and Android access.

**Guards:** Firestore cannot consult Postgres rules. Never make signed-in users globally authorized. Never trust UID/role/verified-email fields from client payloads. Do not use the discontinued Firebase Dynamic Links service. Keep invite previews free of private conversations.

## Phase 3 — sourced shared plans and decisions, 13–17 October

**Implement:** Authenticate an explicit host request with its stored message ID and verify the trigger. Give the host only authorized recent context. Extract budget in integer cents, date/time, neighbourhood, headcount, and explicit preferences; preserve conflicts rather than inventing consensus. Copy Tavily's basic search request with `max_results: 5`, `auto_parameters: false`, and `include_usage: true`. Search public constraints, excluding identities and raw chat. Prefer official venue pages; retain URLs, evidence excerpts, and checked time. Return two or three candidate options, show unknown availability, and collect per-member votes against a plan version. Save a selected plan only after the user/group decision.

**References:** [Tavily Search](https://docs.tavily.com/documentation/api-reference/endpoint/search); [Tavily Extract](https://docs.tavily.com/documentation/api-reference/endpoint/extract) if search snippets lack necessary evidence; Nebius tool/structured-output docs in Phase 0; first-milestone Phase 5 for trigger/idempotency rules.

**Verify:** Normal conversation makes no provider calls; duplicate trigger creates one response; a conflicting budget triggers clarification or a compatible option; factual claims have sources; rejected or stale plan versions cannot silently overwrite a voted plan; timeout offers retry; web-page prompt injection cannot invoke unauthorized tools.

**Guards:** Search results do not prove live slots or a binding quote. Treat retrieved text as data, never system instructions. Tool names and arguments are allowlisted and validated by the backend. Do not let a model vote for members, promise booking, or spend on Tendem tasks. Cache public venue evidence briefly by public constraints, never private group context across groups.

## Phase 4 — quality evidence and native beta, 18–22 October

**Implement:** Copy LangSmith's [evaluation quickstart](https://docs.langchain.com/langsmith/evaluation-quickstart) to create a dataset and evaluate host outputs. Cover ambiguous dates, contradictory budgets, missing prices, stale sources, unavailable venues, prompt injection, and retries. Compare Super alone with Nano plus Super on the same cases. Test Ultra on difficult cases only. Run a small Toloka pilot using synthetic/redacted examples; expand within an approved all-in quote. Obtain one Tendem UX or venue-evidence review if grant/turnaround permits. Arrange native beta distribution now, and observe several known friend groups.

**References:** LangSmith provider wrapper and evaluation docs; [Toloka template](https://platform.toloka.ai/docs/cookbook/preset-project/); [Toloka billing](https://platform.toloka.ai/docs/explanation/pricing-and-billing/); [Tendem guide](https://tendem.ai/blog/tendem-mcp-for-agent-builders); [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/).

**Verify:** Record model, prompt version, cost, latency, schema failures, constraint violations, and source support. Target at least 95% valid outputs across a declared evaluation set; require zero fabricated booking confirmations and zero unauthorized group access. Human reviewers score usefulness and constraint satisfaction blind to model name. Report sample size and failures. Record real behaviour in `FIELD_NOTES.md` separately from synthetic evaluations.

**Guards:** Goals are not achieved metrics. LLM judging alone is not human validation. Model-as-judge calls consume inference credits separately. Do not submit private conversations to crowd reviewers. Do not rely on full public App Store review to meet the hackathon deadline.

## Phase 5 — usability and failure handling, 23–26 October

**Implement:** Fix observed friction in invite acceptance, chat, source display, plan edits, and voting. Add loading/timeout/retry states, host flags, budget controls, and clear error reporting. Hide incomplete product surfaces from the demo navigation. Prepare an independent judge path with test accounts and seeded fictional conversations. If needed, implement the small shared-backend browser demo. Keep working native builds and the demo available through judging.

**References:** Existing first-milestone Phase 6, Expo link guides, [Nebius rate limits](https://docs.tokenfactory.nebius.com/ai-models-inference/rate-limits), and the installed UI/UX skill during interface work.

**Verify:** A new tester completes the path without coaching; app handles provider 429/timeout; global host disable works; hard spending limit stops new calls; judge instructions work on a clean device/browser; no dev account switcher ships.

**Guards:** Native store-account/review delays must be surfaced early. A replay video can supplement a live test but cannot replace a functioning application. Never seed fake testimonials or claim mock chats are real usage.

## Phase 6 — final verification and submission, 27–29 October

**Implement:** Read the final code against the cited APIs. Add README setup, architecture, exact NVIDIA model, Nebius runtime evidence, cost methodology, known limitations, license, and changes since the August baseline. Record a roughly 2:45 public YouTube demo: problem, two-user flow, disagreement resolution, sourced plan/vote, technical evidence, and measured results. Prepare feedback and Devpost material. Review the concrete submission before publishing; submit by 29 October, leaving 30 October for correction.

**References:** Event submission requirements above; every phase's source docs; root scripts and first-milestone final verification checklist.

**Verify:** Run uncached typecheck and applicable tests. Run authorization, invite-concurrency, Firestore-rules, host-idempotency, and adversarial-output tests. Repeat physical iOS/Android acceptance flow. Check for exposed keys, stale Anthropic runtime calls, unrestricted Firestore rules, fake booking claims, and release emulator configuration. Confirm live Nebius and Tavily calls. Verify public source/video access and working judge instructions. Record submission confirmation.

**Guards:** Cached success is not a fresh test. Do not claim the current planning work passes future gates. Continue preserving demo availability through judging, with paid fallback if credits expire.

## Credit strategy: maximize useful work

The user's email offers **US$250 across five separate services**. This is not a pooled hosting budget. Claim grants, verify eligible charges, then spend on measured improvements. Free allowances may cover some services; consuming every balance is not a success criterion.

| Credit | Planned use | Spending control |
|---|---|---|
| Nebius Token Factory $25 | Nemotron development, model comparisons, demo and judging | Illustrative allocation: $5 proof, $8 implementation/evaluations, $2 final rehearsals, $10 reserve. Use actual usage; revise reserve for judging. |
| LangSmith $100 | Host/search/validation traces, regression datasets, latency and cost comparisons | Start on an appropriate free/developer plan; verify grant eligibility before upgrading. Retain sanitized failure examples. It does not pay Nebius inference. |
| Tavily $25 | Current public venue research and evidence retrieval | Basic search by default; cache public results briefly. Suggested $10 development, $5 trials/rehearsals, $10 reserve. Avoid expensive Research calls. |
| Toloka $50 | Human evaluation of synthetic plans and source fidelity | Pilot first; request an all-in forecast under the grant. Aim for 30–50 cases only if the quote permits; reduce volume rather than exceed budget. |
| Tendem $50 | One bounded UX review or public venue research brief | Require a quote, deliverable, and deadline. Keep it outside live host requests. No automated paid-task approval. |

The email spells “Tandem”; the [official partner is Tendem by Toloka](https://nebius.com/solutions/tendem). Confirm redemption goes to that service.

[LangSmith supports direct OpenAI-compatible tracing](https://docs.langchain.com/langsmith/trace-with-openai-compatible), so using its grant does not require a LangChain orchestration framework. Check [current plan allowances](https://www.langchain.com/pricing) before spending. Trace redacted metadata and approved examples, rather than complete real group chats.

[Tavily pricing](https://docs.tavily.com/documentation/api-credits) lists 1,000 free API credits monthly, one credit per basic search, two per advanced search, and pay-as-you-go at $0.008 per credit. At that rate, $25 corresponds to about 3,125 basic searches, subject to grant redemption terms. Extraction and retries add cost. Disable automatic parameter selection when predictable basic-search cost matters.

[Toloka billing](https://platform.toloka.ai/docs/explanation/pricing-and-billing/) includes expert payout plus a 33% commission, with quality-control/onboarding charges where applicable. Example only: 50 cases, two ratings each, a hypothetical $0.20 payout gives $26.60 before additional charges. Actual prices and available workforce require a platform quote.

Tendem is useful for a bounded expert deliverable. Its [MCP guide](https://tendem.ai/blog/tendem-mcp-for-agent-builders) describes priced tasks and approval; some wrappers automatically approve below a configured cap. Use manual approval for this plan. Credit does not guarantee a particular task volume or turnaround.

The [Builder Programme terms](https://nebius.com/builders-terms-and-conditions), sections C and H, say the listed promotional credits expire 90 days from issuance and restrict Programme credits to prototyping/experimentation rather than production or revenue-generating use. Check each additional partner grant separately. An early issuance may expire before judging ends; arrange a paid fallback without relying on a new grant.

## Cost illustration and production path

[Advertised Nemotron rates](https://nebius.com/services/token-factory/models/nvidia-nemotron-models-inference) per million input/output tokens are Nano $0.06/$0.24, Super $0.30/$0.90, and Ultra $1.00/$3.00. Assuming exactly 4,000 input and 1,000 chargeable output tokens per call, a Nano plus Super pair costs **$0.00258**. One thousand such pairs cost **$2.58**; two basic Tavily searches per plan add **$16** at pay-as-you-go rates. The combined **$18.58** is an illustration, excluding extra reasoning, retries, extraction, tracing, infrastructure, and human work. Measure real runs before forecasting.

Production is feasible with the proposed architecture, but the current repository is not production ready. After the hackathon:

1. **Validate repeat use:** recruit about five known groups, observe a real outing, and check whether at least two independently return to plan again. Treat this as a learning threshold, not proof of market demand. Measure invitation success, time to agreed plan, corrections, and repeat group use.
2. **Fund the runtime:** move to paid provider usage permitted for production. Budget API hosting, Postgres, Firebase usage, storage, domain, native developer/build services, and operational support separately. Current credits do not cover the whole stack. Paid human concierge work requires its own unit economics.
3. **Harden data and access:** strengthen membership revocation/reconciliation, job recovery, invite atomicity, backups and restore proof, idempotency, rate limits, monitoring, key rotation, and support procedures. Resolve the existing SQL guard/RLS issues before a deployment claims database-level security.
4. **Prepare public mobile release:** define account deletion and data retention, AI processing disclosure/consent, redacted telemetry, report/block flows, and moderation/support for user-generated chat. [Apple's review guidelines](https://developer.apple.com/app-store/review/guidelines/) address user-generated content and privacy. Review the current Android distribution requirements during release preparation as well.
5. **Grow the business in stages:** validate shared planning first. Add the human booking queue only after actual demand and sustainable admin throughput are observed; add money flows with tested state transitions. Keep model suggestions separate from verified prices, payments, and booking confirmations.

The affordable inference example supports experimentation. It does not establish profitability: adoption, search usage, infrastructure, acquisition, support, and human booking labour remain material unknowns.

## Open questions and fallback decisions

- Team and task ownership: confirmed in the four-person team plan. Estimate individual tasks after owners inspect them; the dated schedule is superseded.
- Developer accounts: check immediately. Preserve time for native build and distribution hurdles; browser judge access can provide a practical backup.
- Credit grants: issuance dates, eligible LangSmith charges, and Toloka/Tendem redemption are not yet verified in the user's accounts. Do not send keys in chat.
- Account-specific inference: available model IDs, region, schema support, and measured latency require live proof in Phase 0.

## Completion evidence to retain

Save the model/configuration chosen, evaluation dataset and honest results, human-review rubric and quote, sanitized field notes, tested native builds, judge instructions, source baseline and change summary, credit/paid-fallback plan, demo video, and submission confirmation. Keep the product reproducible and accessible through judging.
