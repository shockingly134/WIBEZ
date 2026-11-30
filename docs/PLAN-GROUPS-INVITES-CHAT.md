# WIBEZ first milestone: groups, invites, chat, and a planning host

> Historical 4–5 October proposal. Its Firebase password/Firestore/age-gate assumptions and provider selection are superseded. Current chat uses the authenticated Postgres API, existing users use WIBEZ password sessions, and the invite beta has no DOB/age gate. For current contracts use [authentication](AUTHENTICATION.md), [architecture](ARCHITECTURE.md) and the [Firebase hybrid specification](hackathon/HYBRID-INFERENCE.md). The original proposal below remains historical context, not an implementation checklist.

## Decisions and outcome

Decisions confirmed on 4 October 2026:

- Keep the group-first product. Build for both iOS and Android.
- First working milestone: people can sign up, create a group, invite a friend, chat, and ask the AI host to turn the conversation into an activity plan.
- Use Firebase email/password sign-in for this invite-based beta. Keep the server-side 18+ gate. Phone verification remains a later requirement before matchmaking opens.
- The host responds only when mentioned or explicitly asked. It helps draft a plan; it does not submit booking requests, quote prices, or claim a booking exists.
- No Firebase or Postgres project exists yet. Obtain a domain for production invite links. Use emulator and development links while those are being set up.
- No real concierge trials have happened. Validate the group and invite flow with real friends before designing the booking queue around assumed behaviour.

**Milestone acceptance:** On two physical devices, one user creates a group and shares an invite. Another user signs up, passes the age gate, accepts the invite, and both exchange messages. Either can ask the host for a plan; both see the same saved draft with missing details clearly marked. A non-member cannot read or post messages. The flow works on iOS and Android development builds.

## Phase 0: documentation discovery and design contract

Read these sources before editing code:

