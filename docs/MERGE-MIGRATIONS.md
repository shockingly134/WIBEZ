# Reconciling main and the assistant/wallet branch

Both branches shipped migrations after `0015_social`. Keep every original SQL
file and timestamp. The merged journal gives each entry a unique sequential
index, with main's three entries before the assistant/wallet entries.

## Apply

Run `pnpm db:migrate` with the target database's `DATABASE_URL`. Back up a deployed
database before an upgrade. Do not run `drizzle-kit migrate` directly: its latest
timestamp cutoff skips main's older migrations on an existing feature database.

The migration runner checks every applied SHA-256 hash, locks concurrent runs,
and applies missing entries in one transaction. An unknown applied hash stops
the upgrade. It retains the standard `drizzle.__drizzle_migrations` ledger.

Two historical migrations independently added `organiser_id`. The runner uses
explicit compatibility substitutions for those two statements and preserves
existing organiser assignments during main's backfill. Historical files stay
unchanged. The older `0001_queue_guard` hash from `be2dca4` is also accepted:
commit `c22c96b` changed only its explanatory RLS comment. No SQL is replayed.
`drizzle.wibez_migration_compatibility` records original and executed
hashes and the reason for each substitution.

`0025_plan_selected_window` records the organiser's selected option separately
from the proposed options. Finalising no longer deletes votes. Editing the
schedule still supersedes old votes; reminders require renewed consent.

`0026_selected_window_guard` fixes priority rescoring on legacy rows whose time
options were stored as a JSON string. Unrelated updates leave that value alone;
time or selection edits require an array and a valid option index. The priority
test fixtures now use `sql.json()` to store actual arrays without double encoding.

`meta/0028_snapshot.json` is the merged schema baseline, generated from the
merged TypeScript schema. Its generated duplicate DDL was discarded because
the historical SQL already creates those tables. Future schema generation
starts from this combined snapshot.

## Check

- `pnpm typecheck`
- `pnpm --filter @wibez/db db:check-merge`: fresh install, original main upgrade,
  original feature upgrade, organiser preservation, repeat and concurrent runs.
  Creates and removes uniquely named local test databases; requires permission
  to create databases and the two historical commits in the local Git clone.
- `node scripts/test.mjs --db`
- `node scripts/test.mjs --api`
- `pnpm db:verify` after applying the migration to the intended database.

Never reset an existing database to resolve this merge.
