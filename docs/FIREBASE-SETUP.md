# Firebase setup for hybrid planning

This guide describes the repository implementation, checked on 30 November
2026. It does not certify a deployed project, valid credentials, remaining
quota or a successful model call. Start with [local development](LOCAL-DEVELOPMENT.md)
and read the [hybrid inference specification](hackathon/HYBRID-INFERENCE.md)
for task routing and data boundaries.

The supported hybrid implementation is Expo **web** in compatible desktop
Chrome. Native iOS/Android builds currently disable these AI tasks and offer
manual paths. The separate general W Assistant uses Nebius; it is not required
for Firebase planning and is outside this guide.

## 1. Understand which project each service uses

- **Default browser app and email verification:** public configuration in
  [`packages/core/src/firebase-config.ts`](../packages/core/src/firebase-config.ts),
  currently `wibezhackathon`. Generic `EXPO_PUBLIC_FIREBASE_*` and
  `NEXT_PUBLIC_FIREBASE_*` placeholders in `.env.example` do not override it.
  A different Auth project requires an intentional shared-config change and
  rebuild, including the API that verifies email links.
- **Firebase AI Logic and its App Check registration:** the default app unless
  all three `EXPO_PUBLIC_AI_FIREBASE_API_KEY`,
  `EXPO_PUBLIC_AI_FIREBASE_PROJECT_ID` and `EXPO_PUBLIC_AI_FIREBASE_APP_ID` are
  supplied. Copy them from one registered Firebase web app. Partial tuples
  are rejected; they never silently fall back to the default project.
- **Remote Config:** always the default browser app, including when AI uses a
  separate app. Publish its template to the default project's configuration.
- **API Bearer-token verification:** `FIREBASE_PROJECT_ID`,
  `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` on the server. The current
  verifier explicitly uses this certificate tuple; setting Cloud Run identity
  or `GOOGLE_APPLICATION_CREDENTIALS` alone does not configure it. Credentials
  must actually belong to the intended Auth project. Never relabel another
  project's credentials. See [Firebase API auth](FIREBASE-API-AUTH.md).
- **Hosting destination:** `--project` on the Firebase CLI command. The
  `.firebaserc` default is `wibezhackathon`; this does not change any runtime
  configuration or credentials.

Public web identifiers and reCAPTCHA site keys are compiled into the browser
bundle. Service-account private keys, Tavily keys and database credentials
remain server-only. Never put them in `EXPO_PUBLIC_*`, screenshots or commits.

## 2. Enable the Firebase services

In the intended project, register/confirm the web app and enable Firebase AI
Logic with the backend selected below. Follow the current
[Firebase hybrid web setup](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started)
and check the selected model is available for that backend and project.
Repository model defaults are configuration labels, not evidence of access.

`EXPO_PUBLIC_AI_BACKEND=gemini` selects `GoogleAIBackend` in this implementation.
The exact value `agent` selects `AgentPlatformBackend`; other values use the
default backend. Choose deliberately and verify billing/quota in that project;
do not infer a free allowance from the presence of a Firebase API key.

