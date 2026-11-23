# Plan suggestions ("ask W for options")

Server side only. The screens are built separately against the contract below.

## Not verified

- **No live model or search call has been made.** Every test uses a fake `fetch` and hand-written fixtures (`packages/ai/src/suggestions/fixtures.ts`).
- The Tavily adapter (`apps/api/src/services/web-search.ts`) follows Tavily's commonly documented request and response shape. Nobody has checked it against the live service or the current API reference. If the shape is different, the fix stays inside `toResults` and the request body.
- `response_format: {type: "json_object"}` is sent to Nebius. Whether the configured NVIDIA model honours it has not been checked. Output that is not valid JSON fails the run safely.
- Every cap, timeout and size below is an untuned default.
- The instruction-quarantine filter is a heuristic. It catches the obvious attacks in the fixtures. The real defence is the gate: whatever the model was told, nothing survives that the source text does not back.

## Flow

1. A live member composing a plan calls `POST /groups/:id/suggestion-sets` with an optional description (max 300), an optional budget cap (cents per head), the headcount, the windows already chosen and an optional activity hint. The server checks the preconditions, creates the set (`generating`), a `host_runs` row and a durable job in one transaction, and responds `202`.
2. The worker (`plan_suggestions.generate`) checks every precondition again. It claims the run with a lease, then sends at most 3 web searches. A `host_actions` row (`web_search`) is written before the first search goes out. Results are deduplicated by URL, capped at 10, and stripped of sentences that sound like instructions to a model.
3. The worker writes a `host_actions` row (`model_call`), then calls the existing Nebius client (`nebiusChat`, shared with the assistant) for JSON. Limits: 1500 tokens, 45 s timeout.
4. The pure gate checks the answer. Only options it accepts are stored, together with `finish_host_run(...,'succeeded')` in one transaction. If no option survives, the set fails with a plain reason and nothing is stored.
5. The creator reviews the set privately and may remove options. They may refine it with a prompt of up to 300 characters, which produces a new version and is allowed 5 times. They may then share it. Sharing posts one chat message.
6. Members react to each option with `up` or `down`. The creator can choose one option, which becomes an ordinary plan the group votes on.

## Truth rules and how each is enforced

The gate lives in `packages/ai/src/suggestions/gate.ts`. It is pure code with unit tests (`gate.test.ts`) and an offline evaluation (`eval.test.ts`).

| # | Rule | Enforcement |
|---|---|---|
| 1 | Each option cites a URL returned in this run | `normaliseUrl` drops the fragment and trailing slash, then the URL must exactly match a returned result. Otherwise the option is dropped (`source_not_in_results`). |
| 2 | Venue name appears in that result | Case-insensitive, whitespace- and NFKC-normalised substring of the title and text. Otherwise the option is dropped (`venue_not_in_source`). The area is kept only if it also appears there. |
| 3 | Prices only from the source | `extractSgdAmounts` reads S$, SGD, bare `$` (not US$, HK$ or A$), "dollars", decimals, ranges and "from $X" as integer cents. Each model figure must be a whole number of cents and appear in that result's text, otherwise both bounds become null ("price not found"). If a sourced minimum exceeds the cap, the option gets `over_budget: true`; it is not dropped. The DB enforces non-negative values, min ≤ max, and that `over_budget` needs a price. |
| 4 | Availability never asserted | Allowed values are `not_checked` and `hours_listed`. The second requires a snippet of at most 200 characters that appears verbatim in the source. The DB has CHECKs for both values and the snippet shape. No `available` value exists. |
| 5 | Free text is safe | `title` is capped at 80 characters and `why_it_fits` at 240. Any currency amount or clock time missing from the source, and any of booked/reserved/confirmed/available/availability, triggers a fallback: the title becomes the venue name and `why_it_fits` becomes a neutral line. A DB CHECK refuses those words in stored copy. |
| 6 | Web text is data | The system prompt says so. Results are sent inside a delimited JSON block. Instruction-like sentences are removed from both what the model sees and what the gate checks, so an injected "$5" cannot back a price. Output must match the strict `ModelSuggestionsOutputSchema` (no unknown keys, at most 5 options); anything else fails the run. |
| 7 | Nothing unverified stored | If zero options survive, the set fails with "We couldn't find options we could back up with a source." Suggestions are written only from gate output. |

