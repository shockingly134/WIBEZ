# Deploying WIBEZ

This is the optional Railway topology, not proof of a hosted release. For the
28 November Firebase/Cloud Run target and current blockers, use
[the release runbook](RELEASE-DEPLOYMENT.md). The suggestion flow uses Tavily
plus browser Firebase AI Logic; the separate W assistant still uses Nebius.

Use the repository root as the build context for every service. The Dockerfiles install the pinned workspace dependencies, retain the shared TypeScript packages and run as an unprivileged user. `.dockerignore` excludes local secrets and development data.

## Services

| Service | `RAILWAY_DOCKERFILE_PATH` | Public domain | Main settings |
| --- | --- | --- | --- |
| API | `deploy/api.Dockerfile` | Yes | Database, auth, CORS, integrations |
| Worker | `deploy/worker.Dockerfile` | No | Same database and integration secrets as API |
| Mobile web preview | `deploy/mobile.Dockerfile` | Yes | Public API URL and Firebase web config at build time |
| Web / admin console | `deploy/web.Dockerfile` | Yes | Public API URL at build time, existing Firebase config |
| PostgreSQL | Railway PostgreSQL | No public application access needed | Persistent database and backups |

The native iOS/Android app is distributed through EAS builds, TestFlight and Google Play testing. Its Railway service serves the browser preview. Redis and a separate AI model container are not required: PostgreSQL holds durable work, and the worker calls Nebius Token Factory.

## API and worker variables

- `NODE_ENV=production`
- `DATABASE_URL=${{Postgres.DATABASE_URL}}` using the Railway reference editor.
- `ALLOW_DEV_AUTH=false`; do not deploy a local test admin password.
- `CORS_ORIGINS=https://your-mobile-preview-domain,https://your-web-domain` with exact origins and no trailing slash.
- Existing Firebase Admin project credentials, email verification settings and session/ticket secrets from the authentication documentation.
- `NEBIUS_API_KEY`, `NEBIUS_MODEL=nvidia/nvidia-nemotron-3-nano-30b-a3b`, and optionally `NEBIUS_BASE_URL`.
- `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET`, `GOOGLE_CALENDAR_REDIRECT_URI=https://your-api-domain/integrations/google/callback`.
- `INTEGRATION_ENCRYPTION_KEY`: 32 random bytes encoded as base64, or 64 hexadecimal characters. API and worker must use the same value. Store it in Railway secrets; retain it when redeploying.
- `EXPO_PUSH_ENABLED=true` once EAS/APNs/FCM are ready. Set `EXPO_ACCESS_TOKEN` if Expo enhanced push security is enabled.

Missing AI or calendar credentials leave those connections unavailable with an explanatory message. They do not disable chats, Explore or the ledger. No live provider calls have been verified without credentials.

## Build variables for the clients

For mobile web, set `EXPO_PUBLIC_API_URL=https://your-api-domain`. The Dockerfile forces development auth and App Check debugging off. It declares the three `EXPO_PUBLIC_AI_FIREBASE_*` variables and App Check site-key/provider settings actually consumed by the browser; see the [release build-variable table](RELEASE-DEPLOYMENT.md). These select an optional AI-only app and do not migrate the shared Auth configuration. Never pass Admin private keys or debug tokens to a client build.

For Next.js, set `NEXT_PUBLIC_API_URL=https://your-api-domain`. Public API URLs are bundled at build time: rebuild after changing them. Registration and recovery currently use `packages/core/src/firebase-config.ts`, still identifying the older project; generic Firebase environment variables do not override it. Align its complete actual app configuration with `wibezhackathon` before release, then verify authorized domains and email-link continuation URLs. Remote configuration remains an owner-authorized step.

## Migrations and launch

Apply migrations once per release through the API service's pre-deploy command:

```bash
pnpm --filter @wibez/db db:migrate
```

Do not run `db:reset` or development seeds against the deployed database. Deploy the API, then the worker and clients. API liveness is `/health`; `/ready` checks DB connectivity with a three-second response deadline (not schema or provider readiness). Run `pnpm db:verify` after migrations. The Railway worker is a persistent process; the Cloud Run alternative uses the protected [scheduled tick](SCHEDULED-JOBS.md).

Check sign-in, group access, a test expense, pending versus confirmed settlement, inbox settings and an assistant request after deployment. Connect a test Google account with the same verified WIBEZ email, review calendar conflicts and confirm that unrelated calendar entries remain untouched. Native push must be tested on a configured device build.

Receipts are stored privately as bounded database bytes for this beta. Include them in backup/storage estimates. Uploaded images never use the public social image route. Monitor database size, durable job failures, OCR CPU use and provider spend before increasing traffic.

## Native builds

Set the production `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_AUTH_WEB_URL` and `EXPO_PUBLIC_EAS_PROJECT_ID` in the EAS environment. Keep the shipped Firebase project aligned with the API's Firebase Admin project. Run EAS project setup and configure APNs/FCM credentials with the account owners. `apps/mobile/eas.json` includes development, preview and production profiles; `expo-dev-client` and the notifications plugin are installed.

Google OAuth testing mode requires the intended test accounts to be listed in Google Cloud. Existing legacy accounts without a recorded email proof must complete email recovery before connecting Google. Request only the configured identity, owned-calendar event and free/busy scopes.

## Sources

- [Railway Dockerfile configuration](https://docs.railway.com/builds/dockerfiles)
- [Expo push setup](https://docs.expo.dev/push-notifications/push-notifications-setup/)
- [Google Calendar OAuth scopes](https://developers.google.com/workspace/calendar/api/auth)
- [Nebius Nemotron Nano quickstart](https://github.com/nebius/token-factory-cookbook/blob/main/models/nemotron/nemotron3-nano-30b.md)
