# WIBEZ implemented-feature and bug audit

> Historical scaffold audit, 5 October 2026. Its missing-feature and provider statements describe that revision only. For current Firebase hybrid implementation use the [documentation index](README.md) and [hybrid specification](hackathon/HYBRID-INFERENCE.md).

> **Scope correction:** the user clarified that this checkout is not the main application they want tested. This report is retained as a scaffold audit only. Do not apply its feature-status conclusions to the intended main app. That app's URL/folder remains to be identified.

Audited 5 October 2026 against local scaffold commit `d4cc03f`, with the current documentation changes. No application fixes were applied. Findings concern this local checkout; a different deployed/build version needs its own verification.

## Result

The application currently has route shells, static examples, shared types, a health API, and a manually maintained database migration. The agreed group/invite/chat/AI/plan/vote journey is not implemented. Most nonfunctional controls are unfinished features; there are also reproducible build, migration, and database-policy defects.

Seven workspace typechecks pass. This does not prove feature functionality or native package compatibility. The existing four database tests pass after manually applying the SQL to an isolated disposable database; without configuration they all skip. Additional SQL checks reproduce failures absent from that suite. The AI test command fails because there are no tests.

## What was tested

| Check | Result | Evidence and limits |
|---|---|---|
| Fresh TypeScript checks | Pass | Direct `tsc --noEmit -p` for mobile, web, API, core, DB, AI, UI; no Turbo cache used |
| Web development boot | Pass | Next.js starts; tested landing, feed/detail, invite, admin queue/request |
| API development boot | Pass | Hono starts and `/health` returns 200 with its documented envelope |
| Core API surface | Missing | `/groups`, `/v1/groups`, `/v1/me`, and a proposed host-run path return 404; source registers health only. Proposed `/v1` paths are planning contracts, not existing endpoints |
| Landing/feed navigation | Partial | Landing opens feed; sample post opens a detail placeholder; content is hardcoded |
| Invalid invite and acceptance | Fail | Arbitrary token renders invited state; Accept changes URL fragment only; no validation, membership, or authentication |
| Admin access/actions | Fail/unfinished | Queue and request visible without sign-in; Decline, Ask for info, and Hold do not change app state. Displayed records are fictional fixtures, not exposed production data |
| Android JavaScript export | Fail | `Cannot find module 'babel-preset-expo'`; no native interaction could be verified |
| Expo config read | Pass with defects | Config parses, but three referenced asset files are absent and installed versions mismatch Expo's bundled requirements |
| Default DB test run | No executed tests | Four cases skip when `DATABASE_URL` is absent |
| Manually applied SQL migration | Pass | Installed only into a temporary local PostgreSQL instance with fictional records, not the user's existing database |
| Existing DB tests with isolated DB | Pass | Four tests pass; connection uses owner role, so this is not a least-privilege security proof |
| Configured Drizzle migration command | Fail | `Can't find meta/_journal.json file`; configured output differs from checked-in SQL location |
| Least-privilege membership SELECT | Fail | `infinite recursion detected in policy for relation "group_members"` |
| Caller-supplied actor in transition | Fail | A role representing a member can submit and then quote using a different admin actor ID via the default executable SECURITY DEFINER function |
| Direct status guard | Partial | Direct owner update is blocked normally; setting the caller-controlled flag permits direct draft-to-confirmed update |
| Seed | Unimplemented | Prints `Seed: not yet implemented` |
| AI test command | Fail | `No test files found, exiting with code 1` |

Local listener/shared-memory restrictions required approved server/test execution outside the sandbox. Those sandbox restrictions are not classified as application defects. The initial Expo export destination outside the project was unsupported; the actual Android failure above was reproduced with a valid in-project ignored output directory.

## Feature status and required updates

