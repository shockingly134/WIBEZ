# Beta authentication

The beta uses email and password for existing accounts. Registration requires email OTP verification before the user supplies their name and password. Password recovery also requires email OTP verification. Date of birth is no longer collected or enforced; historical values remain nullable and private.

## Client journeys

- **Sign in:** email and password. Incorrect credentials and unknown addresses have the same error.
- **Create account:** email, registration OTP, name, password and confirmation. Verification alone creates neither an account nor a session.
- **Forgot password:** email, recovery OTP, new password and confirmation. This also lets existing OTP-only accounts set their first password. A successful reset revokes every existing database session and returns to sign-in.
- **Invites:** clients preserve a validated `/join/[token]` destination through sign-in and registration.

Mobile and web forms retain visible labels, password manager support, paste, email/code autofill, a password visibility control, loading feedback and recovery/back actions. The server owns validation and authorization.

## Security and concurrency

Passwords are salted with 16 random bytes and hashed using asynchronous Node scrypt with N=131072, r=8 and p=1. Each derivation uses approximately 128 MiB and the process admits at most four simultaneous derivations. Passwords contain 12–128 characters and are never trimmed.

Codes expire after ten minutes and reject after five wrong guesses. PostgreSQL advisory locks serialize request admission, invalidation and verification across API workers. Limits are three requests per address per fifteen minutes and ten per IP per hour, shared across registration and recovery. Password login attempts are limited to twelve per address and sixty per IP per fifteen minutes before hashing.

Registration and recovery codes and tickets have separate purposes. Tickets are signed, expire after twenty minutes and are consumed once in the same transaction as the account change. Password reset invalidates outstanding recovery codes and older recovery tickets. Tickets retain the original code issuance time, so delayed verification cannot revive proof issued before a reset. Login session creation locks the user record to prevent a concurrent reset leaving a newly issued stale-password session alive.

## Deployment and migration

Apply `0013_password_auth.sql` through the migration runner before starting the new API. It adds password hashes, purpose tags, a consumed-ticket ledger and login attempt records; it preserves historical users and retires previously live OTP sign-in codes. Users with no password should choose **Forgot password**.

Set a strong `AUTH_SECRET`, `RESEND_API_KEY` and verified `MAIL_FROM` for real email. The console mailer and development account switcher are forbidden in production. Tests mock mail delivery and run on disposable databases. No live provider credentials are needed for tests.

`TRUST_PROXY=false` is the default. Enable it only if the trusted reverse proxy overwrites `X-Forwarded-For` and direct access to the API is blocked. Otherwise request limits use the connected socket address. A proxy deployment that leaves it disabled safely shares its IP allowance among clients, which can cause legitimate rate limits.

Retain auth request/attempt rows long enough for their rate-limit windows. Retain consumed ticket rows at least twenty minutes before scheduled cleanup. No cleanup job is included in this change.

Matchmaking remains disabled by default. Its phone verification, report and minimum group size checks remain; it no longer depends on date of birth.
