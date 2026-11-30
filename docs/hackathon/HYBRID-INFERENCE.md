# Firebase hybrid inference: implementation and limits

Source review: 30 November 2026. This is the canonical specification for the
seven hybrid planning tasks in this checkout. It describes implementation,
not a certification of current Firebase settings, model availability or hosted
readiness. Start with [Firebase setup](../FIREBASE-SETUP.md) to configure it and
[the judge guide](JUDGE-TESTING.md) to exercise it.

The Expo **web build** uses Firebase AI Logic for Gemini Nano through Chrome's
on-device model and for cloud Gemini. The native iOS/Android adapter disables
these hybrid tasks and uses their manual paths. The separate general W Assistant
calls Nebius from the API; receipt OCR, calendar sync and retrieval are also
outside this hybrid inference boundary. The original group AI host and generated
receipt workflow remain unfinished.

## Data boundaries

[The shared contract](../../packages/core/src/hybrid.ts) labels tasks as
`group_raw`, `private` or `public`. Device-only means **not sent to a cloud model
by that task**. It does not mean the entire app's data stays on the computer:

- Group messages already live in WIBEZ's Postgres database and are fetched through
  the authenticated API before local drafting.
- Saved structured limits and planning profiles go to WIBEZ's API and are used by
  the server's deterministic planning engine. Personal fit-check notes remain
  device-local; the limits-from-note sentence remains in screen memory.
- Public plan fields are reviewed by the organiser. Free text can still contain
  a name or other personal information; field selection is not a content redactor.
- Choosing group context for the separate W Assistant can send that selected
  context through WIBEZ's server to Nebius. Do not extend this document's private
  task guarantees to that assistant.

```mermaid
sequenceDiagram
  participant U as Expo web / Chrome
  participant N as Gemini Nano
  participant A as Hono API
  participant D as Postgres
  participant T as Tavily
  participant G as Cloud Gemini via Firebase AI Logic
  U->>A: Fetch authorised chat / saved limits
  A->>D: Read member-authorised records
  A-->>U: Chat / own structured limits
  U->>N: Explicit private drafting or personal-note task
  N-->>U: Structured answer for local checks and review
  U->>A: Confirmed public brief; request options
  A->>D: Queue search job and audit action
  A->>T: Bounded public search
  A->>D: Store prepared evidence; await browser model
  U->>A: Claim generation version
  A-->>U: Claim, model, public prompt
  U->>G: Public prompt with configured App Check
  G-->>U: Untrusted model answer
  U->>A: Submit answer with claim/version
  A->>D: Validate against stored evidence; publish atomically
```

The diagram shows cloud-first composition. Policy can select the device for
public composition when appropriate. [The suggestion protocol](../PLAN-SUGGESTIONS.md)
describes claims, alternative endpoints and expiry in detail.

## Tasks and model selection

| Task | Data class | Normal policy | Cloud fields allowed |
| --- | --- | --- | --- |
| Draft from chat | `group_raw` | `only_on_device` | None |
| Personal-note fit check | `private` | `only_on_device` | None |
| Fill limits from my words | `private` | `only_on_device` | None |
| Share note | `public` | `prefer_on_device` | Option titles |
| Compose options | `public` | `prefer_in_cloud` | Plan fields, search results |
| Refine options | `public` | `only_in_cloud` | Plan fields, search results |
| Booking review | `public` | `only_in_cloud` | Venue pages, date, headcount |

These are policies in [router.ts](../../apps/mobile/src/ai/router.ts), not
observations that an inference call succeeded. Share note can reach the cloud
through preference routing or an unusable-answer retry, not just when Nano is absent.

Cloud composition/refinement uses the server's `FIREBASE_SUGGESTION_MODEL`, passed
with the claim. Booking review overrides the client model with Remote Config's
`ai_review_model`. Share note uses `ai_cloud_model`. The checked-in defaults are
`gemini-3.5-flash-lite` for options/share note and `gemini-3.8-flash` for review;
these are configuration strings, not evidence of provider availability or pricing.
Verify actual model access for the chosen backend before a demo.

## Routing, guards and retries

[routeTask](../../apps/mobile/src/ai/router.ts) applies these rules in order:

1. `aiEnabled=false` stops new hybrid tasks.
2. Device-only tasks must fit the character budget. An available model is used;
   a downloadable model offers setup; absent or oversized models use manual input.
   A downloading model reaches the pre-call guard, which stops it until ready.
3. Cloud-only tasks (refinement/review) require connectivity and cloud enabled;
   they never fall back to Nano.
4. Other public tasks run locally while offline or cloud-disabled only if Nano
   is available and the prompt fits. Otherwise they need a connection or report off.
5. With cloud enabled and online, oversized public prompts become `only_in_cloud`;
   other public tasks retain their preferred mode.

[runTask](../../apps/mobile/src/ai/run-task.ts) then checks every attempt:

- `guardCall` forces private tasks to `only_on_device`, or stops before calling
  when the device model is not available.
- Any cloud-capable attempt must declare only its task's `TASK_CLOUD_FIELDS`.
  This validates field **names supplied by the caller**; it does not inspect or
  rewrite the prompt to prove that no undeclared content is present.
- Answers are parsed as JSON and checked by the supplied parser. Private answers
  with a source other than `on_device` are rejected. Source reporting has the
  limitation described under the ledger below.
- Invalid JSON/schema output gets one retry in the same mode (always device-only
  for private tasks). A public task gets a third `only_in_cloud` attempt only if
  online, cloud-enabled and its original mode was not already `only_in_cloud`.
- A thrown model/network error stops this runner and returns fallback; it does
  not enter the invalid-schema retry sequence. Feature-specific UI may allow a
  later user retry. A deadline does not cancel an already-started SDK call.