Adversarial fixtures cover each rule: an injected price, a URL that was never returned, an invented price, an invented venue, booking words, an extra `availability` key, and prose instead of JSON.

## What leaves WIBEZ

The `SuggestionBrief` type is the whole payload. It holds the description, budget cap, headcount, Singapore dates (dates only, derived from the windows, with no record of who picked them), activity hint, refine prompt plus previous option names, and the fixed location "Singapore". It never includes chat messages, member names or `member_planning_constraints`; a test asserts this on the actual outgoing bodies. Each set response lists these items in `sent_to_providers` for the disclosure line.

## Package split

- `packages/core/src/plan-suggestions.ts` holds the request bodies, response shapes, enums, the strict model-output schema, the chat-card meta schema and the typed client (`api.suggestions.*`). It sits in core because the API, the clients and the gate all use these schemas (CLAUDE.md rule 1).
- `packages/ai/src/suggestions/` holds the gate, money/time parsing, query and prompt builders, fixtures and the offline evaluation. All of it is pure and has no I/O.
- `apps/api` handles routes, the job, the Tavily adapter, audit and all Postgres access (rule 4). `@wibez/api` now depends on `@wibez/ai` through `workspace:*`.

## Flags and environment

`PLAN_SUGGESTIONS_ENABLED` defaults to off. The feature also needs `ASSISTANT_ENABLED`, `NEBIUS_API_KEY`, `NEBIUS_MODEL` (NVIDIA) and `NEBIUS_BASE_URL` (the existing assistant checks), plus `TAVILY_API_KEY`. `PLAN_SUGGESTIONS_GROUP_DAILY_CAP` defaults to 10.

## Limits

| Limit | Value |
|---|---|
| Searches per run | 3 queries, 5 results each, at most 10 results shown, 1500 characters of text per result, 10 s timeout each |
| Model call | 1500 max tokens, 45 s timeout, temperature 0.2 |
| Options per version | 1–5 |
| Refinements per set | 5 |
| Runs per group per Singapore day | `PLAN_SUGGESTIONS_GROUP_DAILY_CAP`, default 10 |
| Model requests per person per minute | 8, shared with the assistant (`admitModelRequest`) |
| Retries | durable job and `host_runs.max_attempts` are both 3. A search or model failure fails the version straight away with a plain reason, so no paid call is repeated automatically. A version still generating after 15 minutes is reported as failed. |

## Data model (migration 0032)

- `suggestion_sets` has these columns: `group_id`, `created_by`, `client_nonce`, `status` (generating · ready · failed · shared · chosen), `current_version` (0 until the first success), `generating_version` (non-null while a run is in flight), `refinements_used`, `description` and `refine_prompt` (personal), `budget_cap_cents`, `headcount`, `windows` (kept for the creator, never sent out), `candidate_dates`, `activity_hint`, `failure_reason` (first run failed), `last_error` (a refine failed and the previous version is still shown), `shared_at`, `shared_message_id`, `request_id`, `chosen_suggestion_id`.
- `suggestions` holds one row per verified option: `version`, `position`, `run_id`, `title`, `activity_type`, `venue_name`, `area`, `price_min_cents`, `price_max_cents`, `over_budget`, `availability`, `hours_snippet`, `source_url`, `source_title`, `source_sha256`, `checked_at`, `why_it_fits`, `removed_at`.
- `suggestion_reactions` is keyed on `(suggestion_id, user_id)` and holds `up` or `down`.
- Triggers do three things. A set can only be created by a live current member (P0024). A reaction needs a live current member and a shared set (P0024/P0025). When a membership ends, that member's unshared drafts are deleted.

### Departure and account deletion

A shared set is group content, like a plan, so it stays when its creator leaves. Reactions follow the vote rule: rows stay, but tallies count current members only. An unshared set is the creator's private draft, so the departure trigger deletes it. Account deletion (`purgeSuggestionPersonalData`) deletes unshared drafts and nulls `description` and `refine_prompt` on shared sets. It replaces the stored search queries with "removed on account deletion", because those queries were built from the creator's words. It also cancels in-flight runs; their jobs are removed by the existing payload `user_id` purge. The shared options and their sources stay.

## Audit

