# Plan suggestions with browser inference

Updated 21 November 2026. The API searches with Tavily and validates suggestions. The creator's browser runs Firebase AI Logic. No planning model call is made by the API worker. Start, refine, polling, review, sharing, reactions and choosing keep their existing paths. The merged review screen uses the claimed-generation protocol described below. Live model access and App Check still require environment validation.

## Generation flow

1. A live group member starts `POST /groups/:id/suggestion-sets` with `StartSuggestionSetSchema`. The API checks the global feature flag, group AI switch, archive state, search configuration and rate/daily caps. It creates the set, host run and durable job atomically. A repeated client nonce returns the existing set. The new version starts in `searching`.
2. The job rechecks access and claims the run. It logs `web_search` before making up to three basic Tavily searches. Results are deduplicated, stripped of instruction-like sentences, limited to ten, and bounded to 1,500 characters each.
3. The worker rechecks membership and group settings under transaction locks, stores the exact prepared sources in `suggestion_run_sources`, writes a dispatching `model_call` audit and hands the lease to `client:<set>:<version>` for 15 minutes. It sets `generating_stage = awaiting_model` and returns. A replayed job does not repeat searches during this stage.
4. Polling `GET /suggestion-sets/:id` returns `needs_model: true` only to the creator while awaiting a model. Only that browser fetches `model-input`, executes Firebase AI Logic, and submits `model-output` or `model-failed`. The browser must guard execution by set/version (including repeated polls) so it does not start duplicate paid model calls. The API guarantees first completion wins; it cannot prevent a browser from independently making duplicate model calls.
5. The API locks the set, rechecks access, switches, stage, version and lease, then validates against its own stored sources. Successful publication, run completion, audit updates, source deletion and replacement of a shared card's metadata are atomic. A failed refinement retains the old version and sets `last_error`.

## Browser handoff contract

All responses use `{ data }` or `{ error: { code, message } }`. Every endpoint requires authentication and the planning feature flag. Responses use `Cache-Control: no-store`.

| Endpoint | Body | Result |
|---|---|---|
| `POST /groups/:id/suggestion-sets` | Existing `StartSuggestionSetSchema` | 202, the set with a generating version |
| `POST /suggestion-sets/:id/refine` | `{ prompt }`, 1–300 characters | 202, the same set generating its next version; at most five refinements |
| `GET /suggestion-sets/:id/model-input` | None | `{ version, system, prompt, schema }` |
| `POST /suggestion-sets/:id/model-output` | `{ version, raw, source, model }` | The set after validation/publication or safe failure |
| `POST /suggestion-sets/:id/model-failed` | `{ version, code }` | The set after immediate failure of this version |

`raw` is a JSON string of at most 20,000 characters. `source` is `ON_DEVICE` or `IN_CLOUD`. `model` is a nonempty label of at most 80 characters. Both are recorded as **client-reported**, not verified inference provenance. Failure codes are `no_model` or `model_error`; never send provider error bodies or private notes.

All three handoff endpoints return 404 to non-creators (including other members of a shared set and platform admins). Wrong version, wrong stage, expired lease and duplicate completion return 409 `suggestion_model_not_pending`. Archived groups and group AI-off return 403; global feature-off returns 503. An otherwise valid model answer that fails the schema or evidence gate completes the version as failed and returns the resulting set with HTTP 200.

`schema` is standard JSON Schema (`SUGGESTIONS_RESPONSE_SCHEMA`), with all option fields required strings, no null values and at most eight options (`SUGGESTION_MAX_OPTIONS`; the card shows three and holds the rest for Show more). Use it as Chrome's response constraint; the Firebase client integration must configure the equivalent structured-output schema supported by its SDK. Do not send the JSON Schema blindly as a Firebase-specific Schema object if the SDK expects its own schema types.

```json
{
  "version": 1,
  "raw": "{\"suggestions\":[{\"title\":\"Bowling night\",\"activity_type\":\"bowling\",\"venue_name\":\"Strike Lane Bowl\",\"area\":\"\",\"source_url\":\"https://example.sg/bowling\",\"price_min_sgd\":\"5.50\",\"price_max_sgd\":\"8.00\",\"hours_snippet\":\"\",\"why_it_fits\":\"A group activity from the linked source.\"}]}",
  "source": "IN_CLOUD",
  "model": "your-configured-model-name"
}
```

An empty string means unknown for prices, area and hours. Prices are plain decimal SGD strings, not currency-labelled prose. The server parses bounded decimal amounts through integer cents and converts to the existing gate's numeric input; invalid price strings discard both price bounds. The gate must still find the amounts in the source. Shared response prices remain integer cents or null. Raw model answers are hashed for the audit rather than stored as content.

Types and typed client methods live in `packages/core/src/plan-suggestions.ts`: `getModelInput`, `submitModelOutput` and `failModel`, alongside existing methods. `SuggestionSet` and group summaries now include `needs_model`. Frontend fixtures need `needs_model: false` for idle sets.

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

