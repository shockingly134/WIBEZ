# Authentication and privacy audit — 27 November 2026

Scope: current `main` at `454c825`; relevant PR #22 device-only routing/fit-check/ledger changes reviewed separately. All evidence here is source inspection and mocked/local tests, not live Firebase verification.

## Prioritised confirmed findings (recorded before implementation)

| ID | Severity | Source at audit baseline | Concrete failure and evidence | Proposed fix / status |
| --- | --- | --- | --- | --- |
| AUTH-1 | High for Firebase account-recovery claims | `apps/api/src/routes/auth.ts:105`, `:164`; `apps/api/src/services/auth-session.ts:261`; `apps/api/src/services/firebase-identity.ts:16` | A linked Firebase identity can call logout-everywhere or reset its WIBEZ password, then reuse an existing Firebase ID token. Both routes revoke only rows in `sessions`; the Bearer verifier checks Firebase revocation, which those routes never update. Refreshing the old Firebase session can keep working too. | Before claiming unified account recovery, persist a per-user Firebase authentication cutoff and compare token `auth_time` on every Bearer request, atomically advancing it on reset/logout-everywhere; alternatively integrate Firebase refresh-token revocation with explicit retry/failure handling. Deferred because the cutoff needs a carefully reviewed migration and cross-provider reauthentication UX. Current docs must state database-session scope. |
| AUTH-2 | Medium | `apps/api/src/routes/auth.ts:96–99`; `apps/api/src/middleware/auth.ts:22–26` | With Session A in the Authorization header and Session B in a cookie, authenticated requests use A, but logout revokes B and reports success while A remains valid. | Share the middleware's credential selection with logout and prove the header session fails afterward while the unrelated cookie session remains valid. |
| PRIV-1 | High for private-group invitation confidentiality | `apps/api/src/app.ts:39`, `:127`; `apps/api/src/routes/invites.ts:49`, `:66` | Both request/error logs use the literal URL path. A request to `/invites/<token>` or its accept endpoint writes the invitation capability to logs; a log reader can reuse a still-valid invite. Omitting query strings does not protect path tokens. | Log registered route templates instead of request paths, including unhandled errors and unmatched paths; regression tests use only synthetic tokens. |
| PRIV-2 | Medium | `apps/api/src/services/mailer.ts:61–62` | Resend error responses are logged verbatim; this branch explicitly acknowledges that the body can echo the recipient. Provider error text can place recipient/content data in central logs. | Log HTTP status only and verify a mocked provider body containing synthetic recipient/code text never reaches logs or the caller. |

## Verified implementation boundaries

- Firebase Bearer auth invokes Admin SDK `verifyIdToken(token, true)`, requires a verified well-formed email, rejects SDK expiry/revocation/disabled-user failures, and uses Postgres roles rather than token admin claims. Mocked SDK integration coverage exists in `apps/api/src/__tests__/firebase-api-auth.test.ts`; real project credentials/issuer/revocation have not been exercised here.
- Firebase linking locks uid/email and never replaces a non-null uid. Unique constraints handle legacy registration races. Deleted linked accounts remain unavailable. Linking a verified email to an unlinked administrator preserves its role by current explicit policy; this is a product decision, not a newly inferred defect.
- Legacy registration requires a one-use mailbox-verification ticket. Password attempts and OTP issuance are serialized; password reset and login lock the user row. Existing password accounts are not newly required to have `email_verified_at` on every session request. The verified-email rule applies to new registration and Bearer sign-in; grandfathering is a migration policy to confirm before changing old accounts.
- Group access uses active membership; a platform administrator is not automatically a group member. Private planning-profile/constraint routes derive identity from the actor, and membership constraints are enforced again in Postgres. Existing tests cover these isolation boundaries; this is not proof that every endpoint is correct.
- Hybrid `draft_from_chat`/`fit_check` tasks route and guard calls as device-only; cloud fallback is disallowed. PR #22 adds the actual draft/fit UI and evidence-checked pure functions. The main branch's server W assistant is a separate Nebius feature that explicitly sends selected group context after notices, plus the caller's plan/balance/memory overview. Do not describe every W feature as device-only or Firebase-powered.
- General API errors omit request bodies and exception messages. Worker errors are usually redacted. The release branch also removes raw exception logging from `startCron`; the scheduled HTTP path now awaits the same cron with generic failure handling. This is not a claim that every logging path has been exhaustively checked.

## Remaining validation and decisions

- Firebase Auth setup/client token refresh, same-project credentials, real verified-email sign-in, disabled-user/revoked-token rejection and linked-user first sign-in need a separately authorized live acceptance check. The 26 November App Check cloud-Gemini success does not validate these paths.
- Confirm unified logout/recovery semantics before migrating clients to Bearer auth; the visible session inventory currently lists only Postgres sessions.
- Browser/device privacy behavior is supported by mocked routing tests, not observation of a live on-device model or network trace.

## Fix verification

AUTH-2, PRIV-1 and PRIV-2 are fixed on the audit branch. AUTH-1 remains the documented migration limitation above.

- Eight targeted API test files passed (111 tests): auth OTP/password/session flow, Firebase API auth, auth-once-per-request, development-auth gating, planning profiles, planning constraints, mailer and request logging.
- Tests used isolated local Postgres with an audit wrapper clearing local provider credentials. Admin SDK verification and mail delivery were mocked. Request-log tests exercise the real invite route/app error pipeline with a mocked database; they check successful and failing invitations plus unmatched caller-controlled paths.
- New regressions verify the explicit Session header is actually revoked despite another cookie, cookie-only logout still revokes, and provider recipient/body text and invite capabilities do not enter logs. No live Firebase, Tavily, Gemini, Nebius or mail calls were made.
- The initial mailer test used a matcher unavailable in installed Vitest 2; replaced it with the equivalent call-count and argument checks, then reran successfully. No assertion was relaxed.
