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
  // 0027: private planning limits exist only for a current, live member, and
  // die with the membership.
  ["member_planning_constraints", "live_private_owner"],
  ["member_planning_constraints", "planning_constraints_live_member"],
  ["group_members", "group_member_departure_purges_planning"],
  // 0032: suggestion sets and reactions come from live members; unshared
  // drafts die with the membership.
  ["suggestion_sets", "suggestion_set_live_creator"],
  ["suggestion_reactions", "suggestion_reaction_live_member"],
  ["group_members", "group_member_departure_purges_suggestion_drafts"],
  ["group_members", "group_member_departure_purges_suggestion_sources"],
  // 0043: the private conversation, change requests and the frozen booking note.
  ["plan_messages", "plan_message_guard"],
  ["plan_change_suggestions", "change_suggestion_guard"],
  ["activity_requests", "plan_booking_note_guard"],
  // 0041 and 0045: booking, refunds and the booked-cancellation fee.
  ["activity_requests", "quote_and_booking_stage"],
  ["activity_requests", "refunds_on_close"],
  ["payments", "payment_refund_guard"],
  ["payments", "payment_capture_on_closed_plan"],
  ["refunds", "refund_guard"],
  ["cancellation_charges", "cancellation_charge_immutable"],
  ["deposit_settlements", "deposit_settlement_immutable"],
  ["plan_change_proposals", "change_proposal_guard"],
  // 0046: venue contact details are guarded, and die on close and on handover.
  ["booking_contacts", "booking_contact_guard"],
  ["activity_requests", "booking_contacts_on_close"],
  ["activity_requests", "booking_contacts_on_handover"],
];

const FUNCTIONS = [
  "transition_request", "is_active_member", "claim_host_run", "finish_host_run",
  "extend_host_run_lease", "grant_app_role",
  "require_live_private_owner", "require_live_planning_member", "purge_departed_planning_constraints",
  "plan_amount_due", "plan_settled_cents", "add_full_refund",
  "purge_booking_contact",
  "require_live_suggestion_creator", "require_live_suggestion_reactor", "purge_departed_suggestion_drafts", "purge_departed_suggestion_sources",
];

const CONSTRAINTS = [
  "expenses_request_group_fk", "bookings_quote_request_fk", "receipts_booking_quote_fk",
  "host_runs_request_group_fk", "plan_evidence_run_group_fk", "plan_evidence_request_group_fk",
  "activity_requests_id_group_unique", "group_members_removed_has_left",
  "member_planning_constraints_budget_limit_nonnegative",
  "member_planning_constraints_budget_comfort_nonnegative",
  "member_planning_constraints_comfort_within_limit",
  "member_planning_constraints_travel_comfort_range",
  "member_planning_constraints_priority_factor_known",
  "member_planning_constraints_home_station_coarse",
  "member_planning_constraints_membership_fk",
  "waitlist_signups_email_normalised",
  "suggestion_sets_generation_stage_valid", "suggestion_sets_status_known", "suggestion_sets_versions_valid", "suggestion_sets_refinements_bounded",
  "suggestion_sets_budget_nonnegative", "suggestion_sets_failed_has_reason",
  "suggestions_price_valid", "suggestions_over_budget_needs_price", "suggestions_availability_known",
  "suggestions_hours_snippet_shape", "suggestions_no_booking_claims", "suggestion_reactions_value_known",
  "plan_change_suggestions_status_known", "plan_change_suggestions_not_empty", "plan_messages_body_present",
  "plan_change_advice_state_known", "plan_change_advice_verified_has_evidence",
  "quotes_deposit_bounded", "refunds_amount_positive", "refunds_status_known", "refunds_sent_is_recorded",
  "cancellation_charges_adds_up", "cancellation_charges_share_is_ten_percent",
  "plan_change_proposals_options_valid", "plan_change_proposals_choice_matches",
  "booking_contacts_status_known", "booking_contacts_fields_known", "booking_contacts_details_only_while_provided",
  "booking_contacts_provided_with_consent", "booking_contacts_deletion_recorded",
];

const UNIQUE_INDEXES = [
  "group_members_one_owner", "expenses_one_revision", "dev_messages_client_nonce_key",
  "activity_requests_intent_key", "host_runs_idempotency_key", "payments_reference_key",
  "waitlist_signups_email_key", "suggestion_sets_client_nonce_key", "suggestions_set_version_position_key",
  "plan_change_suggestions_one_open", "plan_change_proposals_one_open", "refunds_replaces_key",
  "booking_contacts_one_live",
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

  // 0027 states the self-only rule in RLS too. It is not load-bearing yet (see
  // apps/api/src/db.ts), but a restore that dropped it, or a policy edited to
  // let admins read other members' limits, should not pass unnoticed.
  const [planningRls] = await sql`
    SELECT c.relrowsecurity AND EXISTS (
      SELECT 1 FROM pg_policies p WHERE p.tablename = 'member_planning_constraints'
        AND p.policyname = 'member_planning_constraints_self_only'
        AND p.qual NOT LIKE '%app_is_admin%' AND p.qual NOT LIKE '%app_in_group%') AS ok
    FROM pg_class c WHERE c.relname = 'member_planning_constraints'`;
  record("member_planning_constraints is self-only under RLS", planningRls?.ok === true, planningRls ? undefined : "missing");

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
    ["no planning constraints outlive their membership", sql`
      SELECT count(*)::int AS n FROM member_planning_constraints p
      WHERE NOT EXISTS (SELECT 1 FROM group_members gm JOIN users u ON u.id = gm.user_id
        WHERE gm.group_id = p.group_id AND gm.user_id = p.user_id
          AND gm.left_at IS NULL AND u.deleted_at IS NULL)`],
    ["no unshared suggestion draft outlives its creator's membership", sql`
      SELECT count(*)::int AS n FROM suggestion_sets s
      WHERE s.shared_at IS NULL AND NOT EXISTS (SELECT 1 FROM group_members gm
        WHERE gm.group_id = s.group_id AND gm.user_id = s.created_by AND gm.left_at IS NULL)`],
    ["no contact details sit on a closed plan or a deleted account", sql`
      SELECT count(*)::int AS n FROM booking_contacts c
      JOIN activity_requests r ON r.id = c.request_id JOIN users u ON u.id = c.user_id
      WHERE c.status = 'provided' AND (r.status IN ('cancelled','declined','expired') OR u.deleted_at IS NOT NULL
        OR c.user_id <> coalesce(r.organiser_id, r.created_by))`],
    ["no suggestion claims a free slot", sql`
      SELECT count(*)::int AS n FROM suggestions WHERE availability NOT IN ('not_checked','hours_listed')`],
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
