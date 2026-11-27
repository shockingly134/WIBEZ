# Saturday? Recording and evidence checklist

## Current status

The approved script, narration, draft subtitles and 175-second timeline are prepared. The user has confirmed that human voiceover is not recorded. No founder clips or app video recordings were found in the workspace. Runtime checks below remain pending; reading code is not evidence that a provider worked during filming. No finished MP4 or public upload is claimed.

Read [the script](../VIDEO-SCRIPT.md) first. Use [narration.txt](narration.txt) for the human read and [timeline.json](timeline.json) for exact scene boundaries. [captions-draft.srt](captions-draft.srt) is an editing guide, not subtitles aligned to a recording.

## Before recording

- [ ] Choose the actual compatible desktop Chrome computer and keep the same Nano-ready browser profile for the main footage.
- [ ] Complete a nonempty, successful Draft action using Gemini Nano. Record the actual runtime evidence described below.
- [ ] Complete venue generation using cloud Gemini through Firebase AI Logic. Confirm its actual source rather than just the selected mode.
- [ ] Use one fictional group and one Saturday outing. Keep people, activity, dates and headcount consistent between shots.
- [ ] Prepare a short synthetic personal note in the device-local profile and review the public plan description before searching. Use fictional information only.
- [ ] Have at least four source-checked options in the current result set, so Show more can reveal an existing alternative.
- [ ] Complete a live Google Document AI receipt extraction after the consent dialog. Review and correct the result. Keep the sample receipt and its amounts visible enough to follow.
- [ ] Prepare a separate unsupported-device recording for the manual fallback. Do not change the ready setup halfway through the main demonstration.
- [ ] Record the founder introduction, founder closing and approved human narration. Do not replace these with a synthetic founder or voice.
- [ ] Supply and verify the public project URL. Update the null project_url in timeline.json before making the end card.

Do not reseed a live database, replace accounts, clear an existing privacy ledger, send a real booking request or make a payment to obtain footage. Use existing demo data or a separately prepared disposable recording setup. Reopen the ledger after each group of actions; a second tab left open may be stale.

## Required evidence

Keep evidence separately from the polished video. Label a result with its capture date, build revision, task and browser; do not include secrets, raw private content or request headers containing credentials.

| Check | What must be observed | What does not count | Status |
|---|---|---|---|
| Device inference | A completed Draft or personal-note fit inference with a nonempty result and runtime local-source evidence; no cloud-model generation request during that private action. WIBEZ API reads are expected. | A configured only_on_device mode, a manual form or a code-only budget answer. | Pending |
| Cloud inference | A successful venue-generation result from a live Firebase AI Logic call, with cloud-source evidence. | A fixture card, an old success response, or mode configuration alone. | Pending |
| Option reuse | Start with held options, capture network activity, then Show more. It reveals existing options without a new search or generation request. Unrelated chat polling may continue. | No new privacy-ledger row alone; the ledger does not cover Tavily traffic. | Pending |
| Private fit | The personal-note model check runs locally and the result stays in the individual UI. | A positive fit produced only by the deterministic budget/halal checks. | Pending |
| Manual fallback | A real unsupported or unready setup offers a usable form and makes no cloud-model request for that private task. | A mocked error or a cloud response presented as local fallback. | Pending |
| Receipt OCR | Consent appears before the uploaded sample is processed; live extraction is reviewed, assigned and reconciled before saving. | Typing sample OCR output into the UI or using an old saved expense as proof of a fresh scan. | Pending |
| Ledger | Reopen What left your device after the recorded actions and show their current individual rows. | Treating its aggregate character count or local-action share as measured total tokens or savings. | Pending |

Firebase's response may supply inferenceSource. The wrapper currently derives a source from the selected mode when this field is absent. That derived label is not independent proof of execution location: retain the SDK-provided source when available and correlate it with the actual request trace and completed action.

Do not stage a full offline-app demonstration. Draft from chat first fetches messages from WIBEZ; the private fit check fetches saved constraints and account information before local inference. Local inference does not make every surrounding API call work offline.

## Capture list