| Feature | Implemented now | Missing/update needed | Main owners |
|---|---|---|---|
| Signup/session | No | Firebase email/password, verification/reset, trusted API identity, profile, server age eligibility, guards | Naresh; Shan UI; Goks data |
| Groups | Mobile headings, DB declarations | Real create/list/detail/settings, owner membership transaction, authorization, loading/error states | Naresh; Goks; Shan |
| Invites | Static web route | Random token/digest, expiry/capacity/revoke, safe preview, atomic acceptance, retained token through auth, native links | Goks and Naresh; Shan UI; Satwik deployment |
| Membership | SQL declarations | Canonical users, active role checks, owner safeguards, revocation, Firestore mirror/outbox | Goks and Naresh |
| Chat | Placeholder routes and message anchor | Native Firestore, rules, listeners, composer, history, stable IDs, pending/offline/error recovery | Naresh; Goks rules; Shan UI |
| AI host | `HOST_VERSION` constant | Server-side Nemotron adapter, explicit trigger, job/audit/idempotency, context authorization, flags/limits | Satwik and Naresh; Goks storage; Shan UX |
| Venue evidence | No | Tavily, public queries, supporting evidence, timestamps, unknown availability, injection controls | Satwik; Shan presentation |
| Plans | Placeholder plan route | Validated persisted options/constraints, immutable revisions, expected-version handling | Goks and Naresh; Satwik generation; Shan UI |
| Votes/selection | No | Eligible-voter policy, vote uniqueness, shared tally, selection transaction, truthful agreement labels | Goks and Naresh; Shan UI |
| Landing/feed | Static copy/examples; navigation works | Align landing with actual planning scope; hide or label sample/deferred feed rather than presenting real events | Shan |
| Admin bookings | Sample queue and route links | Authentication/role guard and real services if later implemented; currently outside core hackathon scope | Naresh; Goks; Shan |
| Data setup | Manual SQL | Single consistent migration pipeline, actual seeds, least-privilege roles and security regression tests | Goks; Satwik CI |
| Test/release | Some scripts and one DB suite | Required test prerequisites, AI tests, CI, native builds, access checks, observable real integrations | Satwik; each feature owner |

The broader concierge/payment/feed/matchmaking requirements in historical documents are not evidence of implemented features. The [current team plan](TEAM-HACKATHON-PLAN.md) remains the approved group-first scope.

## Reproducible findings and priorities

### B01 — mobile export cannot bundle

**Priority:** P0 build blocker. **Owner:** Satwik, reviewed by Naresh.

Command from `apps/mobile`:

```bash
CI=1 EXPO_OFFLINE=1 node node_modules/expo/bin/cli export \
  --platform android --output-dir .expo/audit-android --max-workers 2
```

Observed: `Cannot find module 'babel-preset-expo'`. [Babel configuration](../apps/mobile/babel.config.js) references the missing preset. Installed Expo 53.0.27 has React 18.3.1, React Native 0.76.5, and Router 4.0.22; its local `bundledNativeModules.json` specifies React 19.0.0, React Native 0.79.6, and Router ~5.1.11.

**Update:** establish one Expo-compatible dependency set and explicitly resolvable Babel preset, then run export and native build checks. Do not fix only the preset and claim the version mismatch is resolved.

### B02 — mobile config references absent assets

**Priority:** P1 native asset/config blocker after B01. **Owner:** Shan supplies assets; Satwik wires configuration.

`apps/mobile/app.json` references `assets/icon.png`, `assets/splash-icon.png`, and `assets/adaptive-icon.png`; none exists. This is a confirmed file/config defect, not the first error from the export attempt.

**Update:** supply appropriate assets and validate actual native builds. JSON config parsing alone is insufficient.

### B03 — configured migration cannot install the database

**Priority:** P0 data setup blocker. **Owner:** Goks; Satwik CI reviewer.

From `packages/db`, `node node_modules/drizzle-kit/bin.cjs migrate` fails without a URL. With the disposable database configured, it fails with `Can't find meta/_journal.json file`. [Configuration](../packages/db/drizzle.config.ts) uses `./drizzle`; checked-in SQL is under `migrations/` without that generated journal.

**Update:** choose one supported migration pipeline, align source/output/journal/scripts, and prove an empty database installs through the actual team command. Preserve any deployed history; do not blindly replace migrations.

### B04 — membership RLS recurses

**Priority:** P0 before relying on database membership policies. **Owner:** Goks; Naresh reviewer.

After applying the checked-in migration to the disposable DB, a non-owner role with SELECT permission, current member ID set, and a normal `SELECT count(*) FROM group_members` fails with `infinite recursion detected in policy for relation "group_members"`.

[The policy](../packages/db/migrations/0000_initial.sql) queries `group_members` from that table's own SELECT policy. Existing tests run as the owner and miss this condition.

**Update:** redesign the policy/helper and grants against the actual intended application role. Prove legitimate member reads and forbidden reads. Owner-level success is not a security gate.

### B05 — transition trusts impersonated actor identity

**Priority:** P0 before exposing the function to an application DB role. **Owner:** Goks and Naresh.

The isolated `audit_member` role has current user set to the fictional member. It calls `transition_request` with the member ID to submit, then supplies a different fictional admin ID to quote. Both calls succeed; status becomes `quoted`. The function is SECURITY DEFINER and default execution access is sufficient for the probe.

**Update:** bind actor identity to a trusted application/session identity, restrict execution grants, and test impersonation under non-owner roles. This proves a database function flaw; the current health-only API does not expose a live booking endpoint.

### B06 — caller-controlled flag bypasses status guard

