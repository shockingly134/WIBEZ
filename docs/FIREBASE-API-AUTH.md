# Firebase identity on the API

Backend support for the Firebase sign-in migration is additive. Clients send `Authorization: Bearer <Firebase ID token>`. Existing WIBEZ sessions continue to work until the client sign-in migration is complete; this change does not remove the password/session or email-link verification routes.

The current UI still obtains WIBEZ sessions through email/password. A stored
Firebase email-link verification identity is not automatically the credential
used by the application's API client. The missing client login/refresh/sign-out
lifecycle must be implemented and tested before describing sign-in as a complete
Firebase Auth migration. See [current auth journeys](AUTHENTICATION.md).

The Admin SDK verifies the token with `verifyIdToken(token, true)`, including revocation and disabled-user checks. Signature, project/issuer and expiry validation remain owned by the SDK. Only identities with a verified, valid email are accepted. Invalid tokens return 401; unverified/missing emails return 403. An explicit Bearer token is validated even if the browser carries an older session cookie. Dev account switching retains its existing development flag gate.

First sign-in uses a transaction with advisory locks for Firebase uid and normalized email:

- Existing linked users retain their account, name and server-side role. Deleted linked accounts are refused.
- A verified email may link an active account whose `firebase_uid` is null. The existing id, memberships and role stay intact. An existing non-null uid is never replaced.
- A new identity receives a member account and a `wibez_scores` row atomically. Firebase custom role/admin claims never grant WIBEZ roles.
- Unique constraints remain authoritative if legacy registration races this path. Such conflicts return 409 and require another sign-in.

The existing schema already has nullable unique Firebase uids and a unique active normalized email index, so no migration or backfill is needed for this slice. Accounts with synthetic or other existing uids are intentionally not automatically relinked; any migration tool for those needs explicit review.

## Revocation scope during migration

The SDK rejects Firebase tokens revoked in Firebase. WIBEZ's `/auth/logout-everywhere`, password reset, and `/auth/sessions` currently operate only on Postgres sessions: they do not revoke or enumerate Firebase refresh sessions. Do not describe these actions as signing out a linked Firebase account everywhere. Before the client migration relies on that guarantee, add and test a Firebase authentication cutoff or refresh-token revocation flow, including failure/retry behavior and reauthentication. Ordinary WIBEZ session logout uses the same explicit Session-header precedence as authenticated requests, falling back to its cookie only when no Session header is supplied.

## Configuration and verification

Cloud Run can now explicitly select `FIREBASE_AUTH_CREDENTIAL_MODE=adc` and
`FIREBASE_PROJECT_ID=wibezhackathon`, using its attached service identity
without a private key. Leave `FIREBASE_CLIENT_EMAIL`/`FIREBASE_PRIVATE_KEY`
unset; mixed certificate/ADC config fails closed. The default remains
`certificate` for existing setups. See [keyless preparation](CLOUD-RUN-IDENTITY-PREPARATION.md)
for the non-secret template, owner IAM steps, deferred values and verification limits.

The agreed project is `wibezhackathon`. Configure backend `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` from that project's authorised service account using Secret Manager in deployment. Do not merely change the project id on credentials from another project. Align the client's Firebase Auth configuration with the same project. AI/App Check configuration is a separate integration concern; registering a debug token does not complete Auth setup.

The current verifier creates a named Admin app using `cert(...)` with those
three variables. It does not select Application Default Credentials from a
Cloud Run service identity or `GOOGLE_APPLICATION_CREDENTIALS`. That variable
may configure a different integration such as Document AI; it is not an override
for this verifier. Check the implementation before changing credential strategy.

Default client/email-link configuration is shared source in
`packages/core/src/firebase-config.ts`. Optional `EXPO_PUBLIC_AI_FIREBASE_*`
variables configure only the AI app; generic client Firebase environment
placeholders do not override the shared Auth config. See
[Firebase setup](FIREBASE-SETUP.md) for the complete identity map.

No remote Firebase settings or local credentials are modified by this change. Tests mock the Admin SDK boundary and use the separate test database. Live token validation and first-sign-in remain to be checked after project access and client integration are ready.

References: [verify ID tokens](https://firebase.google.com/docs/auth/admin/verify-id-tokens)
and [manage sessions](https://firebase.google.com/docs/auth/admin/manage-sessions).
