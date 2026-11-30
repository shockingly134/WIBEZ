# WIBEZ: Saturday? · Canva production kit

A 2:55 English demo, including its five-second end card. This kit is a storyboard and asset pack, not a rendered video or a Canva document. Original recording-package files are preserved. The revised narration is a proposed replacement, authorised by the new request to improve it.

## Creative direction

Follow one Saturday outing throughout. A violet dotted boundary around the device becomes the recurring visual: private drafting stays inside; only the reviewed public plan crosses to cloud research. Code appears alongside validation and calculations. Keep the same fictional group, outing and sample receipt in every recording.

Use the supplied Singapore illustration for the opener and optional closing background. Mark the fictional chat as **Illustrated scenario**. Give product recordings most of the running time; use diagrams to explain a visible action. Never substitute generated UI or an illustration for footage of a functioning feature.

## Colour scheme

| Colour | Hex | Role |
|---|---|---|
| Pale lavender | `#F8F5FE` | Main canvas, about 70% of the visual area |
| White | `#FFFFFF` | Recording frame and speech bubbles |
| Deep plum | `#20162F` | Main text, Code badge, subtitle background |
| Violet | `#6730CA` | Device badge, privacy boundary, selected text |
| Soft violet | `#E9DDFB` | Supporting fills |
| Blue | `#145FAD` | Cloud badge and public-research connections |
| Cyan | `#4CC9F0` | Small assistant highlights; dark text on cyan |
| Coral | `#C83A4F` | One important action or objection per frame |
| Muted plum | `#62596E` | Supporting text |

These extend the repository's Electric WIBEZ direction. Device/Cloud/Code colours are video teaching cues, not claims about provider branding. Do not use cyan as small text on white. Pair every colour with a written label. Reserve red/error styling for a real error.

## Canva setup and layout

Create a 1920 × 1080 landscape video with ten pages. Page durations: **17, 13, 25, 20, 22, 18, 20, 25, 10, 5 seconds**. Total: **175 seconds**. Use the timings in `timeline.csv`; it is a reference table, not an automatic Canva timeline import.

Use Manrope Bold for headlines and Inter for body/captions, if available in your Canva account; Arial is the fallback. Suggested 1080p sizes: title 76–96, section label 24–28, supporting sentence 32–36, subtitles 36–42. Font values are starting points; check the exported film on a phone.

Use 96px side margins. On product scenes, place the recording at x96/y392, width1240/height490, with a short explanation to its right. When the original UI is too small, expand the recording to almost full frame and zoom into the control being used. Avoid fitting an entire desktop app inside a decorative phone frame.

Caption position is an overlay near the lower edge, with two lines maximum. Move or reframe the recording when a caption obscures the active control. The subtitle bars in the SVGs are layout guides: replace their text and remove all guide labels before export. Captions must follow the recorded voice, not the draft page timings.

## Ten frames

Open `index.html` for the complete storyboard. The ten SVG files are reference layouts, not functioning UI or finished scenes. You can upload them to test Canva's SVG import, but recreate headings, shapes and badges as Canva elements for reliable text editing and animation. If SVG text does not import correctly, use the HTML preview as your reference.

| Time | Frame | What the viewer must see |
|---|---|---|
| 0:00–0:17 | Saturday? | Fictional copy/paste loop and objections, illustration background |
| 0:17–0:30 | What would you share? | Founder or actual app footage beside Device / Cloud diagram |
| 0:30–0:55 | Private details. Device only. | Successful private draft, reviewed public form, private fit check |
| 0:55–1:15 | Research with sources. | Actual venue research, evidence, options and votes |
| 1:15–1:37 | Use the results again. | Show more, then code-only budget trial |
| 1:37–1:55 | Keep private tasks private. | Real unsupported-device state and manual form |
| 1:55–2:15 | Read. Review. Reconcile. | Terms, OCR consent, reviewed items, split and wallet |
| 2:15–2:40 | See how W handled it. | Singlish example, validated result and privacy ledger |
| 2:40–2:50 | Privacy sets the route. | Founder or same group's actual plan and route diagram |
| 2:50–2:55 | WIBEZ | Existing logo, verified project URL, Firebase AI Logic credit |

