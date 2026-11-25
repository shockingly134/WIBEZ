# WIBEZ

Group chat and activity planning for Singapore.

For local development, install Node.js 20+ with Corepack and start PostgreSQL. Create the local database once if needed: `createdb wibez_dev`.

```sh
./dev setup    # First run: dependencies, ignored .env, migrations, local admin
./dev          # Start everything and open http://localhost:8081
```

Local test login: **admin@wibez.test** / **WibezLocal!2026**. The mobile sign-in screen also offers **Continue as local test admin**. This marked account is disabled outside development auth.

Keep the terminal running. Use `./dev doctor` for diagnostics and `./dev stop` to stop this checkout's servers. Setup preserves existing groups and messages.

See [local development instructions](docs/LOCAL-DEVELOPMENT.md) for configuration, team setup, PostgreSQL, and login help. Product and architecture documentation is under `docs/`.

## Explore, W assistant and wallet

The mobile tabs are Chats, Explore, W Assistant, Wallet and You. Explore contains events and the calendar. W provides private conversations, selected group context and reviewed action drafts. Wallet tools include receipt OCR, flexible splits, budgets, charts, imports and correction history. Notification settings control delivery and quiet hours.

See the [implementation summary](docs/EXPLORE-ASSISTANT-WALLET.md), [assistant and Google Calendar setup](docs/ASSISTANT-AND-CALENDAR.md), [wallet tools](docs/WALLET-TOOLS.md), [notifications](docs/NOTIFICATIONS-AND-JOBS.md) and [Railway deployment guide](docs/RAILWAY-DEPLOYMENT.md).

Nebius, Google Calendar and physical-device push require their own configured credentials and live acceptance checks. The local test admin cannot connect a Google account because its email is not verified.

## Hybrid AI with Firebase AI Logic (#BuildHybridAI)

> Cloud knows the world. Your phone knows you. Neither knows both.

WIBEZ is a web app for desktop Chrome. Every model call goes through **Firebase AI Logic**: **Gemini Nano** runs on your device through Chrome's built-in model, and **Gemini** runs in the cloud through the Agent Platform API, protected by **App Check** (reCAPTCHA Enterprise). Where a task runs depends on whose data it reads, never on the model.

| Feature | Runs on | Mode | Why there |
|---|---|---|---|
| Draft from chat | Your device | `only_on_device` | Reads your group's raw chat and names. They never leave the device. |
| Would this work for me? | Your device | `only_on_device` | Your limits and own words stay private; only you see the answer. |
| Share note | Device first | `prefer_on_device` | One short public line; free and fast on the device. |
| Write options | Cloud first | `prefer_in_cloud` | Public plan fields and web search results; quality matters. |
| Refine options | Cloud | `only_in_cloud` | Always longer than the on-device limit. |
| Booking review | Cloud | `only_in_cloud` | The venue's public terms and money; uses the stronger model. |

How the split is enforced:

- **Router** (`apps/mobile/src/ai/router.ts`) picks the mode per task; private and raw-chat tasks have no cloud branch at all. A test checks every combination.
- **Pre-call check** (`guardCall`) forces any device-only task back to `only_on_device`, or stops it when no on-device model is ready. An after-call tripwire discards a device-only answer that reports `in_cloud`.
- **The model points, code decides.** Draft from chat returns phrases that code checks against the chat (`resolveBrief`). Cloud answers pass server-side truth gates that keep only facts quoted in a source; every money figure is computed in integer cents.
- **Ranking is maths, not AI.** A tested planning engine (`packages/core/src/planning`) ranks options from members' sealed limits: budget (unknown prices are never treated as free; `++` adds service charge and GST in cents), halal (for meals only, so a climbing gym or karaoke room is never ruled out for it), opening hours, the last train home, transit time from each member's MRT station by Google Maps, and travel fairness (an option is marked down when the longest trip is over twice the typical one). Exact ties go to the order W listed the options in, so the same facts always give the same answer.
- **Attribution gate.** Before the group sees a ranking, the gate replays the engine across plausible worlds and releases only a view that cannot shift the odds on anyone's private limit by more than 2×. When naming the best option would hint at one person's budget, the card shows W's original order with no badge. No count of who can attend is ever shown.
- **Privacy ledger.** You > What left your device lists every AI action, where it ran and the field names sent, never content.
- **Every fallback says why.** Model downloading, needs setup, no on-device model, offline, cloud switched off, or an unusable answer: each feature names the reason and offers the manual path, never a bare error.
- **Kill switch.** Remote Config (`ai_enabled`, `ai_cloud_enabled`, `ai_cloud_model`, `ai_review_model`) can turn AI off during a demo.

Try it: enable Chrome's built-in model (`chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`), sign in, make a plan and press **Draft from chat**, then open **You > What left your device**. Eval numbers for Nano and cloud Gemini come from the dev-only page `/dev/hybrid-eval`.

### Judge demo

```sh
pnpm db:seed:demo                  # local database
pnpm db:seed:demo --allow-remote   # any other database, such as the hosted one
```

This creates five accounts and two groups planning in Kallang, with a week of chat, private planning profiles and four real venues (Climb Central, Teo Heng KTV, Seoul Garden, Asia Grand). Each venue is quoted from its own page with the date it was checked. Running it again replaces only the demo accounts, and dates move with the day you run it.

- **Kallang Saturday crew.** Five friends. Karaoke is the only option everyone can do, but saying so would hint at one member's budget, so the gate shows no best fit.
- **Kallang climbing crew.** The same venues without that member. Nothing private decides the result, so the card names Climb Central as **Best fit for the group**.

Sign in as `priya@demo.wibez.test` (the judge account, which starts with the first-run questions). The other accounts are `aisha`, `weiming`, `arun` and `jiahui` on the same domain. All share `DEMO_PASSWORD` from `.env`; without one, a password is generated and printed once. Set `DEMO_EMAIL_DOMAIN` to change the domain.

See [judge testing notes](docs/hackathon/JUDGE-TESTING.md) and the [demo video script](docs/hackathon/VIDEO-SCRIPT.md).

## License

Apache License 2.0. See [LICENSE](LICENSE).