**Priority:** P1 guard-design defect; production severity depends on granted DB access. **Owner:** Goks.

Direct owner update from draft to confirmed fails normally. The same role calls `set_config('wibez.transition_in_progress', 'true', false)` and repeats the update; it succeeds. A caller-controlled setting cannot independently prove execution went through the transition function.

**Update:** use privileges plus controlled state-transition functions/invariants instead of trusting a writable flag. Add a regression case for the intended write-capable application role. The probe used the isolated owner role; it does not establish the unconfigured production role's permissions.

### B07 — invite preview accepts arbitrary tokens; acceptance is inert

**Priority:** P0 core journey missing. **Owners:** Goks/Naresh backend; Shan UI.

Open `/join/audit-invalid-token`. It says "You're invited" and shows an Accept invite link. Clicking changes the URL to the same route plus `#` and does not authenticate, validate, or create membership. [Source](../apps/web/src/app/join/[token]/page.tsx) contains `href="#"` and stale verified-phone copy.

**Update:** validated safe preview, explicit invalid/expired/revoked/full states, email/password handoff, and atomic authenticated acceptance. Source/photo proof: [invite screenshot](audit/invite-accept.png).

### B08 — admin controls are visible but inactive

**Priority:** P1 current scaffold UX; authorization is a P0 gate before real admin data/services. **Owners:** Naresh and Shan.

Open `/admin` without signing in, follow Review, click Decline/Ask for info/Hold. Request content and URL remain unchanged. [Buttons](../apps/web/src/app/admin/requests/[id]/page.tsx) have no handlers and [layout](../apps/web/src/app/admin/layout.tsx) has no identity/role check.

**Update:** hide/defer these surfaces for the planning-only demo. If implementing the later booking queue, build server-side admin authorization and guarded services before wiring real records. Current sample records are not a private-data leak.

### B09 — presentation promises functionality that does not exist

**Priority:** P1 product clarity. **Owner:** Shan.

Landing promises bookings and a human admin; CTA opens hardcoded feed. Feed detail shows "Full post content will appear here." Mobile core screens show headings/IDs, not usable feature controls.

**Update:** align copy with sourced group planning, focus navigation on the working core slice, and avoid presenting sample events/admin data as live functionality.

### B10 — test commands give incomplete assurance

**Priority:** P0 verification infrastructure. **Owners:** Satwik; Goks/Naresh feature tests.

DB suite skips all four cases without configuration. With owner configuration it passes but misses B04–B06. AI suite has no test files and exits 1. API lint is an echo placeholder; CI is absent. Database tests share mutable fixture state despite a transactional-isolation comment.

**Update:** fail required suites on missing prerequisites; use isolated fixtures and intended roles; add meaningful access/concurrency/host tests. Keep future regression tests at seams that exercise real failure conditions.

### B11 — declared and generated schemas diverge

**Priority:** P0 alongside migration design. **Owner:** Goks.

The Drizzle `groupMembers` declaration lacks the SQL composite primary key and role check; group-kind checks also differ. A generated database would not reproduce the handwritten guarantees.

**Update:** unify schema/constraints with migration source and test actual installed constraints, not only TypeScript shapes.

### Unverified candidates

- Root mobile Tabs and absent nested layout may produce unintended navigation. No mobile runtime was available after the export failure; do not label this reproduced.
- Physical iOS/Android behaviour, app links, production build/distribution, and accessibility are not verified.
- No live Firebase/Nebius/Tavily integration exists to test. Absence is a feature gap, not a provider failure.

## Recommended update sequence

1. **Satwik / Naresh:** restore compatible mobile build/runtime; **Shan:** provide assets.
2. **Goks / Naresh:** repair migration/schema consistency and identity/access policy defects before wiring real services.
3. **Naresh / Shan / Goks:** deliver a real identity/group/invite vertical slice, with negative access and capacity tests.
4. Add secure two-device chat, then explicit host jobs and sourced plans, then versioned votes/selection.
5. **Shan:** align product copy and navigation with actual completed functionality.
6. **Satwik:** enforce fresh meaningful tests and CI; each feature owner supplies its regression cases.

This is a recommendation for this scaffold, not a started implementation. Existing confirmed team roles and product choices remain intact. The user has clarified that the intended main application is elsewhere. Identify that application's URL/folder before testing or recommending changes to its behaviour.

## Test safety and cleanup

SQL was applied only to a newly initialized disposable PostgreSQL instance, with Unix-socket access and no TCP listener. It used fictional UUIDs and records. The user's existing PostgreSQL database was not read or changed. Temporary servers are stopped after audit; ignored `.expo`/`.next`/TypeScript cache files can be regenerated. Audit report and screenshot are the deliberate deliverables.
