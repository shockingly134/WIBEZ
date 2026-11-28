# WIBEZ Hybrid Inference Architecture & UX Blueprint

**Privacy-first hybrid Generative AI for `#BuildHybridAI`.** Every model call routes through **Firebase AI Logic**, pairing **Gemini Nano** on-device (via Chrome's built-in Prompt API) with **Cloud Gemini** protected by **App Check**, with switches in **Remote Config**.

> Cloud knows the world. Your phone knows you. Neither knows both.

This document defines WIBEZ's split-inference architecture across the **Firebase AI Logic** execution modes, its fallback handling, the GenAI concepts behind it, and the user-facing privacy UX. Every item carries a status so the pitch matches the code:

| Status | Meaning |
|---|---|
| **Built** | In the code on `feat/hybrid-core`, with tests |
| **To build** | Approved next step; not in the code yet |
| **Excluded** | Considered and left out; reasons in [section 7](#7-excluded-from-this-plan-and-why) |

Models in use (no other model names are claimed):

| Job | Model | Set by |
|---|---|---|
| Private tasks, share note | Gemini Nano (Chrome Prompt API) | Chrome |
| Write and refine options | `gemini-3.5-flash-lite` (default) | Server env `FIREBASE_SUGGESTION_MODEL`, passed to the browser with the prompt |
| Before we book (booking review) | `gemini-3.8-flash` (default) | Remote Config `ai_review_model` |
| Share note when the device cannot run it | `gemini-3.5-flash-lite` (default) | Remote Config `ai_cloud_model` |

---

## Contents

- [1. Core Thesis & Key Concepts Explained](#1-core-thesis--key-concepts-explained)
- [2. Hybrid Inference Summary Matrix (Categorised by Split Boundary)](#2-hybrid-inference-summary-matrix-categorised-by-split-boundary)
- [3. All Four Firebase AI Logic Modes & Complete Fallback Plan](#3-all-four-firebase-ai-logic-modes--complete-fallback-plan)
- [4. User POV Privacy Summary (Minimal & Clear)](#4-user-pov-privacy-summary-minimal--clear)
- [5. Firebase AI Logic Setup: API Keys & Free Tier FAQ](#5-firebase-ai-logic-setup-api-keys--free-tier-faq)
- [6. Engineering Enforcement & Judge Verification](#6-engineering-enforcement--judge-verification)
- [7. Excluded from this plan, and why](#7-excluded-from-this-plan-and-why)

---

## 1. Core Thesis & Key Concepts Explained

WIBEZ enforces **Contextual Integrity**: no single model, on the device or in the cloud, ever holds both private human context and open-world knowledge.

The rule is a label, not a judgement call. Each task is tagged with the class of data it reads (`packages/core/src/hybrid.ts`, `TASK_DATA_CLASS`), and the model never decides where it runs:

| Class | What it holds | Where it may run |
|---|---|---|
| `group_raw` | Raw group chat, with names | Device only |
| `private` | One member's limits and personal notes | Device only |
| `public` | Fields the organiser confirmed, public venue pages, search results | Device or cloud |

```mermaid
flowchart LR
  subgraph Edge["Tier 0: Your device (Gemini Nano)"]
    chat["14-day Singlish chat, with names"]
    words["Your own words about your limits"]
    note["Your private note"]
    nano["Gemini Nano (ONLY_ON_DEVICE)"]
    pool["Held-back options for Show more (up to 8 per run)"]
    chat --> nano
    words --> nano
    note --> nano
  end

  subgraph Code["Code checks every answer"]
    points["Model points at phrases; code computes values"]
  end

  subgraph Airlock["Airlock: the person confirms"]
    brief["Plan fields: activity, dates, headcount, budget cap"]
    save["Saved limits (member presses Save)"]
  end

  subgraph Server["WIBEZ API (no model)"]
    tavily["Tavily search: up to 3 queries x 5 results"]
    gate["Truth gate: verbatim quotes, checkedAt, page sha256"]
    rank["Planning engine + 2x-odds attribution gate"]
    cal["Google Calendar free/busy (no titles, no AI)"]
  end

  subgraph Cloud["Tier 1: Cloud Gemini via Firebase AI Logic + App Check"]
    compose["Write / refine options"]
    review["Before we book: read venue terms"]
  end

  nano --> points --> brief --> tavily --> compose --> gate --> rank
  points --> save --> rank
  rank -->|"Same options to every phone"| nano
  rank -->|"Ranked pool"| pool
  review --> gate
  cal --> rank
```

### Core AI Concepts Explained in Plain English

- **Model points, code computes** *(LLM-Modulo; Built)*
  - Small and large models are good at messy Singlish ("eh knee pain no climbing, keep under $30") but unreliable at exact money, dates and tie-breaking.
  - On every device task Gemini Nano returns **phrases copied from the input**, never values. Code checks each phrase really appears in the chat or note, then turns it into integer cents, Singapore dates, minutes or a yes. A phrase that is not in the input is dropped, so the model can point but cannot invent.
  - Deterministic code does the rest: integer-cent expense splits (`packages/core/src/split.ts`), the planning engine, and the attribution gate.

- **1-to-N Cloud Fan-Out** *(Built)*
  - Cloud Gemini writes the options **once per group** from the confirmed plan fields and search results. It never needs anyone's private limits.
  - Every member's phone gets the same options, and each phone's Gemini Nano runs **Would this work for me?** against that member's own note. One cloud call, N private checks at no cloud cost. Savings have not been measured.

- **The 2×-Odds Attribution Gate** *(Built)*
  - Even if no one's budget is printed in chat, a "Best fit for the group" badge can expose a member's private limit. In the **Kallang Saturday crew (5 members)**, crowning the one venue everyone can afford would let friends work out who could not afford the others.
  - The gate replays plausible versions of everyone's private limits in code. If naming a winner would shift the odds of guessing any member's limit by more than 2×, the badge is hidden and the order stays neutral. The **Kallang climbing crew (4 members)** shows the badge on Climb Central.

- **Truth gate for venue facts** *(Built)*
  - Cloud Gemini's options must cite a fetched page. The server keeps a price, hours or term only if it is quoted word for word from that page, never lets the model say "booked" or "available", and stores `checkedAt` with a sha256 of the page (`packages/ai/src/suggestions/gate.ts`, `packages/ai/src/booking/gate.ts`).

- **Singlish few-shot examples for Nano** *(Built)*
  - 20 invented Singlish chats, each teaching one trap: a past outing, a rejected day, a taxi fare that is not the budget, a dropped option, or a chat with no plan. The device picks the 3 closest examples (rare words weigh more, speaker names ignored) and puts them before the chat. They are kept apart from the 20 eval chats by a test.

- **Over-fetch once, re-rank, then one sharper search** *(Two-stage retrieval and pseudo-relevance feedback; Built)*
  - One run makes up to 3 Tavily queries of 5 results each and keeps up to 8 checked options (`SUGGESTION_MAX_OPTIONS = 8`; migration `0039_suggestion_pool_eight` widened `suggestions.position` to 0–7).
  - The card shows the top 3 in the server's ranked order and holds the rest on the phone. **Show more** reveals the next 3 from that pool with no cloud call and no Tavily credit (`apps/mobile/src/lib/option-pool.ts`, `poolView`).
  - Re-ranking happens in code on the server: the planning engine orders options by budgets, travel and the group's Good idea / Not for me votes, and the attribution gate runs on every re-rank. No model ranks anything.
  - When every option is on screen and the group turned each one down, the card offers **Search again**. Code drafts the sharper request from the public fields of the options passed on ("The group passed on karaoke in Bugis and omakase. Try something different."), and the organiser edits it before refining (`poolExhausted`, `refineDraft`).
  - Not built: reading free-text reactions such as "too far" from the chat with Nano. Votes are the only re-rank signal today.

---

## 2. Hybrid Inference Summary Matrix *(Categorised by Split Boundary)*

Each implementation splits work across **Edge (Gemini Nano)**, **deterministic code**, and **Cloud Gemini** along five boundaries. The fifth holds the built work that makes a small model usable and the system checkable.

### 2.1 Privacy & Data-Ownership Boundary *(Contextual Integrity — Primary Anchor)*
Splits **private human state** from **public world state**; raw personal inputs never reach a cloud model.

| Implementation | Stays on Device *(Never Leaves)* | Crosses the Airlock | Mode & Guard | Judge Proof | Status |
|---|---|---|---|---|---|
| **1. Chat-to-Brief Airlock** *(Draft from chat)* | 14-day raw Singlish chat, member names, inside jokes | Plan fields the organiser confirms: activity, dates, headcount, description, and the group budget cap if one was set | `ONLY_ON_DEVICE` + organiser confirm + `inferenceSource` tripwire | Ledger row "On this device · nothing sent" | **Built** |
| **2. Private Fit Check** *(Would this work for me?)* | The member's free-text note (injury, payday, diet) and the verdict | Nothing | `ONLY_ON_DEVICE` | Ledger shows 0 characters sent | **Built** |
| **3. Fill limits from my words** *(My private limits)* | The sentence the member types; it is never saved or sent | The filled form, only when the member presses Save, to the WIBEZ API (not to any model) | `ONLY_ON_DEVICE`; halal can only switch on and travel only snaps down, so a misread can tighten a limit but never loosen one | Type "under $25, halal only, 30 min max", press Fill the form | **Built** |
| **4. Fair ranking with private limits** | — | Saved limits go to the WIBEZ planning engine, never to a model | Server-side 2×-odds **attribution gate** | No "Best fit" badge in the 5-member Kallang demo | **Built** |
| **5. Calendar free/busy** | — | Google Calendar busy blocks only (no event titles), read by the WIBEZ server to warn about clashes and to add the plan to the calendar | No AI involved; refresh token encrypted per user | Connect a calendar; no model call appears in the ledger | **Built** |
| **6. Cloud field check** | — | Each task may send only the fields listed for it in `TASK_CLOUD_FIELDS` (`packages/core/src/hybrid.ts`); device-only tasks may send none | `runTask` refuses any call that may reach the cloud (`PREFER_ON_DEVICE`, `PREFER_IN_CLOUD`, `ONLY_IN_CLOUD`) with an unlisted field, and sends nothing | Tests in `run-task.test.ts` and `hybrid.test.ts` | **Built** |

---

### 2.2 Token Usage & Cost-Compression Boundary *(Unit Economics & API Shielding)*
Splits **repeated, per-member and iterative work** (on the device or in code) from **one-time cloud grounding**, protecting Cloud Gemini tokens and Tavily credits.

| Implementation | Edge / Code Offload | Cloud Minimal Call | Compression Mechanism | Cost Savings | Status |
|---|---|---|---|---|---|
| **1-to-N Cloud Fan-Out** *(Options + fit check)* | Each member's Nano runs the fit check | Cloud writes options **once per group** | N private checks per one cloud call | Not measured | **Built** |
| **Tavily budget guard** | — | Up to 3 queries × 5 results per run; monthly limit enforced on the server | Hard cap on search spend | Enforced, not estimated | **Built** |
| **Local option pool, re-rank & exhaustion loop** | Up to 8 checked options per run; 3 shown, the rest held on the phone for "Show more"; re-ranked in code by the server's planning engine on votes | One search per run; "Search again" with a code-drafted request only after every option was seen and turned down | Over-fetch once, re-rank many times | To measure | **Built** |
| **Share note on the device** | Nano writes the one-line share note | Cloud only when the device cannot run it (option titles only) | Free and fast when Nano is ready | Not measured | **Built** |

---

### 2.3 Latency & Network-Availability Boundary *(Perceived Speed & Offline Resilience)*
Splits **work that can run without the cloud** from **work that needs a connection**.

| Implementation | Instant / Offline Path | Online Cloud Path | Offline & Sync Behaviour | UX Impact | Status |
|---|---|---|---|---|---|
| **Private tasks offline** | Draft from chat, fit check and Fill limits run on Nano with no network | None | Work offline once Nano is downloaded | Private help with no signal | **Built** |
| **Booking review needs a connection** | — | Cloud reads live venue pages | Shows "Needs a connection" and makes no booking claim | No stale venue terms | **Built** |
| **Share note template** | Fixed neutral line (`SHARE_NOTE_TEMPLATE`) when no model can run: offline with no Nano, AI off, or no usable answer; a note the sharer typed is kept | Cloud fallback when online | Never fails silently | Always something to share | **Built** |
| **"Show more" from the held pool** | Reveals the next 3 held options with no network | Sharper search when online | Works between searches | Instant follow-ups | **Built** |

---

### 2.4 Reasoning, Verification & Role Boundary *(LLM-Modulo)*
Splits **reading and writing language** (models) from **checking facts and computing numbers** (code).

| Implementation | Neural Role | Deterministic Counterpart | Escalation / Rejection Condition | Reliability Guarantee | Status |
|---|---|---|---|---|---|
| **Model points, code computes** | Nano copies phrases from the chat or note | Code checks each phrase is in the input, then computes cents, dates, minutes | A phrase not in the input is dropped | The device model cannot invent a value | **Built** |
| **Truth gate for options** | Cloud Gemini writes options from search results | Server checks quotes word for word against the fetched page; stores `checkedAt` and page sha256 | Unsupported option dropped; "We couldn't find options we could back up with a source." | No unsourced venue fact reaches the group | **Built** |
| **Before we book (red team)** | `gemini-3.8-flash` reads the venue's public terms: deposit, cancellation, minimum spend | Booking gate keeps only verbatim quotes; totals in integer cents | Malformed answer shows no terms and says to check the venue page | No booking promise before it is true | **Built** |
| **Would this work for me? (blue team)** | Nano reads the same option against the member's own note | Verdict shown only to that member | — | Private second opinion at no cloud cost | **Built** |
| **One retry, then fallback** | An answer that fails its schema is retried once in the same mode (on the device for device-only tasks) | Public tasks get one more try in the cloud; device-only tasks go to the manual form | Never more than three calls | Fewer dead ends | **Built** |

---

### 2.5 Accuracy, Control & Transparency Boundary *(Already built: what makes a small model usable and the system checkable)*
These do not split data; they make the split trustworthy and measurable.

| Implementation | What it does | Where | Judge Proof | Status |
|---|---|---|---|---|
| **Singlish few-shot examples** | 3 nearest of 20 invented Singlish chats go before Draft from chat; 1,500 characters reserved; copied example phrases are dropped by the same check | `apps/mobile/src/ai/singlish-examples.ts` | Tests keep the examples apart from the eval chats | **Built** |
| **Hybrid eval page** | Runs 20 invented chats three ways: Nano, Nano with examples, Cloud Gemini; per-field accuracy and median time | `/dev/hybrid-eval` (dev build, `EXPO_PUBLIC_HYBRID_EVAL=true`) | Run in Chrome with Nano; numbers are recorded only after a real run | **Built** (results pending) |
| **Remote Config switches** | `ai_enabled`, `ai_cloud_enabled`, `ai_cloud_model`, `ai_review_model`, `ai_device_char_budget` (clamped 2,000–24,000), `ai_draft_examples` (0–3); parsed and clamped so a typo cannot turn privacy off | `apps/mobile/src/ai/ai-config.ts` | Flip a switch in the console without a redeploy | **Built** |
| **Privacy ledger** | Every AI action: task, route, requested mode, real `inferenceSource`, field **names** sent, characters sent; newest 500 rows, this browser only, never synced | You > What left your device (`ledger.ts`) | Device rows read "On this device · nothing sent" | **Built** |
| **Fallback states** | Set up private AI (with download progress), still downloading, no on-device model, prompt too long, needs a connection, cloud off, all AI off | Router + each feature | Built-in browser with no Nano shows the manual path | **Built** |
| **Privacy summary screen** | The plain-language summary in [section 4](#4-user-pov-privacy-summary-minimal--clear), above the ledger | You > What left your device (`apps/mobile/src/lib/privacy-summary.ts`) | Every claim pinned by `privacy-summary.test.ts` | **Built** |

---

## 3. All Four Firebase AI Logic Modes & Complete Fallback Plan

The router (`apps/mobile/src/ai/router.ts`) assigns one of the four Firebase AI Logic modes to every task. All four are exercised by live calls. Every call, options included, goes through `runTask`, so each one gets the router, the pre-call guard, the cloud field check, the retry and a ledger row.

| Firebase AI Logic Mode | WIBEZ Features Using This Mode | Primary Execution Path | Complete Fallback Plan | Status |
|---|---|---|---|---|
| **`ONLY_ON_DEVICE`** | • Draft from chat<br>• Would this work for me?<br>• Fill limits from my words | Chrome **Gemini Nano**; no cloud branch exists; enforced by `guardCall` and the `inferenceSource` tripwire | **Never falls back to the cloud.**<br>• *Nano downloadable*: "Set up private AI" with progress.<br>• *Downloading / no Nano / too long*: manual form with the reason.<br>• *Unusable output*: one retry on the device, then the manual form. | **Built** |
| **`PREFER_ON_DEVICE`** | • Share note | Gemini Nano first | • *No Nano, online*: Cloud Gemini (`ai_cloud_model`) with option titles only.<br>• *No Nano, offline* (or AI off, or no usable answer): the fixed line `SHARE_NOTE_TEMPLATE`, kept editable. | **Built** |
| **`PREFER_IN_CLOUD`** | • Write options | Cloud Gemini first; `ONLY_IN_CLOUD` when the prompt is longer than `ai_device_char_budget` | • *Cloud switched off, device ready, prompt fits*: Nano writes the options on the device, and the server's truth gate still checks them.<br>• *Otherwise*: "Needs a connection" or "Cloud AI is switched off for now", and the run is reported failed.<br>• Held-pool "Show more" works offline. | **Built** |
| **`ONLY_IN_CLOUD`** | • Refine options<br>• Write options when the prompt is too long for the device<br>• Before we book | Cloud Gemini + App Check, then the server's truth gate | *Offline / cloud off / key missing*: "Needs a connection" and no booking claim. | **Built** |

---

## 4. User POV Privacy Summary *(Minimal & Clear)*

**Built.** You > What left your device opens with four groups, most private first. Each line was checked against the code before it was written:

- **Read by AI on this phone only:** group chats (Draft from chat); your private notes about yourself, allergies and food (Would this work for me?); the words you type into Fill limits from my words, which are never saved or sent.
- **Shared with cloud AI after someone confirms:** plan options (the activity, dates, headcount and group budget cap the organiser confirmed, plus public search results); Before we book (the venue's public pages, date and headcount); a share note's option titles, only when the device can't write it. Never sent: who asked, who voted, or who can't afford what.
- **Sent to cloud AI only when you choose:** W Assistant (your message and the chats you pick, handled on WIBEZ's server by Nebius); receipts (read on WIBEZ's server, Google Document AI only if you allow it).
- **Kept by WIBEZ, never sent to a cloud AI:** saved limits (other members never see them; the ranking engine uses them only to order options); calendar busy times, never event titles.

Below it, the ledger lists every AI action with one quiet line, for example `On this device · nothing sent`, `Cloud · sent plan fields, search results (2,140 characters)`, or, when a cloud call failed partway and the SDK cannot say whether its input left, `Cloud call failed · may have sent plan fields (900 characters)`. The summary line above the rows counts those as "may have gone to the cloud", never as nothing sent.

The earlier draft of this section put receipts under "never given to an AI model" and left out the W Assistant. Both were wrong: receipts can use Google Document AI with consent, and the W Assistant sends the chats you pick to Nebius.

---

## 5. Firebase AI Logic Setup: API Keys & Free Tier FAQ

**Do you need a separate Gemini API key for Cloud models in Firebase AI Logic?**
- **No client Gemini API key.** Requests go through Firebase AI Logic (`getAI(firebaseApp, { backend: new GoogleAIBackend() })`), authenticated by the Firebase config and **App Check** (reCAPTCHA Enterprise provider; a reCAPTCHA v3 provider is supported), so no raw `GEMINI_API_KEY` is in browser code. **Built** in `apps/mobile/src/ai/firebase-ai.web.ts`.
- **Free tier:** the Gemini Developer API backend has a no-cost tier with rate limits; the Blaze plan raises quotas. Check the current limits in the Firebase console before a demo.
- **Other keys (server only):** Tavily search, Google Maps Routes API, the Google Calendar OAuth client, and Google Document AI for receipts (used only with the member's consent; Tesseract otherwise).

---

## 6. Engineering Enforcement & Judge Verification

### 4-Layer Runtime Isolation *(Built)*
1. **Router mode lock** (`routeTask`): device-only tasks have no cloud branch. A test walks every combination of task, connection, device state, prompt size and switch (3 × 2 × 4 × 4 × 2 × 2 cases) and checks no private task gets a cloud route.
2. **Pre-call guard** (`guardCall`): a device-only task asked to run in any other mode is corrected to `ONLY_ON_DEVICE`; if Nano is not ready, the call does not happen. Remote Config switches are checked before routing.
3. **Cloud field check** (`disallowedCloudFields`): any call that may reach the cloud must declare only fields on its task's allow-list (`TASK_CLOUD_FIELDS`), or it is refused and nothing is sent (2.1, item 6).
4. **Post-call tripwire** (`run-task.ts`): reads Firebase's `inferenceSource`; a device-only answer that reports `in_cloud` is discarded and logged.

### Judge Demo Proof Points
- **Attribution gate** *(Built)*: the Kallang Saturday crew (5 members) shows no "Best fit" badge; the Kallang climbing crew (4 members) names Climb Central. See `docs/hackathon/JUDGE-TESTING.md`.
- **Fill limits from my words** *(Built)*: Group settings > My private limits, type a sentence, press Fill the form; the ledger row shows nothing sent.
- **Truth gate** *(Built)*: every option card links its source; a fact not quoted from the page never appears.
- **Before we book** *(Built)*: terms shown only as word-for-word quotes from the venue page.
- **Singlish examples + eval** *(Built, results pending)*: `/dev/hybrid-eval` compares Nano, Nano with examples, and Cloud Gemini.
- **Option pool loop** *(Built)*: a run keeps up to 8 options; the card shows 3, "Show more" reveals the next 3 from the phone with no cloud call, and "Search again" with a code-drafted request appears only after the group turned down every option.

---

## 7. Excluded from this plan, and why

| Item from the earlier draft | Why it is out |
|---|---|
| `gemini-4-hydrogen` as the single cloud model | Not a model WIBEZ uses. Options use `gemini-3.5-flash-lite`; the booking review uses the stronger `gemini-3.8-flash`. |
| "~80%", "~98%", "<150 ms", "~40-token brief", "~10-token SKU" | Never measured. No latency, token or accuracy figure is claimed until the eval runs. |
| Reverse-RAG receipt OCR on Nano + Blind SKU Oracle | Receipt photos are read on the WIBEZ server today (Tesseract, or Document AI with consent). Nano image input is unverified in Chrome, and a model must never write receipt numbers (CLAUDE.md rule 8). |
| Wallet offline "MRT tunnel" sharding | Expenses are written to the server ledger, whose deferred constraint trigger keeps shares summing to the total. Offline writes would need conflict handling; too large for the beta. |
| Blind Calendar Matcher on Nano | Already solved without AI: Google returns busy blocks only, with no titles, to the WIBEZ server. There is nothing for Nano to strip. |
| Explore refresh every 2–3 days from local interests | Would send profile interests to a cloud model and spend Tavily credits. Explore already matches events to interests in code (`apps/mobile/src/lib/explore.ts`). |
| "Quantized bounds + MRT station ID" sent to the cloud | Private limits never go to a cloud model; ranking runs on the WIBEZ server. |
| Guard "strips non-whitelisted fields" | The guard does not rewrite prompts. Instead the cloud field check (2.1, item 6) refuses any call that declares a field not on its allow-list. |
| SHA-256 digest in each ledger row | On hold. The server already hashes prompts and source pages for audit. |
| Cross-group venue cache | New infrastructure; not needed at current scale. |
| On hold until approved | "Not settled yet" check before search; small edits applied on the device ("push 1 hour later"); plan skeleton while the cloud searches. |
