# WIBEZ: testing notes for judges

WIBEZ is a group-planning web app for friends in Singapore. It splits each AI task between Gemini Nano on your device and Gemini in the cloud, using Firebase AI Logic hybrid inference. The rule that decides where a task runs is **whose data it reads**, not which model is better.

- **Live app:** `<deploy URL — fill in after firebase deploy>`
- **Code:** this repository (Apache 2.0)
- **Browser:** desktop Chrome 138 or later. Other browsers work but run the cloud-only path.

## 1. Before you start (2 minutes)

1. In Chrome, open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it to **Enabled**, and relaunch.
2. Open `chrome://on-device-internals`. Under Model status, Gemini Nano should be **Ready**. If it says downloadable, the app offers a **Set up private AI** button that starts the download (about 2 GB, once).
3. Sign in with the judge account below, or register with any email you can open.

| Account | Email | Password |
|---|---|---|
| Judge | `<fill in>` | `<fill in>` |

`<To do before submission: put the judge account in a demo group with three friends, a week of chat and a shortlist of options.>`

## 2. What to try (about 8 minutes)

| # | Try this | Where it runs | What to look for |
|---|---|---|---|
| 1 | Open the demo group, tap **Plan something**, then **Draft from chat** | Device only | Date, budget, area and activity are filled in from the chat. |
| 2 | Open **Profile > What left your device** | — | The draft is listed as **On this device · nothing sent**. |
| 3 | On the shortlist, tap **Would this work for me?** on any option | Device only | A private verdict from your own budget, halal need and notes. Try a different budget: it rechecks and saves nothing. |
| 4 | Tap **Write it** next to the note when sharing options | Device first | A one-line note. The badge says whether it was written on the device or by cloud Gemini; numbers are always stripped. |
| 5 | Look at the order of the options | No AI | A planning engine ranks them from each member's sealed limits and Google Maps transit times. *Best fit for the group* appears only when that cannot reveal anyone's limit. |
| 6 | Choose an option that needs booking | Cloud only (stronger model) | A **Before we book** card: cancellation, deposit, minimum spend and service charge, each with a quote from the venue's own page, and the all-in total in Singapore dollars. Confirming takes two taps. |
| 7 | Back in the ledger | — | The booking review is listed as **Cloud · sent venue pages, date, headcount**: field names and a character count, never content. |

## 3. Why each task runs where it does

| Task | Mode | Reason |
|---|---|---|
| Draft from chat | `only_on_device` | Raw chat and names never leave the device. |
| Would this work for me? | `only_on_device` | Personal limits and notes never leave the device. |
| Share note | `prefer_on_device` | Short public text: free and fast locally. |
| Write options | `prefer_in_cloud` | Public fields plus web search results make a long prompt. |
| Refine options | `only_in_cloud` | Always longer than the on-device budget. |
| Booking review | `only_in_cloud` | Long venue pages and money; uses the stronger model. |

## 4. Safety checks you can verify in the code

- **Router:** `apps/mobile/src/ai/router.ts`. Private tasks have no cloud branch. `router.test.ts` checks every combination of task, connection, device state and size.
- **Pre-call check and tripwire:** `guardCall` forces a private task back to the device, or stops the call. After the call, `run-task.ts` throws away a private answer that reports `in_cloud`.
- **The model points, code decides:** a chat draft must quote phrases that exist in the chat (`draft-from-chat.ts`). The booking review must quote the venue's page for every term, and money is computed in integer cents on the server (`packages/ai/src/booking`).
- **Attribution gate:** `packages/core/src/planning/attribution`. Before showing a ranking, it replays the engine across plausible worlds and only releases a view that does not shift the odds on anyone's private limit by more than 2×.
- **Kill switch:** the Remote Config keys `ai_enabled` and `ai_cloud_enabled` turn AI off without a deploy. The app then shows manual forms, never an error.

## 5. When things are not ready

| State | What you see |
|---|---|
| Nano downloadable | **Set up private AI** button, with a progress bar |
| Nano downloading | "Private AI is still downloading; fill it in yourself" |
| Browser has no Nano | Private tasks offer the manual form; cloud tasks still work |
| Offline | Private tasks work; cloud tasks say "Needs a connection" |
| Cloud switched off | Cloud tasks say "Cloud AI is switched off for now" |
| Unusable answer | Retries once, then the manual form with a reason |

## 6. Known limits

- The planning weights are designer-set and not yet calibrated on real groups.
- Venue entries in the demo group are fictional; covers are AI illustrations.
- WIBEZ never books on its own. A booking request goes to the team, and nothing says "booked" until a person confirms it.
