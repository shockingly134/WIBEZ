# WIBEZ: Saturday?

A 2:55 Firebase hackathon demonstration, following one outing from group chat to the bill.

## Production status

The script and recording package are ready. Human voiceover, founder footage and actual app recordings have not been supplied or verified. No finished video has been rendered or uploaded.

- **Format:** 1920×1080, 16:9, 30 fps, English narration and subtitles.
- **Narrator:** you or a teammate; two short founder appearances.
- **Story:** privacy sets the allowed route; cost, capacity, availability and verification decisions operate within it.
- **Scope:** no app changes and no best-fit badge storyline.
- **Recording platform:** compatible desktop Chrome with Gemini Nano ready. Native AI support is not claimed.

## Files for recording and editing

- [Narration](video/narration.txt): approved spoken copy, one paragraph per scene.
- [Shot list and evidence checklist](video/RECORDING-CHECKLIST.md): required recordings, runtime gates, captions and claim limits.
- [Draft English subtitles](video/captions-draft.srt): timing guide only; align to the human recording before publishing.
- [Timeline](video/timeline.json): canonical scene times, narration, overlays and expected asset names. Null URL fields are intentional until a working public URL is supplied.
- [Package validation](video/VALIDATION.md): completed document checks and remaining recording requirements.

## Primary goal

Demonstrate why each task belongs on the device, in the cloud, or in deterministic code while friends choose an outing, inspect booking details and split the bill.

The key technical rule is that optimisation never authorises sending a private task to cloud AI.

## Timed script

Times include pauses for actions and readable results. Preserve the approved narration. Shorten waiting footage with visible cuts or labelled acceleration; do not stage successful model output.

| Time | Footage and terms | Exact narration |
|---|---|---|
| 0:00–0:17 | Fictional conversation: Saturday? Illustrate chat to generic AI list to group objections and repeated prompts. No invented prices or usage metrics. Captions: Illustrated scenario. | “Someone says, ‘Saturday?’ You paste the chat into AI, get a list, and paste it back. ‘Too expensive.’ ‘Too far.’ More prompts use more quota, and we still haven’t agreed on a plan.” |
| 0:17–0:30 | Founder on camera beside a simple Device to Cloud diagram. Use the real human recording. Captions: Hybrid inference · Firebase AI Logic. | “What would you have to share to get a better suggestion? WIBEZ uses hybrid inference through Firebase AI Logic, splitting work between Gemini Nano on the device and Gemini in the cloud.” |
| 0:30–0:55 | Plan something to Draft; review the filled form, then briefly show Would this work for me? Use a synthetic device-local note. Capture successful model inference rather than a code-only budget verdict. Chapter: **Privacy and data ownership**. Captions: only_on_device; Device only. | “At the privacy and data-ownership boundary, raw chat stays out of cloud AI prompts. Draft from chat runs device-only with Gemini Nano. I review the extracted public plan before it’s used for venue research. My private fit check runs on this device too.” |
| 0:55–1:15 | Find options with W; inspect retrieved venue evidence and resulting cards. Show the public share note. Match mode captions to their individual tasks and observed runtime result. Captions: Source grounding; Prompt-size routing; Device first: prefer_on_device; Cloud first: prefer_in_cloud; Cloud only: only_in_cloud. | “Public venue research uses source-grounded cloud Gemini. Small public share notes prefer the device. When public search prompts exceed our device budget, routing becomes cloud-only. The group compares options and votes in the same chat.” |
| 1:15–1:37 | Show three options, click Show more to reveal a held option, then Try a different budget. Keep technical network evidence in a separate recording; verify no new search or generation request for Show more. Chapter: **Token usage and cost**. Captions: Reuse existing results; Deterministic computation. | “The token and cost boundary avoids repeated work. One option set serves the group. ‘Show more’ reveals already-fetched choices without another model or search call. Trying a different budget uses deterministic code.” |
| 1:37–1:55 | Separately record a real unsupported-device state and its usable manual form. Do not disable network access and claim the whole app works offline. Chapter: **Latency and network availability**. Captions: When private AI is unavailable; Private task → manual form. | “The latency and availability boundary checks whether the device and connection can do the job. If Nano isn’t ready for a private task, WIBEZ offers a manual form. It never escalates that task to cloud AI.” |
| 1:55–2:15 | Booking terms 5s; receipt consent 3s; reviewed extraction 5s; assigned split 4s; wallet 3s. Use a sample receipt. Show request status accurately; no real booking or payment is needed. Chapter: **Reasoning and verification**. Captions: Receipt OCR: separate Google Document AI service; Sample receipt; Totals calculated in cents. | “At the reasoning and verification boundary, models read public booking terms; code checks the totals. Bill scanning is a separate Google Document AI service, used with consent. We review its extraction, assign the split and track who owes what.” |
| 2:15–2:40 | Replay a short Singlish-to-draft moment. Label the example overlay as an explanation of prompting, not another user message. Reopen or reload What left your device after the actions; show individual rows rather than a savings percentage. Chapter: **Accuracy, control and transparency**. Captions: Few-shot prompting; Structured-output validation; Inference route. | “At the accuracy and transparency boundary, few-shot prompting gives Nano examples of Singlish. Code validates structured answers before using them. The privacy ledger records the inference route and declared cloud fields, so we can inspect how these hybrid actions were handled.” |
| 2:40–2:50 | Founder returns over the same group’s plan. Keep the diagram simple. Do not imply that an actual venue booking or payment completed during the demonstration. Captions: Privacy → allowed route → cost, capacity and verification. | “Privacy sets the rules. Cost, capacity and verification work within them. WIBEZ brings those decisions into a plan your group can use.” |
| 2:50–2:55 | WIBEZ logo, verified public project URL, and Built with Firebase AI Logic. Hold still for five seconds. The project URL is not yet supplied or verified. Captions: WIBEZ; Built with Firebase AI Logic. | No narration. |

