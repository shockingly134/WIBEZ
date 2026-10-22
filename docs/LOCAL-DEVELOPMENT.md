# Run WIBEZ locally

Use `/Users/shananth/Documents/WIBEZ` on Shan's Mac. The old `/Users/shananth/LTA/WIBEZ` path points to the same checkout. Other teammates can clone the repository into their preferred folder.

Install Node.js 20+ with Corepack and PostgreSQL. Make sure PostgreSQL is running. On macOS, `brew services list` shows the installed service; start that exact service with `brew services start postgresql@16` (substitute your installed version).

The launcher uses `corepack pnpm@9.14.4`; installing pnpm separately is unnecessary. If Corepack is missing, run `npm install -g corepack`.

## First setup on each teammate's machine

```sh
cd /path/to/WIBEZ
./dev setup
./dev
```

Setup creates an ignored root `.env` if missing, installs dependencies, applies migrations, and provisions a dedicated local test admin. It does not reset or seed the database and preserves existing groups/messages. If `wibez_dev` does not exist, create it first with `createdb wibez_dev`. The default local database connection uses your operating-system username; edit `DATABASE_URL` in `.env` if your PostgreSQL username/password differs. Local setup refuses remote database hosts and production environments.

## Daily use

```sh
./dev                 # Start API, worker, Next web/admin, and Expo web; open the mobile preview
./dev doctor          # Check database, local credentials, and server ports
./dev stop            # Stop WIBEZ servers belonging to this checkout
```

Keep the terminal running. Closing it or pressing Ctrl+C stops the servers started in it. Saving source files reloads the app; `.env` changes require `./dev stop` followed by `./dev`. Running `./dev` again reuses healthy WIBEZ servers. Occupied ports belonging to another checkout/application produce an actionable error; the launcher will not terminate them.

The first Expo page load compiles the app and can take tens of seconds. Readiness uses Metro's status endpoint so repeated page requests do not interrupt compilation.

- Mobile app: http://localhost:8081
- Next.js admin console: http://localhost:3000/admin
- API health: http://localhost:3001/health

## Local test login

The normal sign-in screen accepts:

```text
Email:    admin@wibez.test
Password: WibezLocal!2026
```

There is also a **Continue as local test admin** button near the top of the mobile sign-in screen when development auth is enabled. Email delivery is unnecessary for this local test account. Production registration and password recovery still use verified email links.

Customize `LOCAL_ADMIN_EMAIL` / `LOCAL_ADMIN_PASSWORD` in the ignored root `.env`, then run `./dev setup` to apply them and revoke old local-admin sessions. Do not commit `.env`. The account is marked as local-only: API password login and existing sessions for it are rejected when development auth is disabled, including in production. Other seeded accounts remain available in the development account picker.

Each teammate's localhost database is separate. Sharing these local credentials does not share groups/chat history between machines; shared test data requires a separately configured shared backend with individual user accounts.

The new test admin starts with no group memberships. Create a group or join one by invite to exercise chat and plans.

## If startup fails

- `pnpm: command not found`: use `./dev`; it calls the pinned package manager through Corepack.
- Missing `.env`, schema, or local account: run `./dev setup` once.
- Postgres connection fails: start Postgres, create `wibez_dev` if needed, and check `DATABASE_URL`.
- Ports 3000/3001/3002/8081 occupied by WIBEZ: run `./dev stop`, then `./dev`.
- Port occupied by another app: close that app's server or use another checkout deliberately.
- API works but the page is stale: refresh the page. After dependency or `.env` changes, stop and restart.
- Login fails after a data reset or configuration change: run `./dev setup`, refresh, and use the local test account.

`pnpm dev` uses the same launcher. `pnpm dev:raw` runs the original Turborepo workflow without these local checks, including when deliberately using a remote development database. Reserve `db:reset` / `db:seed` for intentionally replacing test data.

## Background work and tests

The launcher also starts the worker on an internal local readiness port (3002). It processes assistant replies, receipt OCR, recurring drafts, calendar sync and notifications. It needs the same root `.env` as the API. See `docs/RAILWAY-DEPLOYMENT.md` for real provider setup.

`corepack pnpm@9.14.4 test` prepares and migrates a separate local `wibez_test` database. API and database tests never use the application's `wibez_dev` data. Set `TEST_DATABASE_URL` for a custom test database whose name ends in `_test`; the local database user needs permission to create it on first run. Existing test databases are migrated without resetting them.