Show each full boundary label for about three seconds, then keep a smaller corner label. Keep supporting terms as captions attached to matching actions:

- **Hybrid inference:** local/cloud routing through Firebase AI Logic.
- **Few-shot prompting:** supplied Singlish examples guiding a draft.
- **Source grounding:** retrieved venue evidence supplied to cloud generation.
- **Deterministic computation:** code-only budgets, validation and splits.
- **Data minimisation:** task-specific public inputs rather than the full conversation.

Routing labels must match the task: private draft/fit `only_on_device`; short public share note `prefer_on_device`; eligible public option generation `prefer_in_cloud`; long public prompts/refinement/booking review `only_in_cloud`. A configured mode alone does not establish the actual execution source. Put the mode label on one action at a time, not a wall of four labels.

## Pictures and recordings

**Provided:** one original Singapore social illustration, ten SVG layout references, HTML storyboard, revised narration, CSV timing table and JSON scene outline.

**Capture from the app:** private drafting/form, private fit model result, venue cards and sources, voting, Show more, budget trial, manual fallback, booking terms, receipt consent, extraction review, split, wallet and privacy ledger. Use fictional members and a synthetic private note. Use a sample receipt with invented merchant/contact details and reconciled totals.

**Use existing files:** the actual WIBEZ logo; add official Firebase branding only from approved brand assets. The text credit “Built with Firebase AI Logic” is sufficient. Do not generate imitation Google or Firebase logos.

**Optional human clips:** two short founder appearances. You do not need these to begin editing: actual app footage with your recorded voice can fill those two slots. Record the narration in your own voice, one paragraph at a time. The proposed script has 302 whitespace-separated words, leaving room for clicks and pauses. Time a full read before locking the edit; word count is not a runtime measurement.

No additional stock venue photos are required. The app's own cards, the opening illustration and the diagrams are enough. Decorative photos during evidence scenes would compete with the UI.

## Animation and sound

Use a 0.25–0.35 second dissolve for most cuts. Let chat bubbles arrive one at a time. Move a single reviewed public-plan shape across the privacy boundary in the introductory diagram. For code-only scenes, highlight Code and keep the cloud connection still. Use a slow, subtle zoom on the opening illustration; keep the final card still.

Keep boundary scenes on screen while the app action continues; do not spend several seconds on a separate chapter slide each time. Treat transitions as part of the existing page timings and check the exported duration.

Choose an instrumental track without vocals, then mix it quietly beneath the voice. Adjust by listening on phone speakers and headphones; Canva's percentage slider is not a calibrated loudness target. Use a few soft clicks for the illustrated chat, not a sound on every label. Confirm music and illustration usage permissions for the public upload.

## Narration changes and checks

`narration-revised.txt` preserves the original story, five boundaries and service distinctions, while removing repeated spoken “At the … boundary” introductions. Full technical names remain on screen. The privacy claim stays specific to cloud AI inputs; the video must not imply that WIBEZ's backend never stores chat or planning details.

The supplied package marks runtime evidence as pending. Before using the present-tense narration, record successful on-device and cloud calls, verify Show more makes no new search/generation call, and show the actual OCR consent/review flow. Document AI is separate from hybrid Gemini inference. The ledger is routing metadata, not a complete network audit or token meter. Use labelled cuts to shorten waits; do not stage a failed action as a successful result.

The newer quote lifecycle is still being implemented in this workspace. This kit does not add claims that it is finished. Show only the verified request/quote status in the footage. Do not imply automatic booking, captured payment or an actual reservation. Keep booking/finance within their twenty seconds.

English subtitles must be aligned after voice recording. Add the verified project URL; it was absent from the supplied package. Export an MP4 at 1080p, aim for 30fps where the export offers it, and inspect the exported file's full duration and subtitle readability. Target 2:55 including the end card, with a hard maximum of 3:00. Public YouTube upload and signed-out playback checks remain a later publishing step.

Editorial review: one model-only rewrite pass. No writing detector, marks normalizer or preservation validator was run. SVG syntax, scene durations and package contents were checked locally; Canva import and final playback are not yet verified.

## Canva references

- [Upload formats and SVG requirements](https://www.canva.com/help/upload-formats-requirements/)
- [Download a video](https://www.canva.com/help/download-as-video/)