## Privacy and retention

Only the approved description, budget cap, headcount, Singapore dates, activity hint and refinement brief/previous option names feed the prompt and search builders. No chat history, member records or private planning limits are loaded into this flow. Approved free text is still user-entered content; the server does not guarantee it is name-free if the planner explicitly types a name.

Sources are stored temporarily, never accepted from the client on submit, and removed after publication or failure. Stale versions are failed and cleaned when read or accessed through a handoff endpoint after 15 minutes; this is lazy expiry, not a background retention sweeper. Departure removes the requester's stored sources; account deletion also removes descriptions, refinement text and search queries while keeping shared options. Source URLs and content hashes remain in the audit.

## Review, sharing and choosing

- `GET /suggestion-sets/:id`: creator-only before sharing; current members after sharing. Only the creator receives their description. Nonmembers get 404.
- `GET /groups/:id/suggestion-sets`: up to 20 shared sets, newest first, with option counts.
- `DELETE /suggestion-sets/:id/suggestions/:suggestionId`: creator-only removal before sharing.
- `POST /suggestion-sets/:id/share`: creator-only, ready options only, group AI must be on. Retrying creates no second chat card.
- `PUT /suggestions/:id/reaction`: `{ reaction: "up" | "down" | null }`; current members only, shared/current options only. Tallies count current members.
- `POST /suggestion-sets/:id/choose`: existing `ChooseSuggestionSchema` with suggestion ID, windows, headcount and booking choice. Creates an ordinary plan and the creator's explicit vote through the existing service paths. Retry with the same option returns the existing plan.

A refinement of a shared set changes the existing message's version and count rather than adding another card. Its metadata remains `{ card: "plan_suggestions", set_id, version, option_count }`. Clients must refresh the set when metadata changes.

## Flags and local testing

`PLAN_SUGGESTIONS_ENABLED` defaults off. Generation requires `TAVILY_API_KEY`, group AI enabled and a writable group. It no longer requires `ASSISTANT_ENABLED`, `NEBIUS_API_KEY` or an assistant model setting. The legacy assistant remains separate from this change. Existing daily caps and the shared per-user rate limit still apply. Monthly Tavily credit accounting and fixture-mode configuration are separate follow-up work.

Automated tests stub all outbound requests. The backend integration is testable without Shan's browser code: start a set, process its search job using fixtures, fetch model-input, and submit a synthetic answer. Never routinely run tests against the live Tavily key.

## Migration and deployment

`0036_suggestion_model_handoff` is the next migration generated by the current journal (its numbering includes historical branches). It adds the stage column, backfills existing in-flight versions as `searching`, adds the stage/version CHECK and temporary source table, and adds departure cleanup. Do not create the document's duplicate `firebase_uid` column; Firebase auth work is separate.

Apply migrations before deploying the new worker/API. Re-run `SELECT grant_app_role('wibez_app')` after migration, as described in the database runbook, if the API uses that role. The merged frontend uses the compatible claimed-generation endpoints below; validate live Firebase AI Logic and App Check before enabling planning suggestions for users. Model prompts are assembled from stored set fields and prepared sources; the existing truth gate remains authoritative.

## Integrated browser protocol from main

The review screen on main uses `POST /suggestion-sets/:id/generation` and `POST /suggestion-sets/:id/generation/output`. Both now share the same source table, generation stage, membership/version checks and publication transaction as model-input/model-output. Claim returns `{ version, claim, model, system, prompt }`, or null before search finishes or while another tab has an active claim. Claims last two minutes and permit at most three attempts per version. Only coordination metadata is stored on host_runs; prepared sources remain in suggestion_run_sources.

The generation/output body remains `{ version, claim, raw?, failed? }`, with numeric/nullable output as expected by main's existing VENUE_SUGGESTIONS_SCHEMA. The string-based model-output endpoint retains its stricter separate wire schema. Expired/replaced/finished claims return 409 suggestion_outdated, prompting the screen to clear its cached response. No inference location is recorded for this compatibility body because the frontend does not report one. Both protocols are browser-only; PLAN_SUGGESTIONS_PROVIDER no longer selects a server Nebius path. FIREBASE_SUGGESTION_MODEL selects the claimed browser model label.

The merged journal applies user-planning profiles (0033) before the handoff migration (0036). Both SQL migration files retain their published hashes; the latest snapshot includes both sets of schema changes.


## Check providers independently

Open `/dev/hybrid-check` in the main app during local development. **Test cloud Gemini (no device fallback)** calls Firebase with `only_in_cloud` and reports success only if Firebase reports `in_cloud` with a valid response. It makes one model call and never retries on the device. The result includes the model tested. **Test Tavily search** calls `/dev/provider-checks/tavily` through the signed-in API client, sends a fixed public query, and displays result titles, URLs, count and elapsed time. Provider keys stay on the server. The endpoint is unavailable in production and when development auth is off; each account may run it once per ten seconds. Passing these independent diagnostics does not prove the complete booking flow.