Names below are expected asset labels for the future edit, not files already supplied. Capture clean source takes with a few seconds of handles. The timeline durations describe the edited selection, not the raw recording length.

| Asset | Edited position | Capture instructions |
|---|---|---|
| 01-problem.mp4 | 0:00–0:17 | Illustrate the same group's Saturday question, copy/paste loop and objections. Keep Illustrated scenario visible. Use a generic AI list; do not show fabricated billing amounts. |
| 02-founder-intro.mp4 | 0:17–0:30 | Founder on camera with room for a Device / Cloud diagram. Record the approved introduction. |
| 03-private-draft-fit.mp4 | 0:30–0:55 | Group chat → Plan something → Draft. Show the filled fields being reviewed; then the same group's individual Would this work for me? result. |
| 04-public-research-share.mp4 | 0:55–1:15 | Find options with W, source evidence, resulting cards, public share note and a vote. Show each mode caption only beside its matching task. |
| 05-pool-budget.mp4 | 1:15–1:37 | Show the first three options, reveal a held option with Show more, then Try a different budget. Keep network verification in a separate technical take. |
| 06-manual-fallback.mp4 | 1:37–1:55 | Record the actual fallback on the separate setup. Keep When private AI is unavailable visible to explain the change. |
| 07-booking-receipt-wallet.mp4 | 1:55–2:15 | Assemble 5 seconds of booking terms, 3 of receipt consent, 5 of reviewed extraction, 4 of assigned split and 3 of wallet. Keep Sample receipt visible. Do not show an unconfirmed request as booked or an unpaid share as paid. |
| 08-examples-ledger.mp4 | 2:15–2:40 | Replay a genuine Singlish-to-draft moment with a labelled explanatory prompting overlay, then reopen the ledger and show the current per-task rows. Do not present the example overlay as new user input or a literal prompt dump. |
| 09-founder-close.mp4 | 2:40–2:50 | Founder returns over the same group's plan. Add Privacy → allowed route → cost, capacity and verification. |
| End card | 2:50–2:55 | Real WIBEZ logo, verified public project URL and Built with Firebase AI Logic. No narration. A localhost URL is not the public project URL. |

Keep the best-fit badge out of the selected framing; do not remove it from the app. Keep five boundary chapters in the cut and one chapter label on screen at a time. Show the full label briefly, then reduce it to a corner label. Retain enough app context to show which action produced the result.

## Human narration

- Read narration.txt in scene order, with a clean pause between paragraphs. Record the two founder camera passages as well as the remaining voiceover.
- The script contains 313 whitespace-delimited words. The available narrated scenes total 170 seconds; the end card takes the last five seconds.
- Aim for a comfortable spoken read around 130–145 words per minute and use the remaining time for clicks and readable results. This is an editing target, not a measured recording duration.
- Rehearse each paragraph against its scene. The short founder closing has a tighter read than the longer demonstrations; retake rather than speeding up the whole voice track.
- Capture in a quiet room with consistent microphone distance. Keep music below speech; notification sounds belong only in the illustrated opening.
- Replace draft subtitle timing with alignment to the recorded voice. Keep the approved words and code identifiers unchanged.

## Terminology and claim limits

| Use | Meaning and limit |
|---|---|
| Hybrid inference | Firebase AI Logic routes the selected model tasks between Gemini Nano and cloud Gemini. It does not describe every service in WIBEZ. |
| Device only | Private model input is not sent to cloud AI by these selected paths. Chat and structured limits already use WIBEZ's backend. |
| Data minimisation | Cloud prompts receive task-specific fields. A free-text public description can still contain whatever its author types; review it. |
| Prompt-size routing | The router compares characters with ai_device_char_budget. Do not call this a measured token count or exact model context-window limit. |
| Token usage and cost | Show avoiding an additional call, not a claimed percentage reduction or a provider bill inferred from the ledger. |
| Source grounding | Retrieved public venue evidence supports specific checks such as venue names, prices and hours. Do not say every generated claim is proven. |
| Few-shot prompting | The model receives examples from the Singlish bank. Do not claim a measured accuracy improvement. |
| Structured-output validation | JSON/schema and evidence checks run before model output is used. This is not a guarantee of correctness. |
| Deterministic computation | Code calculates and reconciles amounts in integer cents. A model's receipt extraction still needs human review. |
| Receipt OCR | A separate consented Google Document AI operation, not Nano scanning and not an action covered by the hybrid routing ledger. |
| Privacy ledger | Local hybrid-task routing metadata and declared field names. It is not a full network, cost or token audit; retries and other services are outside its totals. |