For registration/recovery, enable Firebase Authentication's Email/Password
provider and Email link sign-in, and authorize the actual callback hostname.
Local web testing uses `localhost` and `/auth/complete` on port 8081. Native
registration/recovery finish on the HTTPS Expo web origin configured through
`EXPO_PUBLIC_AUTH_WEB_URL`. See [authentication](AUTHENTICATION.md).
Firebase requires the continuation domain to be authorized; newer projects
do not include localhost automatically. See the
[email-link setup](https://firebase.google.com/docs/auth/web/email-link-auth).

The UI still signs in to WIBEZ using email/password and Postgres sessions.
Enabling Firebase providers does not migrate that session lifecycle to Firebase.

## 3. Configure App Check for the AI app

Register the **AI app selected in step 1** with App Check, authorize the actual
web origins, and verify Firebase AI Logic enforcement in the console. Client
initialization does not enable or prove remote enforcement. Follow
[Firebase's App Check instructions](https://firebase.google.com/docs/ai-logic/app-check).

- `EXPO_PUBLIC_APPCHECK_PROVIDER=enterprise` uses reCAPTCHA Enterprise;
  `v3` uses reCAPTCHA v3.
- Set `EXPO_PUBLIC_RECAPTCHA_SITE_KEY` for the default app, or
  `EXPO_PUBLIC_AI_RECAPTCHA_SITE_KEY` for a separate AI app.
- `EXPO_PUBLIC_APPCHECK_LIMITED_USE=true` requests limited-use tokens. Coordinate
  this with the service's replay-protection settings; it does not enable those
  settings itself.
- For local development only, set `EXPO_PUBLIC_APPCHECK_DEBUG=true`, restart
  Expo, and privately register the browser's debug token in the selected AI
  app's App Check settings. A separate AI app can use
  `EXPO_PUBLIC_AI_APPCHECK_DEBUG_TOKEN` for a stable local token. Both debug paths
  require a development build; never publish debug tokens or use them in a
  production export.

Without a site key/debug setup, the adapter skips App Check initialization.
On-device inference can still be possible; cloud inference against an enforced
service needs valid attestation. App Check is not WIBEZ authorization or a
spending cap.

## 4. Configure the planning API and worker

Use the root ignored `.env`, restart the launcher after changes, and set:

- `PLAN_SUGGESTIONS_ENABLED=true` and, when using saved planning limits,
  `PLANNING_LIMITS_ENABLED=true` plus
  `EXPO_PUBLIC_PLANNING_LIMITS_ENABLED=true`.
- A server-only `TAVILY_API_KEY` and an explicit
  `TAVILY_MONTHLY_CREDIT_LIMIT`. A zero limit blocks live retrieval. Group AI
  must also be enabled and the group writable. New groups default to AI off.
  A group owner/admin can open **Plan something**, reach step 3 and use
  **Enable W for this group** in the options panel. The settings-screen AI
  switch is currently disabled; use the composer action.
- `FIREBASE_SUGGESTION_MODEL` for option generation/refinement. The API passes
  this label with the browser generation claim; Remote Config's
  `ai_cloud_model` does not override it.

Keep the worker running: it performs retrieval and prepares the browser
handoff. The browser runs the planning model; the API validates its output
against stored evidence before publication. `PLAN_SUGGESTIONS_PROVIDER` no
longer selects a server-side Nebius generation path. Details and claim expiry
are in [plan suggestions](PLAN-SUGGESTIONS.md).

For credential-free retrieval tests, use the explicitly development-only
[offline fixtures](OFFLINE-SEARCH.md). Fixtures do not prove Tavily, Firebase
or App Check access and are not a production fallback.

## 5. Publish and verify Remote Config

Review [`remoteconfig.template.json`](../remoteconfig.template.json) against
[`ai-config.ts`](../apps/mobile/src/ai/ai-config.ts), then publish it to the
**default** project using the reviewed release process. It controls the hybrid
task switches, share-note/review models, device character budget and example
count. No secret belongs in Remote Config.

Initialization fetches/activates with a five-second timeout and a minimum
fetch interval of zero in development or five minutes in production. Failure
leaves the in-memory config as it was; a fresh process starts with AI and cloud
AI enabled by default. This is not continuous real-time subscription or an
instantaneous global kill switch. It does not disable the separate Nebius
assistant or replace server/group feature controls. Verify a changed switch
on the actual client before relying on it operationally.

## 6. Verify local and cloud inference independently

1. Start `./dev` and sign in with synthetic test data. Confirm manual planning
   works first. This checks the application/API, not a model.
2. On compatible desktop Chrome, follow the current
   [Prompt API prerequisites](https://developer.chrome.com/docs/ai/prompt-api)
   and Firebase hybrid web setup. Inspect `chrome://on-device-internals` and the
   app's availability state. Use **Set up private AI** if downloadable; an
   initial download needs connectivity and user interaction. Do not assume a
   mobile Chrome tab or native Expo build has this capability.
3. Run **Draft from chat** with nonempty synthetic chat or a personal-note fit
   check. Confirm a real response, not just a deterministic budget check or
   manual form. Device-only failures remain manual and never fall back to cloud.
4. In a development build, set `EXPO_PUBLIC_HYBRID_DEV=true`, restart, and open
   `/dev/hybrid-check`. **Test cloud Gemini (no device fallback)** tests the
   configured general cloud model; **Test Tavily search** separately tests
   server retrieval. These make real provider calls and may consume quota.
   The cloud diagnostic model can differ from the option-generation model.
5. Complete request options → retrieval → browser generation → source review
   → share → second-member reaction → choose. Check the actual model configured
   for this flow and its server evidence gate, not only the diagnostic.
6. Exercise unavailable Nano, network failure, feature-off and stale/retried
   generation. Private tasks must not gain a cloud fallback. Follow the
   [judge checks](hackathon/JUDGE-TESTING.md) and
   [recording evidence checklist](hackathon/video/RECORDING-CHECKLIST.md).

For each acceptance check, retain this template without credentials or private
prompt content:

```text
Checked at (UTC):
Git revision / build identifier:
Frontend origin / API environment:
Browser version / OS / device:
Evidence class: source review | mocked test | fixture UI | live provider
Task / configured backend and model:
Requested inference mode:
SDK inferenceSource: observed value | omitted (displayed source was derived)
Outcome: success | manual fallback | failure (bounded reason)
Corroborating runtime evidence / follow-up:
```

The wrapper derives a source from the mode if the SDK omits one, so a ledger
badge alone is insufficient execution-location evidence. Automated mocks,
source inspection and builds remain separate evidence classes. The dated
[release audit](RELEASE-READINESS-2026-11-27.md) and
[judge handoff](hackathon/JUDGE-POLISH-2026-11-30.md) record earlier checks and
their limits; this documentation pass performed source/configuration-consumer
review and checked official instructions, not live inference, email delivery
or hosted acceptance.

## Troubleshooting

- **Incomplete AI project configuration:** supply the complete three-variable
  tuple or leave all three unset; rebuild/restart after changing public inputs.
- **Email provider/domain error:** check Email link enablement and the actual
  callback hostname in the default Auth project. Request a fresh link after
  changing callbacks; SMTP settings do not configure the Firebase sender.
- **Cloud 403/App Check failure:** check the selected app/project, its debug
  token or production provider, allowed domain and enforcement/replay settings.
  Do not disable privacy routing to work around it.
- **Model unavailable/quota failure:** inspect backend/model access and quota
  for the selected AI project. The API's Tavily cap does not cap Gemini spend.
- **Nano unavailable/downloading:** verify current Chrome/hardware prerequisites
  and follow the setup state, or use the manual form. The surrounding app may
  still need API reads even when inference itself is local.
- **Options stay searching/awaiting model:** check worker operation, group/global
  switches, creator session and generation stage. Expired/replaced claims need
  a fresh current version; do not resubmit cached output for an old identity.
- **Switch change not visible:** check the default Remote Config project and
  initialization/fetch timing. Build-time environment changes need a rebuild;
  Remote Config changes need a successful fetch/activation.

## Hosting

Firebase Hosting serves `apps/mobile/dist`, with an SPA rewrite to `index.html`.
The Hono API/database and worker or protected scheduler remain separate services.
See the [release runbook](RELEASE-DEPLOYMENT.md) for environment, acceptance and
rollback. After the intended target is reviewed, export from the repository root
and deploy only Hosting. Inject/export the intended public `EXPO_PUBLIC_*`
values into the build process first (for example through CI build variables).
Unlike the development launcher, the direct `build:web` script does not load
the root `.env` via `node --env-file`; a working `./dev` session does not
configure a separate production export:

```sh
corepack pnpm@9.14.4 --filter @wibez/mobile build:web
firebase deploy --only hosting --project wibezhackathon
```

This is a release instruction, not an action performed by documentation work.
Review the destination before running it; use the intended separate project for
staging. `firebase.json` also declares Auth and Remote Config, so a blanket
deploy is not the Hosting-only operation above. Firebase documents the scoped
command in its [Hosting deployment guide](https://firebase.google.com/docs/hosting/test-preview-deploy).
Test HTTPS API access, CORS, Auth callback domains and App Check on the actual
hosted origin from a fresh browser profile; successful local inference does not
certify that origin.