Every suggestion has a `run_id`. That run's `host_actions` rows hold:
- `web_search` input: the provider name and the exact queries. Output: the URL, title and `content_sha256` of each result shown to the model.
- `model_call` input: the model, `prompt_sha256` and the result URLs. Output: `response_sha256`, the accepted count and the dropped reasons.
- `share_suggestions` and `plan_from_suggestion`: the creator actions.

Each suggestion's `source_sha256` matches a result hash, which traces it to the exact text that was checked. Full page text is not stored: it is third-party content, it is large, and the hash plus URL plus stored snippet (hours) is enough to show what was checked. `host_runs.result` records drops and neutralised fields.

## Chat card meta contract

Share posts **one** `dev_messages` row. Its `kind` is `"host"`, its author is the creator, and its body reads "{name} shared N options suggested by W, the AI assistant." Its meta is:

```json
{ "card": "plan_suggestions", "set_id": "<uuid>", "version": 2, "option_count": 3 }
```

The client should render a suggestions card when `meta.card === "plan_suggestions"` (`SuggestionCardMetaSchema` in core) and load `GET /suggestion-sets/:set_id` to fill it. A refine of a shared set updates this same row's `meta` (`version`, `option_count`) instead of posting again. The message keeps its `created_at`, so polling clients do not see it again. Treat `version` as a hint, and refetch the set when the card is shown or refreshed. Retried shares never create a second card: the nonce is derived from the set id.

## API

All responses are `{ data }` or `{ error: { code, message } }`. Every route needs a session. When the flag is off, every route returns `503 plan_suggestions_disabled`. Platform admins get no special access.

### POST /groups/:id/suggestion-sets → 202

```json
{ "description": "Something active, not too loud", "budget_cap_cents": 3000, "headcount": 4,
  "windows": [{ "start": "2026-12-05T10:00:00+08:00", "end": "2026-12-05T13:00:00+08:00", "preference": 1 }],
  "activity_hint": "bowling", "client_nonce": "6b0c3f3e-7f55-4d1e-9a8a-0f5f3d7b3c11" }
```

The response is the set (below) with `status: "generating"`. Sending the same `client_nonce` again returns the same set. Errors: `invalid_body` 400, `group_not_found` 404, `not_a_member` 403, `group_archived` 403, `group_ai_disabled` 403, `assistant_disabled` / `assistant_not_configured` / `search_not_configured` 503, `suggestion_daily_cap` 429, `assistant_rate_limit` 429.

### GET /suggestion-sets/:id → 200

```json
{ "id": "…", "group_id": "…", "created_by": "…", "status": "ready", "current_version": 1, "generating_version": null,
  "refinements_used": 0, "refinements_left": 5, "description": "Something active, not too loud",
  "budget_cap_cents": 3000, "headcount": 4, "candidate_dates": ["2026-12-05"], "activity_hint": "bowling",
  "failure_reason": null, "last_error": null, "shared_at": null, "shared_message_id": null,
  "request_id": null, "chosen_suggestion_id": null, "is_creator": true,
  "sent_to_providers": ["your description", "the budget cap", "the headcount", "the candidate dates (not who picked them)", "the activity hint", "the location: Singapore"],
  "created_at": "…", "updated_at": "…",
  "suggestions": [{ "id": "…", "version": 1, "position": 0, "title": "Bowling night in Tampines", "activity_type": "bowling",
    "venue_name": "Strike Lane Bowl", "area": "Tampines", "price_min_cents": 550, "price_max_cents": 800, "over_budget": false,
    "availability": "hours_listed", "hours_snippet": "Open daily 10am to 1am", "source_url": "https://…", "source_title": "…",
    "checked_at": "…", "why_it_fits": "…", "removed": false, "reactions": { "up": 0, "down": 0 }, "my_reaction": null }] }
```

Until the set is shared, only the creator can read it; anyone else gets the same `404 suggestion_set_not_found` a non-member gets. After sharing, any current member can read it. `description` is only ever returned to the creator. Before sharing, the creator also sees removed options (`removed: true`); everyone else sees only the remaining ones. Poll while `generating_version` is non-null. Both null prices means "price not found". `hours_listed` means the source lists hours; it does not mean a slot is free.

### POST /suggestion-sets/:id/refine → 202

Body: `{ "prompt": "Cheaper, and indoors" }` (1–300 characters). Creator only. Errors: `suggestion_creator_only` 403, `suggestion_run_in_flight` 409, `refine_limit_reached` 409, `suggestion_already_chosen` 409, plus the start errors. Refine is allowed from `ready`, `failed` and `shared`. A failed refine keeps the previous version and sets `last_error`.