Avoid the separate general W Assistant in this recording. Its provider/context path is different from the Firebase hybrid planning flow. Do not claim every AI call in the entire product runs through Firebase or that all raw chat remains on the computer.

## Source checks completed for this package

These are static code references, not completed runtime checks. Recordings and actual provider availability remain pending.

| Claim | Source to inspect |
|---|---|
| Modes, privacy-first routing, character budget, manual fallback | [router.ts](../../../apps/mobile/src/ai/router.ts), routeTask and guardCall |
| Guard, declared-field checks, schema validation and source tripwire | [run-task.ts](../../../apps/mobile/src/ai/run-task.ts), runTask |
| SDK response source and mode-derived fallback | [firebase-ai.web.ts](../../../apps/mobile/src/ai/firebase-ai.web.ts), generate |
| Device-only private draft and reviewed brief | [draft-from-chat component](../../../apps/mobile/src/components/draft-from-chat.tsx) and [resolver](../../../apps/mobile/src/ai/draft-from-chat.ts) |
| Private note check and code-only budget rehearsal | [fit-check.tsx](../../../apps/mobile/src/components/fit-check.tsx) |
| Held options and Show more | [option-pool.ts](../../../apps/mobile/src/lib/option-pool.ts), poolView; [suggestion-card.tsx](../../../apps/mobile/src/components/suggestion-card.tsx), setPages |
| Singlish few-shot examples | [singlish-examples.ts](../../../apps/mobile/src/ai/singlish-examples.ts) |
| Source-supported venue fields | [suggestion gate](../../../packages/ai/src/suggestions/gate.ts), gateSuggestions |
| Receipt consent and upload | [wallet/compose.tsx](../../../apps/mobile/app/wallet/compose.tsx), scan and pickReceipt |
| Document AI request and split reconciliation | [document-ai.ts](../../../apps/api/src/services/document-ai.ts), [wallet-plus.ts](../../../packages/core/src/wallet-plus.ts) |
| Ledger snapshot on mount and totals | [privacy.tsx](../../../apps/mobile/app/settings/privacy.tsx), [ledger.ts](../../../apps/mobile/src/ai/ledger.ts) |
| General assistant exception | [assistant.ts](../../../apps/api/src/services/assistant.ts), selectedGroupContext and generateAssistantReply |

The [hybrid guide](../HYBRID-INFERENCE.md) and [boundary blueprint](../HYBRID-INFERENCE-BLUEPRINT.md) provide the rationale. Source code takes precedence where old prose still lists the now-implemented local pool as planned.

## Final edit and submission gates

- [ ] Every voiced demonstration has genuine matching footage, and the required evidence rows above are completed with actual capture references.
- [ ] Only the opening is illustrated; explanatory overlays are labelled and never replace actual app results.
- [ ] The five boundaries and appropriate inference-mode captions appear without overlapping labels or unreadable text.
- [ ] English subtitles match the final human narration and have been retimed from the draft SRT.
- [ ] Keys, debug tokens, real personal information and credential-bearing network headers are absent.
- [ ] The film contains no savings percentage, unmeasured speed/accuracy claim, synthetic founder or unconfirmed booking/payment status.
- [ ] Someone unfamiliar with WIBEZ can explain what stays out of cloud AI, why public research uses it and how the group uses the result.
- [ ] Final export is 1920×1080, 16:9, 30 fps and 175 seconds including the silent end card. Inspect the entire exported file, not just the editor timeline.
- [ ] End-card public project URL works for someone outside the team.
- [ ] YouTube video is public, English captions work, and playback succeeds while signed out. Store the actual URL in timeline.json only after upload.
- [ ] Use the verified YouTube URL in the submission. No upload or submission has been performed by preparing this package.
