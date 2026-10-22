# Data and database status — 17 October 2026

Owner: Goks. Scope: WP0 baseline, WP1–WP6 data tasks from [the current team plan](../TEAM-HACKATHON-PLAN-CURRENT.md), and the Goks rows of the [bug register](BUG-REGISTER.csv). Every result below came from disposable local PostgreSQL 18 databases with provider keys explicitly empty. No shared or hosted database was read or changed. CI uses PostgreSQL 16; nothing here needs a newer version.

## Baseline (before this work)

Branch `feat/v2-queue-and-console` at `4c5a337`.

| Check | Result |
|---|---|
| Fresh `drizzle-kit migrate` | 15/15 migrations, 43 tables |
| DB suite | 54/54 |
| Core suite | 230/230 |
| API suite | 483 tests; **one flaky**: the cron test failed in 2 of 4 full runs (B56) and passes alone |
| `db:generate` against an unchanged schema | **re-emitted all of 0012–0014** (B52) |
| `PUBLIC` may execute `transition_request()` | **yes** (B53; scaffold B05 applies to the main app too) |
| Status guard bypassable by setting `wibez.transition_in_progress` | **yes** (B54; scaffold B06 applies too) |
| Removed member rejoins via an old invite | **yes** (B55) |
| Seed reproducible | **no**: `Math.random`, and it still wrote dates of birth (B57) |
| Bug register, Goks rows | B03, B04, B05, B06, B13, B14, B24, B31, B32 marked FIXED and their regressions pass; **B21, B30 open** |

## After this work

| Check | Result |
|---|---|
| Fresh migrate | 19/19 (including main's `0015_social`); `pnpm db:verify` 45/45 |
| `db:generate` | "No schema changes" |
| 0016 backfill on a seeded 0014 database | 77 plans got organisers and v1 revisions; 240 votes got versions and history; all three money FKs validated |
| Upgrade from current `main` (22 Oct, `f56db54`: 16 migrations + main's own seed + social rows) | applies only 0016–0018; 42 plans got organisers and revisions, 96 votes got versions and history, social rows untouched; `db:verify` 45/45; a second migrate is a no-op |
| DB suite | **116/116** (+62: plan identity 31, host runs 22, app role 9) |
| Core | 230/230 |
| API | **509/509** after merging main (this work +14: plan versions 8, invite rejoin 4, export 1, matching 1; main's social suite +12) |
| Mobile | 58/58 (main added 13) |
| Total | **913 passing** after merging main (888 before the merge), was 812 with one flaky |
| Typecheck, lint | 7/7, 3/3 (13 pre-existing mobile warnings, none in changed files) |
| API suite as the least-privilege role | 496/497: the one failure is a test that disables a ledger trigger, which the role correctly cannot do |
| Seed `--users=50` run twice | identical counts and content hashes across 15 tables |
| Seed `--users=10` (the CI size) | completes |
| Backup → restore | `pg_dump -Fc` (233 KB) → `pg_restore` into an empty database → 45/45 checks; data fingerprint identical; guards reject a direct status write and a non-member vote; re-migrate is a no-op |
| Web build | passes. It fails only under the non-standard `NODE_ENV=development` some test setups export; CI does not set that for the build. |
| Mobile static web export | **fails on the base branch too** (`Failed to statically export route: sign-in`): pre-existing, for Satwik (B42 build work) |

## Delivered

| Plan item | What |
|---|---|
| WP0 baseline, reconcile register | Above; B21, B30 closed, B52–B57 added and closed |
| WP1 ERD and invariants (A02) | [ERD.md](../architecture/ERD.md): 24 invariants, each with its enforcement point and its test |
| WP2 atomic invite writes, constraints (A06, I08, I09, I15) | Existing locks verified; removal recorded distinctly and rejoin rule implemented ([ADR06](../architecture/adr/ADR06-invite-policy.md)) |
| WP3 plan IDs, organiser, versions, votes, money association (F06, V01, V04, V06, V11) | Migration 0016, [ADR08](../architecture/adr/ADR08-plan-versions.md) |
| WP4 run, action, evidence storage with retry identity and version checks (F07, H02, H11) | Migration 0017: `host_runs`, `claim_host_run()`, `finish_host_run()`, `extend_host_run_lease()`, `plan_evidence`, `host_actions.run_id` |
| WP5 export completeness, backup/restore | B21 (API and mobile delivery), runbook, restore proof |
| WP5 bug: matchmaking concurrency | B30 |
| WP6 fresh migration, seed, restore, integrity (F08, F09, O03) | `pnpm db:verify`, reproducible seed, restore proof |
| Least-privilege roles (F04) | `grant_app_role()` in 0018; [runbook](../runbooks/database.md) |
| History and revocation policy (A05) | [ADR05](../architecture/adr/ADR05-history-and-revocation.md) |

## Not done, and who it needs

- **Switching the API to `wibez_app`** is a deployment change (Satwik). Until then the owner connection still relies on the guard flag.
- **B20** (`decide` opts silent members in) is Naresh's. It now matters more, because vote history records those votes as cast.
- **Mobile clients sending `expected_version` / `plan_version`** (Shan, Naresh): the API accepts both; the screens do not send them yet.
- **The host worker** that calls `claim_host_run()` / `finish_host_run()` (Satwik, Naresh). The storage exists; no worker does yet.
- **Export delivery on devices**: typechecked, but not exercised in a browser, simulator or phone.
- **Open policy questions** listed in ADR08: departures and late withdrawal, organiser reassignment, post-confirmation edits.
- **Interviews (R05), Toloka rubric (Q07), traceability log (R10)** are research tasks outside the codebase and not started here.