### DELETE /suggestion-sets/:id/suggestions/:suggestionId → 200

Creator only, before sharing. Returns the set. Errors: `suggestions_already_shared` 409, `suggestion_not_found` 404.

### POST /suggestion-sets/:id/share → 200

Creator only. The set must be `ready` with at least one remaining option. Sharing is idempotent. Errors: `suggestions_not_ready` 409, `no_options_left` 409, `group_ai_disabled` 403, `group_archived` 403.

### PUT /suggestions/:id/reaction → 200

Body: `{ "reaction": "up" | "down" | null }`. Any current member; shared sets only; current version only.

```json
{ "suggestion_id": "…", "reaction": "up", "reactions": { "up": 2, "down": 1 } }
```

Errors: `suggestion_not_found` 404 (non-member or not visible), `suggestions_not_shared` 409, `suggestion_outdated` 409, `group_archived` 403.

### POST /suggestion-sets/:id/choose → 201

```json
{ "suggestion_id": "…", "windows": [{ "start": "…", "end": "…", "preference": 1 }], "headcount": 4, "needs_booking": false }
```

Creator only. The plan is created through `createPlanForGroup()`, the same path `POST /groups/:id/requests` uses, with `source: "host"`. It carries `title`, `activity_type`, `venue_preference` set to the venue name, `budget_per_head_cents` set to the cap, and a description naming the source URL. The creator's vote is then cast through `castPlanVote()` as the composer casts it: `in`, every window, at the plan's version. The response is `{ "set": {…, "status": "chosen"}, "request": { …plan } }`. Retrying with the same option returns the same plan. Errors: `suggestion_already_chosen` 409, `suggestions_not_ready` 409, `suggestion_not_found` 404, plus the plan-creation errors (`invalid_body`, `group_archived`).

### GET /groups/:id/suggestion-sets → 200

Shared sets in the group, newest first, at most 20. Each entry is the set without `suggestions` and `description`, plus `option_count`. Non-members get `403 not_a_member`.

## Group switches

- **AI off** (`host_enabled = false`): start, refine and share are refused with `group_ai_disabled`, and the worker re-checks before calling out. Reading, reacting and choosing still work, because that content is already in the group.
- **Archived group:** members can still read; every write is refused with `group_archived`.

## Firebase AI Logic venue generation

Set `PLAN_SUGGESTIONS_PROVIDER=firebase` to use the existing browser Firebase AI Logic setup instead of Nebius for venue suggestions. Tavily remains server-side. The worker searches and stores a temporary creator-only prompt/evidence handoff on the active host run. The review screen claims the prompt, calls cloud Gemini through Firebase AI Logic and App Check, and submits raw output. The server validates it against its original search evidence before any option is published. The handoff is removed on completion, failure or requester deletion. Exclusive expiring claims prevent concurrent tabs from generating the same version at once; submission failures reuse the in-memory output instead of calling Gemini again.

`FIREBASE_SUGGESTION_MODEL` selects the model (default `gemini-3.5-flash-lite`). No Nebius key is needed for this venue path. The browser must stay open while generation runs. Native builds without Firebase AI Logic support report a failed generation; they do not publish fabricated options. Existing assistant chat still uses its separately configured provider.

In the composer, choosing booking opens W's search controls, and the main final-step action is **Find options with W**. New group owners can explicitly enable W there after reading the provider disclosure. Group AI stays off until they choose to enable it. Members see instructions to ask their group owner/admin. **Share my own plan without W** retains the manual path. Provider/setup failures remain visible instead of making the entry disappear.

## Check providers independently

Open `/dev/hybrid-check` in the main app during local development. **Test cloud Gemini (no device fallback)** calls Firebase with `only_in_cloud` and reports success only if Firebase reports `in_cloud` with a valid response. It makes one model call and never retries on the device. The result includes the model tested. **Test Tavily search** calls `/dev/provider-checks/tavily` through the signed-in API client, sends a fixed public query, and displays result titles, URLs, count and elapsed time. Provider keys stay on the server. The endpoint is unavailable in production and when development auth is off; each account may run it once per ten seconds. Passing these independent diagnostics does not prove the complete booking flow.