The shared response shapes live in `packages/core`. Local draft/limits tasks
use phrase extraction; fit check returns a verdict, reason and evidence quote.
The active options client checks the outer suggestions-array shape locally;
individual option schemas and evidence are checked by the API before publication.

## Deterministic checks and human review

**Drafting:** the browser selects up to 50 nondeleted text messages from the last
14 days and trims from the oldest end to fit the prompt. Nano points to activity,
day, headcount and budget phrases, which code checks against the transcript and
converts into values. The description is generated text, so the organiser must
review it before sharing. Area is selected manually.

**Limits from words:** phrases must occur in the member's note. Code derives
integer cents and travel minutes, can enable halal but cannot disable it, and
rejects comfort amounts above the proposed ceiling. Travel snaps to a preset
at or below the extracted duration where possible. These checks do not guarantee
that a misread cannot loosen an existing budget or correctly infer intent. The
member reviews the prefilled form and explicitly saves it to WIBEZ.

**Fit check:** saved limits are fetched from WIBEZ; failed loading offers retry,
not empty limits. Code checks source-backed prices, price ranges, charges and
halal evidence. A personal note can additionally be evaluated by Nano. A nonunknown
model verdict needs an evidence quote found in the note or venue text; the stricter
code/model result is shown. A code-only verdict is not proof of model inference
or certification of dietary suitability.

**Public suggestions:** up to eight options pass a server gate for source URLs,
venue names, amounts, hours snippets and prohibited booking/availability wording.
This does not establish every free-text claim as true or verify current availability.
The booking review separately checks verbatim venue terms; integer-cent totals
are computed in code. A booking request remains distinct from a confirmed booking.

The planning engine and attribution gate run on the server, outside inference.
See [planning engine](../PLANNING-ENGINE.md). Neither Show more (held options) nor
a trial budget change requires another model call. A fixed ranking/badge outcome
is not a reliable judge acceptance step.

## Remote Config controls

[ai-config.ts](../../apps/mobile/src/ai/ai-config.ts) parses and clamps the keys
in [remoteconfig.template.json](../../remoteconfig.template.json):

| Key | Checked-in default | Scope |
| --- | --- | --- |
| `ai_enabled` | `true` | New hybrid planning tasks using the router |
| `ai_cloud_enabled` | `true` | Cloud-capable hybrid routing |
| `ai_cloud_model` | `gemini-3.5-flash-lite` | Default client cloud model, including share note |
| `ai_review_model` | `gemini-3.8-flash` | Booking review override |
| `ai_device_char_budget` | `18000` | Prompt-character threshold; clamped 2,000–24,000 |
| `ai_draft_examples` | `3` | Number of Singlish examples, clamped 0–3 |

The budget compares prompt characters, not measured tokens or an exact model
context window. `initHybrid()` fetches/activates from the **default Firebase app**,
even with a separate AI app. It allows five seconds and a production minimum
fetch interval of five minutes (zero in development). A failed fetch retains
current in-memory settings, initially defaults with AI/cloud enabled. There is
no real-time config subscription or cancellation of in-flight work. These are
client controls, not universal server enforcement or a global AI spending cap.
Server feature/group flags and Tavily reservations are separate controls.

## Privacy ledger and inference evidence

[ledger.ts](../../apps/mobile/src/ai/ledger.ts) stores the newest 500 rows in this
browser's local storage, with no sync. Storage failure must not break the feature.
Rows record each model attempt, including rejected answers, or a skipped action:

- `at`, task, route and the attempted mode.
- `source`: `on_device`, `in_cloud`, `unknown` for thrown calls, or null for no call.
- `cloudAttempted`: true when a failed cloud-capable call may have transmitted input.
- `fieldsSent`: declared field names, never values; includes potentially sent
  fields on unknown cloud attempts.
- `charsSent`: system-plus-prompt characters for cloud or potentially cloud
  attempts; zero for device-only attempts. This is not a token count or bill.

The web adapter uses Firebase's `response.inferenceSource` when recognised.
**If absent/unrecognised it derives `on_device` for `only_on_device`, otherwise
`in_cloud`.** The ledger does not distinguish that derived value from a reported
one. Consequently a badge or configured mode alone cannot prove execution
location, and the post-call tripwire cannot detect an unreported source mismatch.
Corroborate successful inference with controlled runtime evidence.

The ledger excludes WIBEZ API reads/writes, Tavily, Nebius, OCR and calendar
operations. It is a convenience view of hybrid-task attempts, not a complete
network, privacy or billing audit.

## Evaluation and remaining evidence

The Singlish bank holds 20 invented examples; a deterministic word-similarity
selector chooses up to three, reserving 1,500 prompt characters. Separate tests
keep the 20 evaluation fixtures apart from that bank and reject extracted phrases
that are absent from the actual chat. This is few-shot prompting, not training.

The dev-only `/dev/hybrid-eval` compares Nano, Nano plus examples and cloud Gemini
using synthetic inputs. The dev-only `/dev/hybrid-check` makes independent cloud
and retrieval checks. Diagnostics are separate from `runTask`; do not describe the
ledger as covering them all. No accuracy improvement, latency saving, cost-saving
percentage or successful live path follows from fixtures or unit tests.

Use [judge testing](JUDGE-TESTING.md) and [the recording checklist](video/RECORDING-CHECKLIST.md)
to record build revision, browser/platform, configured model, observed result and
whether sources were live or fixtures. Hosted access and judge credentials need
a fresh external-browser check; this source review makes no deployment claim.

Future ideas and excluded proposals are in [the blueprint](HYBRID-INFERENCE-BLUEPRINT.md).
