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
