# Reproducing the main-app audit

These scripts create synthetic users and records, deliberately exercise broken behaviour, and in fault-probes.ts temporarily install a failing trigger. Run only against a new disposable local database. Do not run against the project's normal DATABASE_URL.

## Isolation

1. Create a fresh temporary PostgreSQL cluster with initdb (UTF8), listen only on 127.0.0.1 port 55432, and create database wibez_audit.
2. In every test process explicitly set DATABASE_URL=postgresql://127.0.0.1:55432/wibez_audit and NODE_ENV=development. Set ALLOW_DEV_AUTH=true and AUTH_SECRET to an audit-only value. Set MAIL_PROVIDER, SMTP_USER, SMTP_PASS, RESEND_API_KEY, MAIL_FROM, FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, ANTHROPIC_API_KEY and STRIPE_SECRET_KEY to empty strings. Explicit empty values prevent repo .env fallback.
3. In packages/db run `node node_modules/drizzle-kit/bin.cjs migrate`.
4. Run each existing workspace test suite with `node node_modules/vitest/vitest.mjs run`. AI currently has no tests; its package command allows that. Keep Vitest file isolation enabled because several files close their SQL pool.
5. From apps/api run `node --import tsx ../../docs/audit-main-app/stress-probes.ts`, then extra-probes.ts, fault-probes.ts and contract-probes.ts with the same prefix. Main probes save synthetic fixtures under /private/tmp; the others consume those fixtures.

The harness prints JSON outcomes and writes /private/tmp/wibez-main-*-results.json. Process exit zero means the harness completed, not that all expectations passed: inspect each verdict. The database guard refuses other connection strings. Results include old-policy changes and pending policies; do not turn those into regression requirements without checking the confirmed design.

## Actual commands and evidence

- Fresh migration succeeded using Drizzle's existing migration journal.
- Existing tests: core209, database54, API463, mobile animation43, total769 passed. AI has no tests.
- TypeScript: seven packages checked with root TypeScript compiler, all passed.
- Expo: `CI=1 EXPO_OFFLINE=1 node node_modules/expo/bin/cli export --platform all --output-dir .expo/audit-export --max-workers 2` succeeded for Android/iOS/web. Output is ignored build data, not release binaries or device evidence.
- Additional probes: 31 cases. See stress-results.json for actual results.
- Browser: isolated API port3002 and Expo port8082 used synthetic owner/member accounts. API patch changed a message from `Live polling audit original` to `Live polling audit UPDATED`; owner browser still showed original1/updated0 after polling. Expense composer input `-10` rendered positive S$10.00 allocated.

Native devices, bank reconciliation, configured Firebase/FCM, real mail deliverability, real AI, production public-feed access, and sustained deployment load were not verified. xcrun simctl is unavailable on this host. Provider tests need their implementation/account access; missing code is recorded rather than called a passing test.

Stop disposable API/Expo and PostgreSQL after the audit. Leave normal app servers on3000/3001/8081 untouched. Recreated fixtures can differ in IDs/timestamps, but assertions are based on behaviour rather than exact IDs.
