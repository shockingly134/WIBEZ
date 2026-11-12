# Explore, assistant and wallet implementation

Branch: `codex/explore-assistant-wallet`. Canonical checkout: `/Users/shananth/Documents/WIBEZ`.

## Navigation and interface

The five tabs are Chats, Explore, W Assistant, Wallet and You. Explore contains the previous W/events experience: one event feed, calendar, categories, filters and joined/completed events. Event URLs remain valid. Photo and story entry points are removed from the primary experience; their data is retained.

The central W opens a personal assistant with a blue/violet liquid orb, greeting, compact prompts, conversation history, selected chat context and a text/voice composer. Agenda and balance cards are removed from this home; Wallet and assistant settings retain the underlying tools. Microphone levels drive orb motion, and read-aloud word events drive speaking pulses. Reduced motion keeps the orb still. See [voice setup and verification](./ASSISTANT-VOICE-UI.md). The Wibez meter remains above the tabs.

The assistant uses Nebius/NVIDIA. It sees only selected, permitted group context, current plans, balances and deliberately saved preferences. Its citations use local allowlisted links. Generated proposals remain editable drafts; posting to a group, creating or changing a plan, adding a calendar entry and saving expenses require explicit review. It cannot move money. Personal memory starts off and can be individually deleted or cleared.

Plans have organisers independent of group ownership, with audited transfer. Finalisation counts only explicit yes votes, requires an organiser and never manufactures votes for silent members.

## Calendar and notifications

Connect the main Google calendar through assistant settings. Google identity must match the verified WIBEZ account email. Tokens are encrypted at rest. WIBEZ only writes tracked event IDs it created. Calendar edits do not update group plans. Conflicts require acknowledgement; background reconciliation follows approved plan changes and cancellations.

Notification settings include category frequency, title-only versus full previews, quiet hours, app quiet-hour exceptions, sound, vibration, badges, group muting, reminder offsets and optional capped proactive suggestions. The browser uses an in-app inbox. Native push uses Expo with real device credentials. See [notification setup](./NOTIFICATIONS-AND-JOBS.md).

## Wallet

Money tools provide search, categories, charts, CSV export, import preview/deduplication, default split templates, recurring review drafts, receipt OCR with editable itemisation, shared items, GST/service charge, foreign-currency provenance and locked integer SGD amounts. Budgets support personal/group/plan/category/month scopes with warning thresholds. Corrections require reasons and preserve prior revisions and confirmed settlements. Offline drafts remain private to the active account and require review before submission.

See [wallet details](./WALLET-TOOLS.md). This is a ledger and PayNow coordination experience. It does not issue bank cards, hold a wallet cash balance or connect live bank accounts.

## Running and configuration

Use `./dev setup` after pulling new dependencies/migrations, then `./dev`. The launcher starts the API, background worker, Next.js console and Expo browser preview. Tests use a separate local database ending in `_test`; development chats are not test fixtures.

The application is implemented locally. Nebius responses, Google account linking and real native push still require configured external credentials and live acceptance checks. Docker build definitions and Railway instructions are in [deployment setup](./RAILWAY-DEPLOYMENT.md). No production deployment is implied by local builds or mocked-provider integration tests.

## Verification on 19 October 2026

- The full isolated-database regression suite passed: 913 tests (238 core, 62 mobile helpers, 54 database and 559 API tests). A subsequent targeted ledger logging check also passed all 9 tests.
- All seven workspace packages passed TypeScript checks. Lint passed with no errors and eight existing mobile warnings; the API does not currently have an ESLint gate.
- Expo exported the final JavaScript bundles for iOS, Android and web. The Next.js production build passed using a separate build directory. These are not signed native store builds.
- The production mobile static server served deep links and rejected unavailable/private file paths. Docker images were not built because the local Docker daemon was unavailable.
- A synthetic receipt completed real private upload, background OCR and authenticated retrieval in 901 ms, without creating a ledger expense.
- The browser preview was checked for navigation, assistant layout, calendar/notification settings and the exact S$10.01 split preview. The expense preview was not submitted. Physical-device accessibility, push and Google/Nebius acceptance checks remain required.

Native session tokens now use the platform secure store. Account deletion clears private working data and credentials while preserving shared ledger/audit history; pending payment claims must be resolved first. Race tests cover stale calendar approvals and requests attempting to recreate private data after deletion.

## Reference approach

The assistant uses documented OpenJarvis patterns (personal sessions, scoped memory, scheduled work and constrained tools) implemented in the existing TypeScript stack. Wallet capabilities follow Splitwise's public feature descriptions. No proprietary Splitwise source or private APIs were accessed.

- [OpenJarvis](https://github.com/open-jarvis/OpenJarvis)
- [Splitwise Pro features](https://www.splitwise.com/pro)
