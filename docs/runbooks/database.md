# Database runbook

Owner: Goks. Reviewer: Satwik (deployment). Backlog: A12, F04, F08, F09, O03, O11.

Every command below was run against disposable local Postgres databases on 17 October 2026. Results are in [DATA-STATUS](../audit-main-app/DATA-STATUS.md). Nothing here has been run against Neon or any shared database.

## Environments and roles

| Role | Used by | Can |
|---|---|---|
| Owner (migration role) | `pnpm db:migrate`, `db:seed`, `db:reset`, restores | Everything, including DDL and disabling triggers. Never give it to the running API in production. |
| `wibez_app` (application) | The API, once deployment switches over | Table DML except: no direct `activity_requests.status` writes, read-only history and transition table, insert-only receipts and evidence; `EXECUTE` on functions; no DDL. |

Set up the application role once per database, as the owner:

```sql
CREATE ROLE wibez_app LOGIN PASSWORD '...';   -- on Neon, create the role in the console instead
SELECT grant_app_role('wibez_app');
```

Re-run `SELECT grant_app_role('wibez_app')` after **every** migration that adds a table or function. It converges, but tables created after the last run are not granted. Then point the API's `DATABASE_URL` at `wibez_app` and keep the owner URL for migrations only.

Roles are per cluster, not per database: a restore into a new cluster needs the role created first (see Restore).

## Migrations

Migrations 0001 onward are hand-written SQL, because triggers, functions and constraints cannot be generated. Adding one:

1. Edit `packages/db/src/schema.ts` for anything Drizzle can describe (tables, columns, indexes, FKs).
2. Run `pnpm --filter @wibez/db db:generate --name <what_it_does>`. This writes the next `NNNN_*.sql` **and** a snapshot of the real schema.
3. Replace the generated SQL with the hand-written migration. Keep Drizzle's constraint names; add triggers, checks and backfills.
4. Run `pnpm --filter @wibez/db db:generate` again: it must say **"No schema changes"**. If it emits SQL, the schema and snapshot disagree; fix that before merging.
5. Prove it: a fresh database, then `pnpm db:migrate && pnpm db:verify`. If the migration backfills, also apply it on top of a seeded copy of the previous version.

Do not use `drizzle-kit generate --custom` for this. It copies the previous snapshot, which is how 0012–0015 drifted; the 0016 snapshot repaired that.

Migrations run in one transaction. A migration that cannot apply to existing data must not discard records to make itself fit. Add the constraint `NOT VALID`, validate it only when the data is clean (0016 shows the pattern), and let `db:verify` report what is still unvalidated.

## Verify

```bash
pnpm db:verify
```

This is read-only. It checks applied migrations against the journal, that every guard trigger is present and enabled, that `PUBLIC` cannot execute `transition_request()`, that key constraints are validated and unique indexes valid, and five data invariants (current revision present, no stale vote, shares sum, one owner, no lease-less running run). Exit code 0 means all of them passed. Run it after migrating, after restoring, and before trusting a database someone else set up.

## Seed and test data lifecycle

```bash
pnpm db:seed --users=50            # same --seed gives the same data; default --seed=1
pnpm db:seed --users=50 --seed=7   # a different but equally reproducible dataset
```

- The seed **truncates first**: it is only for local or disposable databases. `pnpm db:reset` refuses non-local hosts and `NODE_ENV=production`; the seed itself does not, so check `DATABASE_URL` before running it.
- All data is fictional: `seed{i}@wibez.test` addresses, `+6580…` numbers that are never verified with a carrier, and no dates of birth.
- Every queue status is reached through `transition_request()`, never by direct writes.
- Edge cases always present: two overlapping plans with different organisers (one at version 2 with superseded votes), a removed and a departed member, revoked, expired and used-up invites, a deleted chat message, a pending and a confirmed settlement, a blocked pair, and an archived group.
- Test suites create their own users and clean up after themselves. They need a database where the connection may `CREATE ROLE` (local, CI) for `app-role.test.ts`.

## Backup

```bash
pg_dump -Fc --no-owner -d "$DATABASE_URL" -f wibez-$(date +%Y%m%d-%H%M).dump
chmod 600 wibez-*.dump
```

A dump contains personal data (emails, chat, payout numbers). Store it with the same care as the database, never in the repository, and delete it once it is no longer needed. On Neon, prefer branch-based point-in-time restore for production. Use `pg_dump` for moving data between environments and for proving a restore works.

## Restore

```bash
createdb wibez_restore                                    # or a new Neon branch/database
psql -d wibez_restore -c "CREATE ROLE wibez_app LOGIN PASSWORD '...'"   # if the cluster lacks it
pg_restore --no-owner --exit-on-error -d wibez_restore wibez-YYYYMMDD-HHMM.dump
DATABASE_URL=postgresql://.../wibez_restore pnpm db:verify
DATABASE_URL=postgresql://.../wibez_restore pnpm db:migrate   # must be a no-op on a current dump
psql -d wibez_restore -c "SELECT grant_app_role('wibez_app')"
```

Then compare row counts for the tables you care about against the source, and repoint the API only after `db:verify` passes. The 17 October proof restored a 50-user seeded database: 45/45 checks passed, the data fingerprint matched, and guard triggers rejected a direct status write and a non-member vote on the restored copy.

## Incidents

| Symptom | Likely cause | Do |
|---|---|---|
| `db:verify` says a trigger is disabled | Someone ran `ALTER TABLE … DISABLE TRIGGER` as the owner | Re-enable it; find who connected as the owner. The app role cannot do this. |
| Migration 0016 warned a constraint was left `NOT VALID` | Historical rows link money to the wrong plan | List them with the constraint's join; correct them through a new revision, never by deleting money rows; then `ALTER TABLE … VALIDATE CONSTRAINT …`. |
| API returns 409 `stale_plan_version` often | Two people editing one plan | Expected behaviour; the client reloads. If it happens without concurrent edits, check that the client sends the version it last read. |
| A host run is stuck `running` | Worker crashed | Nothing: the lease expires and `claim_host_run()` reclaims it until `max_attempts`, then marks it `failed`. |
| `db:generate` emits SQL nobody wrote | Schema and snapshot disagree | Fix as in step 4 of Migrations before anything else merges. |
