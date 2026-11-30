# Beta authentication

The beta uses email and password for existing accounts. Registration and password recovery verify email through Firebase email links before the user chooses a WIBEZ password. Date of birth is no longer collected or enforced; historical values remain nullable and private.

This is the current client journey. The API also accepts verified Firebase ID
tokens as an additive migration path, but the clients do not yet wire Firebase
login, token refresh and sign-out into their application session lifecycle.
See [Firebase API auth](FIREBASE-API-AUTH.md) for linking and revocation limits,
and [Firebase setup](FIREBASE-SETUP.md) for project/App Check/AI configuration.
Firebase AI Logic and App Check do not authenticate WIBEZ API requests.

## Client journeys

- **Sign in:** email and password. Incorrect credentials and unknown addresses have the same error.
- **Create account:** email, Firebase link, name, password and confirmation. Verification alone creates neither a WIBEZ account nor a WIBEZ session.
- **Forgot password:** email, Firebase link, new password and confirmation. This also lets existing code-only accounts set their first password. A successful reset revokes every existing database session and returns to sign-in.
- **Invites:** clients preserve a validated `/join/[token]` destination through sign-in and registration.

Web forms retain visible labels, password manager support, paste, a password visibility control, loading feedback and recovery/back actions. Native registration and recovery finish in the web app; native sign-in stays in the app. The server owns validation and authorization.

## Security and concurrency

Passwords are salted with 16 random bytes and hashed using asynchronous Node scrypt with N=131072, r=8 and p=1. Each derivation uses approximately 128 MiB and the process admits at most four simultaneous derivations. Passwords contain 12–128 characters and are never trimmed.

The legacy code endpoint remains available during transition: codes expire after ten minutes and reject after five wrong guesses. PostgreSQL advisory locks serialize its request admission, invalidation and verification. Limits are three requests per address per fifteen minutes and ten per IP per hour. Password login attempts are limited to twelve per address and sixty per IP per fifteen minutes before hashing.

Registration and recovery tickets have separate purposes. Tickets are signed, expire after twenty minutes and are consumed once in the same transaction as the account change. Firebase proof requires a verified mailbox and authentication in the last ten minutes. Password reset invalidates older recovery tickets. Login session creation locks the user record to prevent a concurrent reset leaving a newly issued stale-password session alive.

## Deployment and migration

Apply the registered migrations through `pnpm db:migrate` before starting the
API; do not apply individual historical SQL files manually. The password-auth
foundation, `0013_password_auth.sql`, added password hashes, purpose tags, a
consumed-ticket ledger and login attempt records while preserving users and
retiring then-live OTP sign-in codes. Users with no password should choose
**Forgot password**.

Set a strong `AUTH_SECRET`. The current Firebase link flow sends through Firebase; the mail transports below are only needed for clients still using the legacy `/auth/otp/*` endpoints:

- Resend: `MAIL_PROVIDER=resend`, `RESEND_API_KEY` and a verified `MAIL_FROM` domain.
- Gmail SMTP: `MAIL_PROVIDER=gmail`, `SMTP_USER` (the sender Gmail address) and `SMTP_PASS` (a Google App Password). Turn on Google 2-Step Verification before creating the App Password. WIBEZ connects to `smtp.gmail.com` on TLS port 465 and sends as `SMTP_USER`; `MAIL_FROM` is ignored for Gmail. Keep both credentials server-side only.

Set `MAIL_PROVIDER` explicitly when both provider credentials remain in `.env`. Changes to `.env` require an API restart. Gmail is useful for small tests; use a transactional mail provider for production delivery and monitoring. The console mailer and development account switcher are forbidden in production. Tests mock mail delivery and run on disposable databases. No live provider credentials are needed for tests.

## Firebase email links

The current registration and password recovery screens send Firebase email sign-in links. The Firebase web configuration is public and stored in `packages/core/src/firebase-config.ts`; do not put a service-account private key there. Existing users still sign in through WIBEZ with email and password. After a link is opened, Firebase signs in the mailbox owner, the API checks the Firebase ID token and verified email against this project's Identity Toolkit account lookup, and WIBEZ issues a short-lived one-use registration or recovery ticket. The user then chooses a WIBEZ password. Historical `/auth/otp/*` endpoints remain for compatibility but are not used by the registration and recovery screens. The empty `NEXT_PUBLIC_FIREBASE_*` and `EXPO_PUBLIC_FIREBASE_*` placeholders in `.env.example` do not configure this link flow.

In Firebase Console, enable **Authentication → Sign-in method → Email/Password** and **Email link**. Add `localhost` to **Authentication → Settings → Authorized domains** for local web testing. The main Expo app handles signup, verification, account creation, and password recovery at `/auth/complete` on its current browser origin (`http://localhost:8081` locally). New links do not switch to the Next.js website. Native builds need `EXPO_PUBLIC_AUTH_WEB_URL` set to the deployed HTTPS Expo web app; verification and password setup finish there, after which the user signs in on the device. Registration in the browser saves the new WIBEZ session and opens the main app automatically. Invite destinations are preserved. Links sent before this change still use their original callback; request a fresh email to use the new flow. Set up and test the deployed callback URL before inviting native users. Firebase's default email sender has quota limits; check current limits in Firebase Console.

Email-link proof is checked using Identity Toolkit with the shared public
project configuration. It is a different code path from the Admin SDK's
Bearer-token middleware, which requires the server certificate variables.
Configuring one path does not establish that the other works. Provider/domain
instructions follow [Firebase's email-link guide](https://firebase.google.com/docs/auth/web/email-link-auth);
real email delivery, callback handling and device completion need explicit
runtime acceptance.

`TRUST_PROXY=false` is the default. Enable it only if the trusted reverse proxy overwrites `X-Forwarded-For` and direct access to the API is blocked. Otherwise request limits use the connected socket address. A proxy deployment that leaves it disabled safely shares its IP allowance among clients, which can cause legitimate rate limits.

Retain auth request/attempt rows long enough for their rate-limit windows. Retain consumed ticket rows at least twenty minutes before scheduled cleanup. No cleanup job is included in this change.

Matchmaking remains disabled by default. Its phone verification, report and minimum group size checks remain; it no longer depends on date of birth.

## First-run personalization

Successful registration in the main app stores the session, then opens `/onboarding` before Chats. A validated group invite destination is retained until setup is completed or explicitly deferred. The root layout also checks the server profile for returning sessions; a transient lookup failure is retried rather than permanently marking the identity checked. The server's planning-profile availability remains authoritative. Local browser entry points use `EXPO_PUBLIC_PLANNING_LIMITS_ENABLED=true` when personalization is enabled for the service.
