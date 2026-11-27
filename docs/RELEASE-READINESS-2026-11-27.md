# WIBEZ release-readiness audit — 27 November 2026

Submission target: 28 November, Firebase hybrid AI. Chetan owns API/backend,
Tavily retrieval/costs, Firebase API authentication, private clashes and deployment;
Shan owns hybrid/frontend integration. Older October/Nebius/four-person plans
are historical, including the misleadingly named TEAM-HACKATHON-PLAN-CURRENT.md.

## Starting evidence

- Working tree was clean on `codex/private-plan-clashes` (`4684db1`). Preserved.
- GitHub main verified through authenticated read-only CLI: `454c8254e30a7ebd4b77e92a7298dee1372e42f4`.
- Main [CI run](https://github.com/shockingly134/WIBEZ/actions/runs/45612357973) passed.
- [PR #22](https://github.com/shockingly134/WIBEZ/pull/22), `af50a69`: hybrid frontend,
  private fit/drafting/share/ledger, attribution ranking and judge docs. CI passed;
  not merged. Review its deltas before integrating this branch.
- [PR #25](https://github.com/shockingly134/WIBEZ/pull/25), `4684db1`: private plan
  clash endpoint/contracts/tests. CI passed; no frontend integration; not merged.
- Implementation branch: `codex/release-readiness-nov28`, directly from main.
  Neither PR was merged or cherry-picked. No remote settings changed, no push or
  deployment, and no live Tavily/Gemini calls.
- A local configuration check emitted only equality/presence results: the
  AI-only project matches `wibezhackathon`; the Admin project does not; Admin
  credentials and the complete AI-only tuple are present. Their values were
  neither displayed nor copied. Presence does not establish credential validity.
  Local configuration remains unchanged; do not relabel its Admin credentials.

## Prioritised operations findings recorded before fixes

Line references in this section refer to baseline `454c825` unless marked final.
Severity: P1 blocks the affected release path; P2 is a meaningful correctness or
operational defect; P3 is lower priority. These are confirmed source-level
defects/gaps, not evidence of a production incident.

| ID | Severity / evidence | Concrete failure and proposed fix |
| --- | --- | --- |
| OPS-1 | P1 `.firebaserc:3`; `packages/core/src/firebase-config.ts:9` | CLI defaults to `wibez-515310`, while agreed target is `wibezhackathon`. A plain deploy targets the wrong project. Correct only the local alias, require explicit project in release commands, and keep existing credentials intact pending project verification. Auth/AI config alignment is a separate blocker. |
| OPS-2 | P1 `.dockerignore:8-15`; `Dockerfile:13`, `deploy/api.Dockerfile:13`, `deploy/mobile.Dockerfile:13`, `deploy/web.Dockerfile:13`, `deploy/worker.Dockerfile:13` | Every image copies the build context. Root env exclusions do not exclude nested app env files; IntelliJ files are not excluded at all. Local env/IDE data can enter image layers. Exclude env files and IDE directories at every depth before an image build/upload. |
| OPS-3 | P1 `apps/api/src/services/scheduled-worker.ts:9-16`; `apps/api/src/index.ts:12` | Scheduler drains queue jobs but does not call `cronTick`; quote/window expiry and queue rescoring depend on an in-process interval. A request-billed Cloud Run instance can be throttled between requests or scale to zero, leaving old quotes/windows active. Await the existing advisory-locked cron inside the protected scheduled request, and test completion/failure propagation. |
| OPS-4 | P2 `apps/api/src/app.ts:67-68` | `/health` always returns 200 without DB access. A misconfigured/unavailable database can pass the only documented API health check. Preserve cheap liveness and add bounded, generic DB readiness; document that readiness is not migration or provider acceptance. |
| OPS-5 | P1 `Dockerfile:42-47`; `deploy/mobile.Dockerfile:17-22`; `apps/mobile/src/ai/firebase-ai.web.ts:43,65-68` | Mobile image accepts generic Firebase args which the shared auth config ignores, but omits AI-project and reCAPTCHA args consumed by the browser. A production container build cannot configure App Check/AI through documented build args. Pass only the public consumed variables, force debug off, and document real project config as prerequisite. |
| OPS-6 | P2 `apps/api/src/services/cron.ts:124-128` | A failed DB operation logs its raw exception. Driver errors can contain SQL/details or configuration. Emit a bounded failure class/message without the raw exception. |
| OPS-7 | P2 `package.json:16-21` | Root database scripts delegate to Turbo, which invokes the host `pnpm` executable. In this audit that resolved pnpm 11 despite the repo's 9.14.4 pin, ignored `pnpm.overrides` and began rewriting dependency links before the seed ran. Stop the mismatched process, restore pinned dependencies, and use the same explicit Corepack/pnpm pin already used by build/test scripts for all database commands. Verify by running the root seed/verify commands on the isolated cluster. |

Cloud Run CPU behavior was checked against the [runtime contract](https://docs.cloud.google.com/run/docs/container-contract)
and [billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings).
The proposed scheduler fix avoids depending on between-request CPU allocation.

## Critical journey and architecture

The immediate judge journey is verified email registration/sign-in → create or
join a private group → chat/compose → request options → server retrieval →
browser model handoff → review/share → another member reacts → refine/choose
→ an explicit plan and vote. Own-member clash warnings and the new hybrid
features are integration dependencies, not present end to end on main.

```mermaid
flowchart LR
  UI[Expo web / Chrome] -->|WIBEZ session today| API[Hono API]
  WEB[Next landing / admin] --> API
  API --> DB[(Postgres + Drizzle + SQL guards)]
  API -->|queued search, reserve before call| TV[Tavily]
  API -->|creator/version/claim + public evidence| UI
  UI -->|App Check + Firebase AI Logic| GM[Cloud Gemini]
  UI -->|PR22 private tasks, device only| NN[Gemini Nano]
  UI -->|raw model answer| GATE[API evidence gate]
  GATE --> DB
  SCHED[Protected scheduled POST] -->|await cron and queue work| API
```

Only the API accesses application Postgres. SQL triggers protect queue
transitions, plan versions, membership-dependent rows and money invariants.
RLS policies exist but the normal owner connection bypasses them; authorization
currently relies on route/service checks plus DB invariants (`apps/api/src/db.ts:18`).
Do not claim deployed RLS defense in depth. A separate Nebius-backed private W
assistant, calendar sync, wallet/OCR, payments and push are broader product
surfaces with their own configuration; they are not the Firebase suggestion
model path. The durable queue uses leases/heartbeats, retry delays and dead
letters; external handlers still need idempotency and live acceptance.

| Area | Implemented and tested locally | Implemented but unverified live / missing / blocked |
| --- | --- | --- |
| Auth / identity / roles | Legacy sessions, mailbox-ticket checks, SDK Bearer verification with revocation flag, verified email, safe uid linking, Postgres roles, dev-auth denial and access isolation have regression coverage. | Firebase SDK mocked. Target Auth web config remains old; frontend Bearer login/refresh/sign-out is missing. Unified Firebase recovery/revocation semantics remain a migration gap. |
| Group / private data | Membership checks, private constraints/profiles, account privacy, invite access, notices before assistant group-context export, and redacted logs tested. | Live network/privacy inspection not done. User-entered public planning descriptions can contain private text; disclosures matter. All W features are not device-only. |
| Suggestions | Search jobs, evidence gate, claimed browser handoff, stale versions, retries, creator access, share/refine/reactions, atomic choose and protected removal tested. | Browser Firebase/real provider path not run. PR22 adds hybrid UI/ranking and has outstanding fit/ledger fixes. |
| Cost / fixtures | Atomic concurrent Tavily reservations; failed-call accounting; explicit dev-only search/extract fixtures tested. | Scope is one key/database, not all provider spend. No global Gemini cap in API. Real provider billing/model availability not checked. |
| Private clashes | PR25 reviewed: own current yes-votes, membership, selected/pending windows, half-open buffer, unknown/truncation responses and privacy tests; its CI passed. | PR25 is not on this branch/main; frontend integration absent in both main and PR22. This audit did not rerun PR25 tests on a merged candidate. |
| Jobs / execution | Protected Scheduler auth, handler registration, awaited expiry/rescoring, queue leases/retries and generic errors tested. | No Cloud Run/Scheduler live execution. Subsystem failures may return 200 and retry on next tick; processed count is not success. Count-bounded work still needs measured timeout/backlog settings. |
| Deployment / DB | Pinned scripts, source/build configuration, CORS deny-by-default, liveness/readiness, 39 migrations, historical upgrades, repeat/concurrent migration behavior checked. | Docker daemon absent; no image run or hosted API/Postgres. No deployed secret/CORS/domain/rollback verification. |
| Judge UX | Source review found error/retry/stale states, labels/focus/reduced-motion/status support; pure UI/helper tests passed. | No real browser, keyboard, screen-reader or hosted judge walkthrough. PR22 judge URL/account placeholders and several demo claims need correction. |

## Domain findings and disposition

Every finding below has severity, baseline file/line, concrete scenario,
evidence and proposed fix in its linked report. Source observations, mocked
tests, missing implementation and product choices are kept distinct.

| Priority | Confirmed finding | Disposition |
| --- | --- | --- |
| P1 | Wrong deployment project / runtime Auth project split (OPS-1, F1) | Local alias corrected; runtime project verification/migration still blocks the agreed hosted Auth journey. |
| P1 | Env/IDE files could enter image context; browser image omitted consumed AI/App Check inputs (OPS-2, OPS-5) | Exclusions and public build args fixed; Docker image validation unavailable. |
| P1 | Expiry/rescoring omitted from request-billed Scheduler path (OPS-3) | Existing advisory-locked cron now awaited; mocked scheduling tests pass. |
| P1 | Invite capabilities logged in request paths (PRIV-1) | Registered route templates replace literal paths; synthetic success/error/404 regressions pass. |
| P1 | Competing choices could mismatch plan/selection/vote; browser output survived identity changes (S1, S2) | Transaction and session-generation guards fixed; regressions failed before and passed after. |
| P1 for PR22 claims | Fit-check can treat generated halal prose as evidence (F3); clash/Firebase lifecycle UI absent (F5) | Specific handoff to Shan; no duplicate PR implementation. Do not present these as completed. |
| P2 | Chosen option removable (S3); logout header/cookie mismatch (AUTH-2); provider error-body logs (PRIV-2) | Fixed with focused regressions. |
| P2 | Cloud exposure lost on failed model validation/retries (F2) | Per-attempt ledger fixed; PR22 UI still must handle unknown/possibly sent rows. |
| P2 | Unconditional health, raw cron exception, wrong host package manager for DB commands (OPS-4, OPS-6, OPS-7) | Separate bounded readiness, redaction and explicit pinned database runner added. |
| Before Bearer migration | Firebase sessions survive WIBEZ logout-everywhere/reset (AUTH-1) | Documented limitation; current UI uses legacy sessions. Add reviewed cutoff/revocation design before claiming unified recovery. |
| P2 on PR22 | Failed constraints treated as absent (F4); inaccurate judge instructions/placeholders (F6) | Exact fixes and acceptance steps handed off; not evidence legacy sign-in is broken. |

Detailed reports: [auth/privacy](audit-release-auth.md),
[suggestions/costs](audit-release-suggestions.md),
[frontend and open PRs](audit-release-frontend.md).

Suspicions/limits **not promoted to confirmed defects**: no demonstrated
cross-group attack in PR25; large-account query performance is unmeasured;
PR22 cumulative attribution history is not persisted but no concrete inference
attack was demonstrated. Product decisions include grandfathered legacy email
verification, verified-email linking to an existing unlinked admin, whether
failed refinements consume quota, and conservative price-range handling. Keep
these separate from proven failures; avoid a rushed privacy/ranking rewrite.

## Validation and limitations

- Final full suite: **2,042 passing tests** across **133 files** — core 456,
  AI 36, DB 149, mobile 592, API 809. Database tests used real isolated local
  PostgreSQL 16; Firebase Admin/model/mail/retrieval boundaries were mocked.
- All workspace TypeScript checks passed. Lint passed with 25 existing mobile
  warnings; API lint is explicitly unconfigured, so this is not an API lint audit.
- Production Next, Expo (web/iOS/Android export) and API builds passed. Next's
  first sandboxed build failed on Google Fonts DNS; a public-font-access retry
  passed. No AI inference ran during builds.
- Migration runner passed fresh and both historical histories (`e5f4b8e`,
  `44e9c99`), including repeat and concurrent execution: **39 migrations** each.
- Initial sanitized runs exposed blank optional URL/PayNow defaults and one
  unsupported test matcher. Safe explicit defaults and the equivalent supported
  matcher resolved those without weakening assertions. PR22 already owns some
  environment-isolation fixes. Reproduced choice/removal/session/privacy bugs
  were fixed, not skipped.
- A subsequent full run exposed a fixture collision introduced by the new
  concurrency test: it created a same-title plan in the existing shared group.
  The regression now creates its own group; the older exactly-one-plan
  idempotency assertion is unchanged.
- Readiness review caught a postgres-js cancellation path that could create an
  unhandled rejection during outage. The final probe bounds its HTTP response,
  shares one in-flight query and safely handles late failure instead of using
  the driver's discarded cancellation promise.
- The root seed check exposed host pnpm mismatch; pinned dependencies were
  restored using pnpm 9.14.4 and the unchanged frozen lockfile, and the DB scripts
  corrected. After restoration, the full 2,042-test suite, typechecks, builds
  and lint passed again. The root seed completed with 10 synthetic users and
  `pnpm db:verify` passed **86/86 invariant checks** on the isolated test database.
- Real local-DB `/health` and `/ready` smoke requests returned 200 with
  `Cache-Control: no-store`; timeout/error/concurrency cases were mocked in tests.
- Docker daemon absent; container image build/start unverified. Firebase CLI
  version check did not complete in the restricted environment; no Firebase
  login, remote config verification or changes were performed.
- No live Tavily/Gemini/Nebius, paid calls, deployment, push, merge, private chat
  inspection, or production migration occurred. Existing work and local env/IDE
  files were preserved. App Check cloud Gemini success on 26 November is
  user-reported evidence for that check only.
- The temporary PostgreSQL cluster was stopped after verification. The user
  subsequently authorized cohesive commits, branch push and a PR against main;
  publication does not change the validation or deployment limitations above.

## Smallest remaining hosted-demo path

1. Review/integrate this branch with PR22/25; Shan resolves PR22 fit provenance,
   missing-limit handling, ledger uncertainty UI and accurate judge claims.
2. Verify and use the actual `wibezhackathon` web/Admin configuration; accept
   registration/sign-in on the intended hosted origin. Decide explicitly whether
   to keep legacy WIBEZ sessions for the demo or finish Bearer lifecycle/revocation.
3. Chetan verifies Docker image, staging Postgres migration/invariants, secret
   bindings, exact CORS, API readiness and protected Scheduler retry behavior.
4. Shan connects private clash warnings and runs the synthetic two-member
   end-to-end journey, Nano/manual fallback and accessibility checks.
5. After separate deployment authorization, publish the accepted artifact,
   fill the judge URL and supply access securely. Record rollback revision and
   keep provider budgets and job failures observable.

Use the concrete [deployment/rollback runbook](RELEASE-DEPLOYMENT.md). Passing
tests supports the exercised paths; it does not establish full-project
correctness or a working hosted demo.
