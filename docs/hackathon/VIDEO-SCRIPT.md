# WIBEZ demo video script (under 3 minutes)

Record at 1080p in desktop Chrome with Gemini Nano ready. Keep the Privacy ledger open in a second tab. Times are targets.

| Time | On screen | Voice-over |
|---|---|---|
| 0:00–0:15 | Group chat with friends arguing about Saturday | "Planning with friends in Singapore takes dozens of messages. Somebody can't afford it, somebody needs halal, somebody lives in Pasir Ris. Nobody wants to say that in the group." |
| 0:15–0:25 | Title card: *Cloud knows the world. Your phone knows you. Neither knows both.* | "WIBEZ splits the work between Gemini Nano on your device and Gemini in the cloud, with Firebase AI Logic." |
| 0:25–0:50 | Tap **Plan something > Draft from chat**. Fields fill in. | "Draft from chat reads a week of messages, on this device only. The chat and everyone's names never leave the laptop." |
| 0:50–1:00 | Ledger tab: **On this device · nothing sent** | "Every AI action is listed here: where it ran and what was sent. Here, nothing was." |
| 1:00–1:25 | Options appear, written in the cloud from public search results | "Finding venues needs the web, so that part runs in the cloud. It only sees the plan's public fields, never the chat or anyone's limits. Every fact on a card must quote its source, or code drops it." |
| 1:25–1:50 | Saturday crew card (no badge), then the climbing crew card with **Best fit for the group**; tap **Would this work for me?** | "The order is maths, not AI. A planning engine weighs each member's private budget, halal need and Google Maps transit time. In this group, saying which option fits would hint at one friend's budget, so the app says nothing. In this one, it's safe, so it names the best fit. And 'would this work for me' runs on my device, against my own notes." |
| 1:50–2:25 | Choose an option, then the **Before we book** card | "Before anyone books, the stronger cloud model reads the venue's own terms: cancellation, deposit, minimum spend, service charge. Each line quotes the page. The total in dollars is computed by code, never written by the model. Two taps to send the request, and nothing says booked until a person confirms." |
| 2:25–2:40 | Ledger tab: **Cloud · sent venue pages, date, headcount** | "Cloud calls show field names and size, never content." |
| 2:40–2:55 | Router code and test run, briefly | "Under the hood, a router picks the mode per task, a pre-call check stops private data from reaching the cloud, and a tripwire throws away any answer that ran in the wrong place." |
| 2:55–3:00 | Logo and URL | "WIBEZ. Plans your group actually goes to." |

## Shot checklist

- [ ] Nano shows Ready in `chrome://on-device-internals`
- [ ] `pnpm db:seed:demo --allow-remote` run on the day (dates move with the run); both demo groups show
- [ ] Remote Config `ai_enabled` and `ai_cloud_enabled` set to true
- [ ] Privacy ledger cleared before recording (so only this run shows)
- [ ] No API keys, debug tokens or real email addresses visible on screen