- Local product and existing patterns: [PRODUCT.md](PRODUCT.md), [ARCHITECTURE.md](ARCHITECTURE.md), [CLAUDE.md](../CLAUDE.md), [P2–P4 briefs](PROMPTS.md), [current API](../apps/api/src/index.ts), [Drizzle schema](../packages/db/src/schema.ts), and [mobile routes](../apps/mobile/app/).
- Expo: [SDK upgrade walkthrough](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/), [Firebase integration](https://docs.expo.dev/guides/using-firebase/), [linking overview](https://docs.expo.dev/linking/overview/), [iOS universal links](https://docs.expo.dev/linking/ios-universal-links/), and [Android app links](https://docs.expo.dev/linking/android-app-links/).
- Firebase and React Native Firebase: [email/password Auth](https://rnfirebase.io/auth/usage), [Firestore listeners and offline behaviour](https://rnfirebase.io/firestore/usage), [Admin ID-token verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens), [security-rule conditions](https://firebase.google.com/docs/firestore/security/rules-conditions), [rule tests](https://firebase.google.com/docs/firestore/security/test-rules-emulator), and [Auth emulator](https://firebase.google.com/docs/emulator-suite/connect_auth).
- API and database: [Hono typed middleware](https://hono.dev/docs/guides/middleware), [Drizzle inserts and returning](https://orm.drizzle.team/docs/insert), [Drizzle transactions](https://orm.drizzle.team/docs/transactions), and the [standalone `drizzle-zod` pattern](https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-zod/README.md) used with the repo's Drizzle 0.x version.
- Host: [Nebius JavaScript quickstart](https://docs.tokenfactory.nebius.com/quickstart), [model listing](https://docs.tokenfactory.nebius.com/api-reference/models/list-models), [structured output](https://docs.tokenfactory.nebius.com/ai-models-inference/json), and [function calling](https://docs.tokenfactory.nebius.com/ai-models-inference/function-calling).

Allowed patterns verified during discovery: `getAuth()` with `createUserWithEmailAndPassword`, `signInWithEmailAndPassword`, and `onAuthStateChanged`; Firebase Admin `getAuth().verifyIdToken(idToken)`; Firestore `onSnapshot` with unsubscribe; Hono `createMiddleware` with typed context variables; Drizzle `db.insert(table).values(...).returning()` and `db.transaction(...)`; Nebius's OpenAI-compatible `client.chat.completions.create({ model, messages })`. Recheck signatures against installed versions after dependency changes and discover the actual model ID from the account.

The existing Expo package set is inconsistent: `expo ~53` is paired with React 18, React Native 0.76, and Expo Router 4, while [SDK 53 specifies React 19 and React Native 0.79](https://expo.dev/changelog/sdk-53). The repo's architecture describes a broader v2 data model, but the SQL migration and Drizzle schema still contain a smaller, older `booking_requests` model. Treat the new milestone schema below as the next implementation target.

**Anti-pattern guards:** Do not copy current Expo Router APIs into the installed Router 4 setup before version alignment. Do not claim offline Firestore persistence with the Firebase JS SDK in React Native; [Firebase's support matrix](https://firebase.google.com/docs/web/environments-js-sdk) excludes it. Do not assume Firestore rules can query Postgres membership. Do not import `drizzle-orm/zod` with the repo's Drizzle 0.x package; use compatible standalone `drizzle-zod` unless Drizzle is deliberately upgraded. Verify structured-output support on the selected Nemotron endpoint instead of assuming every documented provider option works with every model.

## Phase 1: align the runtime and create development services

**Implement:** Follow Expo's upgrade walkthrough one SDK step at a time, then use its dependency check and doctor commands to align Expo, Router, React, and React Native. Target the current stable SDK only after each upgrade step passes. Choose React Native Firebase for Auth and Firestore so native offline message persistence works, and create iOS/Android development builds. Configure Firebase Auth and Firestore emulators for local development. Add environment validation for API and mobile; keep service credentials server-side. Set up a local Postgres database for development, then a hosted Postgres project for the device beta.

**References to copy:** Expo upgrade and Firebase integration links in Phase 0; [React Native Firebase setup](https://rnfirebase.io/) and [Firestore offline behaviour](https://rnfirebase.io/firestore/usage). Use the existing scripts in [root package.json](../package.json) and [mobile package.json](../apps/mobile/package.json) as the starting point.

**Verify:** Dependency doctor passes; app boots in iOS Simulator and Android Emulator, then on physical development builds; API health route runs; emulator Auth and Firestore connections work; fresh typecheck runs without relying on Turbo's cached result.

**Avoid:** Keeping mixed Expo package versions; committing keys; using Expo Go as proof that native Firebase or production links work.

## Phase 2: identity, age gate, and minimal group data

**Implement:** Define only the data needed now: `users`, `groups`, `group_members`, `group_invites`, a thread anchor, draft activity plans, and `host_actions`. Keep UUIDs and UTC `timestamptz`; derive validation with a compatible `drizzle-zod` version. Expose schema-only code to shared contracts without importing the server's Postgres client into mobile. Replace the unused old baseline migration because no Postgres project or deployed data exists. Create Auth middleware that verifies the Firebase ID token and binds its UID to the API user. Register display name and DOB with a server-side 18+ check. Send an email verification link and require a verified email before group participation; include password reset. Add a typed mobile API client and route guard. Keep a separate seed route or emulator fixture for multiple test users; never ship an account switcher in production.

**References to copy:** [current Hono route](../apps/api/src/index.ts), [current DB constructor](../packages/db/src/index.ts), [existing Zod schemas](../packages/core/src/schemas/group.ts), [standalone `drizzle-zod` schema functions](https://github.com/drizzle-team/drizzle-orm/blob/main/drizzle-zod/README.md), [Hono middleware](https://hono.dev/docs/guides/middleware), [Firebase Admin verification](https://firebase.google.com/docs/auth/admin/verify-id-tokens), [email/password and verification APIs](https://rnfirebase.io/auth/usage), [Auth API reference](https://reference.rnfirebase.io/_react-native-firebase/auth.html), and [Drizzle inserts](https://orm.drizzle.team/docs/insert).

**Verify:** New and returning users can sign in; an unverified or under-18 user cannot join a group; a forged, expired, or missing ID token fails; two test accounts stay distinct; migration and seed run from an empty database.

**Avoid:** Trusting DOB, UID, role, or `emailVerified` from the request body; writing user-visible auth errors that leak whether an email exists; allowing clients to touch Postgres directly.

## Phase 3: groups and invite acceptance

**Implement:** Add authenticated group create/list/detail/settings/member routes with explicit member and owner/admin checks. Generate short random invite tokens with expiry, usage limit, and revocation. Public preview exposes only group name, avatar, and member count. Make acceptance idempotent and enforce limits atomically in Postgres. Build mobile group list, create flow, member list, and share action. Build `/join/[token]` as a web preview that preserves the token through sign-in and opens the installed app. Start with the existing `wibez://` development scheme; after obtaining a domain, add iOS universal links and Android app links with their association files.

**References to copy:** [group routes](../apps/mobile/app/groups/), [join-page scaffold](../apps/web/src/app/join/[token]/page.tsx), [Drizzle transactions](https://orm.drizzle.team/docs/transactions), [Expo URL parameters](https://docs.expo.dev/router/reference/url-parameters/), and the platform link guides in Phase 0.

**Verify:** Create and list own groups; invite another account; reject expired, revoked, exhausted, and malformed tokens; accepting twice creates one membership and uses one invite slot; removed members lose access; links open the app on both platforms after the domain is configured.

**Avoid:** Assuming a deep link proves invite validity; exposing member identities in public preview; incrementing invite use count outside the membership transaction; using [Firebase Dynamic Links](https://firebase.google.com/support/dynamic-links-faq) as the invite foundation after its shutdown.

## Phase 4: realtime group chat and membership security

**Implement:** Store group metadata and authoritative membership in Postgres, and message content in Firestore. Mirror active membership into Firestore membership documents for rules; only API/Admin SDK may write those documents. Make the mirror operation idempotent and provide retry/reconciliation because Postgres and Firestore have no shared transaction. Clients may read and write only their groups' message documents. Use native Firestore listeners, optimistic pending state, and native offline persistence. Add read state and group mute only after base messaging works. Push notification support may follow the two-device chat proof; do not let it block chat itself.

**References to copy:** [Firestore realtime listeners](https://rnfirebase.io/firestore/usage), [security-rule conditions](https://firebase.google.com/docs/firestore/security/rules-conditions), [rule field guards](https://firebase.google.com/docs/firestore/security/rules-fields), [rules are not filters](https://firebase.google.com/docs/firestore/security/rules-query), and [rule emulator tests](https://firebase.google.com/docs/firestore/security/test-rules-emulator).

**Verify:** Two devices exchange messages live; pending offline messages send once when reconnected; member removal revokes read and write after mirror sync; non-member, signed-out, and forged-sender writes fail in rules tests; failed mirror jobs are observable and recoverable.

**Avoid:** Authorizing Firestore from a Postgres-only policy; global `allow read` for signed-in users; placing private messages in public group preview; claiming a cross-database atomic write.

## Phase 5: opt-in planning host

**Implement:** Respond only to an explicit mention or an in-chat request to plan. After sending that message, the mobile client calls an authenticated host endpoint with its message ID. The API checks group membership, verifies the stored message contains a host mention or was sent through an explicit “Ask host” action, rate limits requests, and uses the message ID as an idempotency key. Call Nebius Token Factory from the API, never the client. Give the host recent authorized group context and a narrow task: produce a draft with activity, candidate time, candidate place, participants/unknowns, and next question. Validate structured output against a schema before saving it as a draft plan. Post a concise reply and show the same plan card to all group members; allow members to correct the draft. Record intended host actions in `host_actions` before dispatch, and add global and per-group flags. The hackathon plan adds sourced venue information and votes; booking confirmations and request submission remain deferred.

**References to copy:** [host rules](ARCHITECTURE.md), [current host stub](../packages/ai/src/host.ts), [Nebius JavaScript quickstart](https://docs.tokenfactory.nebius.com/quickstart), and [official tool handling](https://docs.tokenfactory.nebius.com/ai-models-inference/function-calling) if structured tools are needed. Keep model selection configurable and verify its availability when implementing.

**Verify:** Host stays silent for ordinary chat; mention creates one response; missing facts stay marked unknown; malformed model output does not update a plan; duplicate delivery does not post twice; disabled flag suppresses calls; non-members cannot invoke the host.

**Avoid:** Passive analysis of every message; putting chat text into the system instruction; inventing facts or promises; exposing the Nebius key; using unverified model IDs or provider options.

## Phase 6: device beta and field learning

**Implement:** Create separate development and beta service configuration. Add crash/error reporting and basic instrumentation for signup, invite preview, invite acceptance, first message, and first host plan. Build iOS TestFlight and Android closed testing releases. Recruit one known friend group and observe where they stall. Record real wording and behaviour in [FIELD_NOTES.md](FIELD_NOTES.md), then adjust the next request-queue plan.

**References to copy:** [Expo development builds](https://docs.expo.dev/develop/development-builds/introduction/), [iOS universal links](https://docs.expo.dev/linking/ios-universal-links/), [Android app links](https://docs.expo.dev/linking/android-app-links/), and the existing [roadmap](ROADMAP.md).

**Verify:** Clean install and sign-in on physical iOS and Android devices; invite opens from a messaging app; account and age gates hold in release builds; two-device chat and host plan work; no dev account switcher or emulator host remains in release config; one real group completes the flow.

**Avoid:** Treating simulator-only success as deployment readiness; treating fake users as validation of invite usability; starting the admin queue before observing a real group's planning flow.

## Final verification and dependencies

Run typecheck, lint, unit tests, Firestore rule tests, API authorization tests, and an iOS/Android device walkthrough. Compare shipped flows to each cited documentation example and inspect for outdated APIs, public secrets, direct Postgres access outside the API, unguarded group reads, and unsupported booking claims. Verify the clean database migration and a fresh install rather than relying on cached Turbo results.

User-owned setup needed before remote beta: Firebase project with iOS/Android apps and Email/Password enabled; hosted Postgres project; domain and DNS access; Apple Developer and Google Play developer accounts; Nebius Token Factory account and available model; Tavily and LangSmith accounts for the hackathon integrations. Keep credentials in local/host secret stores, not in chat or Git.

The current `pnpm` launcher tried to reinstall dependencies and failed on registry access before tests ran. Turbo's cached typecheck was green, but a forced run hit the same launcher issue. This is an environment/setup issue to resolve in Phase 1, not evidence that current source fails TypeScript checking.
