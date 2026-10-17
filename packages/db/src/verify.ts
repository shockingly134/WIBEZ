/**
 * `pnpm --filter @wibez/db db:verify` — is this database the one the code expects?
 *
 * Run it after a fresh migration, after restoring a backup, and before pointing
 * an environment at a database someone else set up. It reads only; it changes
 * nothing. Exit code 0 means every check passed.
 *
 * The checks are the guarantees that live in Postgres rather than in code,
 * because those are exactly what a restore that skipped triggers, or a
 * database migrated by hand, would silently lose.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";
import { requireRootEnv } from "@wibez/core/node";

requireRootEnv("DATABASE_URL");
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

const TRIGGERS: [table: string, trigger: string][] = [
  ["activity_requests", "activity_request_status_guard"],
  ["activity_requests", "plan_identity_insert"],
  ["activity_requests", "plan_identity_update"],
  ["activity_requests", "plan_revision_insert"],
  ["activity_requests", "plan_revision_update"],
  ["request_votes", "request_vote_scope"],
  ["request_votes", "request_vote_log"],
  ["plan_revisions", "plan_revisions_append_only"],
  ["request_vote_history", "request_vote_history_append_only"],
  ["receipts", "receipts_immutable"],
  ["expenses", "expense_immutable_guard"],
  ["expense_shares", "expense_share_payment_guard"],
  ["settlements", "settlement_transition_guard"],
  ["dev_messages", "chat_archive_guard"],
  ["host_runs", "host_run_insert"],
  ["host_runs", "host_run_update"],
  ["plan_evidence", "plan_evidence_append_only"],
];

const FUNCTIONS = [
  "transition_request", "is_active_member", "claim_host_run", "finish_host_run",
  "extend_host_run_lease", "grant_app_role",
];

const CONSTRAINTS = [
  "expenses_request_group_fk", "bookings_quote_request_fk", "receipts_booking_quote_fk",
  "host_runs_request_group_fk", "plan_evidence_run_group_fk", "plan_evidence_request_group_fk",
  "activity_requests_id_group_unique", "group_members_removed_has_left",
];

const UNIQUE_INDEXES = [
  "group_members_one_owner", "expenses_one_revision", "dev_messages_client_nonce_key",
  "activity_requests_intent_key", "host_runs_idempotency_key", "payments_reference_key",
];

type Result = { check: string; ok: boolean; detail?: string };

async function main() {
  const results: Result[] = [];
  const record = (check: string, ok: boolean, detail?: string) => results.push({ check, ok, detail });

  const journal = JSON.parse(readFileSync(resolve(__dirname, "../migrations/meta/_journal.json"), "utf8"));
  const expected = (journal.entries as unknown[]).length;
  const [{ applied }] = await sql`SELECT count(*)::int AS applied FROM drizzle.__drizzle_migrations`;
  record("migrations applied match the journal", applied === expected, `${applied} of ${expected}`);

  for (const [table, trigger] of TRIGGERS) {
    const [row] = await sql`
      SELECT t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE c.relname = ${table} AND t.tgname = ${trigger} AND NOT t.tgisinternal`;
    // 'D' is disabled: present but doing nothing, which is worse than absent.
    record(`trigger ${table}.${trigger} enabled`, row?.tgenabled === "O", row ? `tgenabled=${row.tgenabled}` : "missing");
  }

  for (const name of FUNCTIONS) {
    const [row] = await sql`SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                            WHERE n.nspname = 'public' AND p.proname = ${name}`;
    record(`function ${name}()`, Boolean(row));
  }

  const [publicExec] = await sql`
    SELECT has_function_privilege('public', 'transition_request(uuid, request_status, uuid, text)', 'EXECUTE') AS ok`;
  record("PUBLIC cannot execute transition_request()", publicExec?.ok === false);

  for (const name of CONSTRAINTS) {
    const [row] = await sql`SELECT convalidated FROM pg_constraint WHERE conname = ${name}`;
    record(`constraint ${name} validated`, row?.convalidated === true, row ? undefined : "missing");
  }

  for (const name of UNIQUE_INDEXES) {
    const [row] = await sql`
      SELECT i.indisunique AND i.indisvalid AS ok FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname = ${name}`;
    record(`unique index ${name}`, row?.ok === true, row ? undefined : "missing");
  }

  const [{ transitions }] = await sql`SELECT count(*)::int AS transitions FROM request_transitions`;
  record("legal-transition table populated", transitions > 0, `${transitions} rows`);

  // Data invariants a restore can carry in from a database that broke them.
  const invariants: [string, postgres.PendingQuery<postgres.Row[]>][] = [
    ["every plan has a revision for its current version", sql`
      SELECT count(*)::int AS n FROM activity_requests r
      WHERE NOT EXISTS (SELECT 1 FROM plan_revisions p WHERE p.request_id = r.id AND p.version = r.version)`],
    ["no vote is about a superseded version", sql`
      SELECT count(*)::int AS n FROM request_votes v JOIN activity_requests r ON r.id = v.request_id
      WHERE v.plan_version <> r.version`],
    ["every expense's shares sum to its total", sql`
      SELECT count(*)::int AS n FROM expenses e
      WHERE e.total_cents <> (SELECT coalesce(sum(amount_cents), 0) FROM expense_shares s WHERE s.expense_id = e.id)`],
    ["no active group has two owners", sql`
      SELECT count(*)::int AS n FROM (SELECT group_id FROM group_members
        WHERE role = 'owner' AND left_at IS NULL GROUP BY group_id HAVING count(*) > 1) x`],
    ["no run is held without a lease", sql`
      SELECT count(*)::int AS n FROM host_runs WHERE status = 'running' AND lease_expires_at IS NULL`],
  ];
  for (const [check, query] of invariants) {
    const [{ n }] = await query;
    record(check, n === 0, n === 0 ? undefined : `${n} violating rows`);
  }

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? "  ok  " : "  FAIL"}  ${r.check}${r.detail ? ` (${r.detail})` : ""}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  await sql.end();
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await sql.end();
  process.exit(1);
});