## Boundary vocabulary

| Boundary | Meaning | Demonstration |
|---|---|---|
| Privacy and data ownership | Determines what cloud AI may receive. | Raw chat is excluded from the cloud venue prompt; drafting and personal-note fit checks use device-only inference. |
| Token usage and cost | Avoids repeated model work and searches. | A shared option set, locally revealed alternatives and code-only trial budgets. |
| Latency and network availability | Determines whether an allowed task can run now or needs setup, a connection or manual input. | A private task without Nano offers manual input rather than cloud escalation. |
| Reasoning and verification | Separates interpretation from checks and financial calculations. | Source-backed booking terms, receipt review and splits calculated in cents. |
| Accuracy, control and transparency | Makes outputs constrained and inspectable. | Few-shot examples, structured-output validation and per-task routing metadata. |

Supporting captions explain mechanisms rather than introducing a separate glossary: hybrid inference, few-shot prompting, source grounding, deterministic computation and data minimisation.

## Firebase inference modes

| Mode | Caption | Task |
|---|---|---|
| `only_on_device` | Device only | Private drafting, fit checks and limits from a personal sentence |
| `prefer_on_device` | Device first | Short public share notes |
| `prefer_in_cloud` | Cloud first | Venue-option generation when the prompt fits the device budget |
| `only_in_cloud` | Cloud only | Long public prompts, refinement and booking review |

Modes describe routing policies. Confirm the inference source of the recorded action before labelling where it ran. Show each caption beside its own task; never imply all four modes apply simultaneously.

## Claim limits

Chat and saved structured limits already reach the WIBEZ backend. This film describes the selected Firebase hybrid inference paths, not a promise that the entire app is local. The separate general W assistant is outside this demonstration.

Cloud field selection minimises inputs; it is not a general personal-data redactor. Review public description and refinement text before sending them. Source checks support specific venue, price and hours facts; they do not prove every generated sentence correct.

The device prompt limit is a character budget, not a measured token count or exact context-window size. Claim no savings percentage, speed improvement or measured accuracy gain. The privacy ledger records hybrid-task routes and declared fields; it is not a complete network, billing or token audit. Reopen or reload it after actions because it reads storage on mount.

Receipt OCR is a separate consented Google Document AI operation, outside the Firebase hybrid routing ledger. The founder should review extraction and financial totals on screen. A booking request stays a request, and no real payment is needed for recording.

## Acceptance

- Local and cloud inference, option reuse and receipt extraction have actual recording evidence before the film is called complete.
- Founder and app footage remain authentic; the opening alone is labelled as an illustrated scenario.
- Voiceover and subtitles preserve the approved copy; subtitles are aligned to recorded speech.
- Chapter labels appear one at a time, and all five boundaries are demonstrated.
- Final duration is 2:55 including the five-second end card.
- Verify the public project URL, public YouTube playback while signed out, and English captions before using the video link in the submission.

## Source checks

Implementation references and pending runtime checks are separated in the [recording checklist](video/RECORDING-CHECKLIST.md). The current router, pool and receipt code take precedence over older planning prose.

- [Firebase hybrid guide](HYBRID-INFERENCE.md) and [boundary blueprint](HYBRID-INFERENCE-BLUEPRINT.md).
- [Task router](../../apps/mobile/src/ai/router.ts), [runtime guard and validation](../../apps/mobile/src/ai/run-task.ts), and [local option pool](../../apps/mobile/src/lib/option-pool.ts).
- [Receipt consent and review](../../apps/mobile/app/wallet/compose.tsx).
- [Official hackathon rules](https://firebasehybridaihackathon.devpost.com/rules): runtime footage, public YouTube video no longer than three minutes, English or English subtitles.
