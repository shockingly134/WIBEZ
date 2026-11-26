# WIBEZ hybrid inference: architecture and status

Every model call in WIBEZ goes through **Firebase AI Logic**. Gemini Nano runs on the device through Chrome's built-in Prompt API; cloud Gemini runs behind **App Check**, with models and switches set in **Remote Config**.

> Cloud knows the world. Your phone knows you. Neither gets both.

The cloud model sees public plan fields and public web pages. Gemini Nano sees the private material: raw chat with names, one member's limits and their own notes. Nothing private is sent to the cloud. A few things the user has already approved for sharing (the plan fields) are sent.

This file replaces an earlier draft whose model names, numbers and receipt claims did not match the code. Each section says what is **built**, what was **added this week** and what is only an **idea**.

---

## Contents

1. [The rule: data class decides where a task runs](#1-the-rule-data-class-decides-where-a-task-runs)
2. [Every AI task today](#2-every-ai-task-today)
3. [How the split is enforced](#3-how-the-split-is-enforced)
4. [Making a small private model good enough](#4-making-a-small-private-model-good-enough)
5. [When the device model is not ready](#5-when-the-device-model-is-not-ready)
6. [The privacy ledger](#6-the-privacy-ledger)
7. [Ideas we have not built](#7-ideas-we-have-not-built)
8. [What we do not claim](#8-what-we-do-not-claim)
9. [Judge checks](#9-judge-checks)

---

## 1. The rule: data class decides where a task runs

Each task is labelled with the kind of data it reads (`packages/core/src/hybrid.ts`, `TASK_DATA_CLASS`). The model never decides.

| Class | What it holds | Where it may run |
|---|---|---|
| `group_raw` | Raw group chat, with names | Device only |
| `private` | One member's limits and personal notes | Device only |
| `public` | Fields the organiser approved, public venue pages, search results | Device or cloud |

```mermaid
flowchart LR
  subgraph Device["Gemini Nano on this device (only_on_device)"]
    chat["14 days of group chat, with names"]
    note["My limits and my own words"]
    draft["Draft from chat"]
    fit["Would this work for me?"]
    lim["Fill limits from my words"]
    chat --> draft
    note --> fit
    note --> lim
  end

  subgraph Check["Code checks every answer"]
    points["Model points at phrases; code computes values"]
  end

  subgraph Cloud["Cloud Gemini via Firebase AI Logic + App Check"]
    compose["Write and refine options"]
    review["Before we book: read venue terms"]
  end

  subgraph Server["WIBEZ API"]
    rank["Planning engine + 2x attribution gate"]
  end

  draft --> points -->|"member confirms the plan fields"| compose
  compose --> rank
  rank -->|"same options to every phone"| fit
  review --> rank
  lim --> points -->|"member presses Save"| rank
```

The planning engine and the attribution gate run on the WIBEZ server, not in a model. The gate hides the "Best fit for the group" badge when naming the winner would shift the odds on any member's private limit by more than 2× (see the README, "Fair ranking and the attribution gate").

---

## 2. Every AI task today

| Task | Data class | Mode | What leaves the device | Status |
|---|---|---|---|---|
| Draft from chat | `group_raw` | `only_on_device` | Nothing | Built; Singlish examples added this week |
| Would this work for me? (fit check) | `private` | `only_on_device` | Nothing | Built |
| Fill limits from my words | `private` | `only_on_device` | Nothing (the member saves the filled form) | **Added this week** |
| Share note | `public` | `prefer_on_device` | Option titles, only if the device cannot run it | Built |
| Write options | `public` | `prefer_in_cloud` (`only_in_cloud` when the prompt is too long for the device) | Plan fields and search results | Built |
| Refine options | `public` | `only_in_cloud` | Plan fields and search results | Built |
| Before we book (booking review) | `public` | `only_in_cloud` | Venue pages, date, headcount | Built |

"Plan fields" are what the organiser confirmed in the composer, such as activity, dates, headcount and the group's budget cap if one was set. Members' private limits are never plan fields.

Cloud models:

- Write and refine options: the server's `FIREBASE_SUGGESTION_MODEL` (default `gemini-3.5-flash-lite`), sent to the browser with the prompt.
- Booking review: Remote Config `ai_review_model` (default `gemini-3.8-flash`).
- Share note, when the device cannot run it: Remote Config `ai_cloud_model` (default `gemini-3.5-flash-lite`).

Every option the cloud writes then passes the server's truth gate (`packages/ai/src/suggestions/gate.ts`): a price, hours or term survives only if it is quoted word for word from the fetched page, the model may never say "booked" or "available", and each option stores `checkedAt` with a sha256 of its source page. The booking review has its own gate (`packages/ai/src/booking/gate.ts`) with the same verbatim rule.

The full status of every hybrid idea, built and planned, is in [HYBRID-INFERENCE-BLUEPRINT.md](HYBRID-INFERENCE-BLUEPRINT.md).

---

## 3. How the split is enforced

Four layers, each tested on its own (`apps/mobile/src/ai/`). Every model call, options included, goes through `runTask`:

1. **Router** (`router.ts`, `routeTask`). Device-only tasks have no cloud branch at all. A test walks every combination of task, connection, device state, prompt size and switch, and checks that no private task ever gets a cloud route. That is 3 × 2 × 4 × 4 × 2 × 2 cases.
2. **Pre-call guard** (`guardCall`). Runs right before each call. A device-only task asked to run in any other mode is corrected to `only_on_device`; if the device model is not ready, the call does not happen.
3. **Cloud field check** (`run-task.ts`, `TASK_CLOUD_FIELDS` in `packages/core/src/hybrid.ts`). Any call that may reach the cloud must declare only the fields on its task's allow-list, or it is refused and nothing is sent. Device-only tasks may send none.
4. **After-call tripwire** (`run-task.ts`). Reads Firebase's own `response.inferenceSource`. A device-only answer that reports `in_cloud` is thrown away and logged.

Remote Config switches, parsed and clamped in `ai-config.ts`, so a typo can never turn privacy off:

| Key | Default | Effect |
|---|---|---|
| `ai_enabled` | `true` | Kill switch for every AI feature |
| `ai_cloud_enabled` | `true` | Off keeps public tasks on the device or shows "switched off" |
| `ai_cloud_model` | `gemini-3.5-flash-lite` | Cloud model for share note when the device cannot run it (options use the server's `FIREBASE_SUGGESTION_MODEL`) |
| `ai_review_model` | `gemini-3.8-flash` | Cloud model for the booking review |
| `ai_device_char_budget` | `18000` | Longest prompt given to Nano (clamped 2,000 to 24,000; Nano's limit is 9,216 tokens) |
| `ai_draft_examples` | `3` | Singlish examples in front of Draft from chat (0 to 3; 0 turns them off) |

---

## 4. Making a small private model good enough

Keeping private data on the device means using a small model. Four techniques close the gap without sending anything to the cloud, and without any model training.

### The model points, code computes (built)

On every device task, Nano returns **phrases copied from the input**, never values. Code checks each phrase really appears in the chat or note, then turns it into integer cents, Singapore dates, minutes or a yes. A phrase that is not in the input is dropped, so the model can point but cannot invent. This is how Draft from chat, the fit check and Fill limits from my words all work.

### Singlish examples for Nano (added this week)

`apps/mobile/src/ai/singlish-examples.ts` holds 20 invented Singlish chats with the answer a good model gives. Each one teaches a trap: a past outing ("last sat the ktv damn shiok"), a rejected day ("fri cannot, got OT"), a taxi fare that is not the budget, an option the group dropped, or a chat with no plan at all.

Before each Draft from chat call, the device picks the 3 examples that share the most words with the chat (rare words count more; speaker names are ignored) and puts them in front of it. The pick is deterministic and runs on the device. 1,500 characters of the prompt budget are held back for the examples.

Safeguards, each covered by a test:

- The examples are kept apart from the 20 eval fixtures, so the eval cannot score the model on answers it was just shown.
- Every example answer copies its phrases from its own chat.
- A phrase the model copies from an example instead of the real chat is dropped by the same "must be in the chat" check.

**Measuring it:** `/dev/hybrid-eval` now has three runs: Nano alone, Nano with examples, and cloud Gemini. Each reports per-field accuracy and median time. Results go here once they are run in Chrome; until then, no accuracy gain is claimed.

### Private words into private numbers (added this week)

On "My private limits", a member can type a sentence like "knee still bad, keep it under $25, halal only, 30 min max" and press **Fill the form**. Nano points at the phrases; code fills the budget ceiling, comfortable budget, halal and travel time.

- Halal can only be switched on, never off, and travel time only snaps down to a preset. A misread can tighten a limit but never loosen one.
- A comfortable budget above the ceiling is refused.
- The note lives only in the screen's memory. It is never saved or sent, and nothing is saved until the member checks the form and presses Save.

### Two checks, two sides of the split (built)

- **Before we book** reads the venue's public terms (deposits, cancellation, minimum spend) with the stronger cloud model. It sees no private data.
- **Would this work for me?** reads the same option against the member's own note on their device, and only they see the answer.

Options are written once in the cloud for the whole group; each member's fit check runs on their own phone at no cloud cost.

---

## 5. When the device model is not ready

Every device task has a manual path. A private task never falls back to the cloud.

| State | What the person sees |
|---|---|
| Nano can be downloaded | "Set up private AI" button with download progress |
| Nano downloading | "Private AI is still downloading; fill it in yourself" |
| Browser has no Nano | "This browser has no on-device model; fill it in yourself" |
| Prompt too long for Nano | "Too long to read on this device; fill it in yourself" |
| Offline (public task) | Runs on the device if it fits, else "Needs a connection" |
| Cloud switched off in Remote Config | "Cloud AI is switched off for now" |
| All AI switched off | "AI is switched off for now" |
| Share note with no model | A fixed neutral line the sharer can edit; a note they already typed is kept |
| Unusable answer | One retry in the same mode; then the cloud for public tasks, or the manual form for device-only tasks |

---

## 6. The privacy ledger

**You > What left your device** lists every AI action in this browser. Rows are kept in this browser's local storage only and never synced (`ledger.ts`, the newest 500 rows). Each row records:

- `at`: when it ran (stored UTC, shown in Singapore time)
- `task` and the route taken (`model`, `manual`, `needs_setup`, `needs_connection`, `off`)
- `mode`: the requested mode
- `source`: where it actually ran, from Firebase's `inferenceSource` (`on_device`, `in_cloud`, or none)
- `fieldsSent`: the **names** of fields that left the device, never their content
- `charsSent`: characters sent to the cloud (0 on the device)

---

## 7. Ideas we have not built

These were in the earlier draft. They are listed with what would have to be true before building them.

| Idea | Why not yet |
|---|---|
| Nano streams a plan "skeleton" while the cloud searches | It may only show plan shapes (active, chill, rain-safe) with no venue names, because W must never invent a fact. Its speed has to be measured first. |
| "Not settled yet" check before paying for search | Viable and cheap (code only, from the Draft from chat output). Not scheduled. |
| Small edits applied locally ("push 1 hour later") | Viable for time, day and headcount changes. Refine options is cloud-only today. |
| Receipt reading on the device | Receipt photos currently go to the WIBEZ server for OCR (Tesseract, or Document AI with consent). Moving this to Nano needs image input verified in Chrome. Generated receipts must never let a model write a number (CLAUDE.md rule 8). |
| Calendar matching on the device | Not needed. Google Calendar is already connected on the WIBEZ server (`apps/api/src/services/calendar.ts`): it reads busy blocks only, never event titles, to warn about clashes and add the plan to the calendar. No model sees it, so there is nothing for Nano to strip. |
| Offline Explore cache | Would need a service worker; the router already handles offline for current tasks. |
| Cross-group venue cache | New infrastructure; not needed at current scale. |

---

## 8. What we do not claim

- No latency, token-saving or accuracy figures are claimed until they are measured. The earlier draft's "<150 ms", "85–95% fewer tokens", "~98% OCR savings" and "<5% escalation" were never measured, so they are gone.
- Model names are whatever the server setting and Remote Config say (sections 2 and 3). Before naming a newer model in a demo, check it appears in the Firebase AI Logic model list and set it in Remote Config.
- Members' private limits never leave the device in an AI call. The group's budget cap, when the chat names one and the organiser confirms it, is a plan field and does reach the cloud.

---

## 9. Judge checks

1. **Attribution gate:** "Kallang Saturday crew" (5 members) shows no "Best fit" badge because naming the winner would reveal a member's limit. "Kallang climbing crew" (4 members) names Climb Central. See `docs/hackathon/JUDGE-TESTING.md`.
2. **Private limits from words:** open a group, then Group settings > My private limits, type a sentence and press Fill the form. The ledger row shows "On this device · nothing sent".
3. **Singlish examples:** `/dev/hybrid-eval` (dev build with `EXPO_PUBLIC_HYBRID_EVAL=true`) compares Nano, Nano with examples, and cloud Gemini on 20 invented chats.
4. **Ledger:** You > What left your device shows the field names and character counts for every cloud call, and nothing for device calls.
