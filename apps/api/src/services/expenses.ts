import type { LedgerEntry, Share, SplitErrorCode } from "@wibez/core";
import type postgres from "postgres";
import type { Actor } from "../middleware/auth";
import { sql } from "../db";
import { HttpError, badRequest, conflict, forbidden } from "../http";

/**
 * The splitter's thin layer over Postgres.
 *
 * Migration 0009 owns the allocation invariant the same way `transition_request()`
 * owns the queue: the shares of an expense sum to the expense total, an expense
 * with no shares does not exist, and an expense is immutable in every field that
 * affects money. This file adds no rules of its own — it maps the plpgsql codes
 * onto API errors and reads the ledger. A rule change is a migration.
 */

/** Error codes raised by the triggers in migration 0009. */
const CODES = {
  SHARES_DO_NOT_SUM: "P0010",
  IMMUTABLE:         "P0011",
} as const;

export function toExpenseError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  const code = (err as { code?: string })?.code;
  const message = (err as { message?: string })?.message ?? "Expense write failed";
  switch (code) {
    case CODES.SHARES_DO_NOT_SUM:
      // Unreachable if `splitExpense` ran first — which is the point. Reaching
      // it means the two disagreed, and a 409 says so rather than hiding it.
      return conflict("shares_do_not_sum", message);
    case CODES.IMMUTABLE:
      return conflict("expense_is_immutable", message);
    case "23505": return conflict("expense_superseded", "That expense has already been corrected");
    default:
      console.error("Expense write failed", { code: typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : "unhandled" });
      return new HttpError(500, "expense_error", "Could not save the expense. Please try again.");
  }
}

/** The split errors are the client's mistake, not ours, so they are 400s. */
export const toSplitError = (code: SplitErrorCode, detail: string) =>
  badRequest(code, detail);

/** Every ledger mutation rechecks the actor, group and active membership while
 * holding locks until commit. Existing debt still grants read/settle access,
 * but cannot grant a departed member permission to write a new expense. */
export async function requireExpenseWriteAccess(tx:postgres.TransactionSql,groupId:string,actorId:string,allowPlatformAdmin=false) {
  const [user]=await tx`SELECT role FROM users WHERE id=${actorId} AND deleted_at IS NULL FOR SHARE`;
  if(!user)throw forbidden("account_unavailable","This account cannot change expenses.");
  const [group]=await tx`SELECT archived_at FROM groups WHERE id=${groupId}::uuid FOR SHARE`;
  if(!group)throw forbidden("group_unavailable","This group is unavailable.");
  const [membership]=await tx`SELECT role FROM group_members WHERE group_id=${groupId}::uuid AND user_id=${actorId} AND left_at IS NULL FOR SHARE`;
  const platformAdmin=allowPlatformAdmin&&user.role==="admin";
  if(!membership&&!platformAdmin)throw forbidden("not_a_member","Only active group members can change expenses. Your existing debts remain available to view and settle.");
  if(group.archived_at&&!platformAdmin)throw forbidden("group_archived","This group is archived and read-only.");
  return {role:membership?.role as string|undefined,platformAdmin};
}

export type SplitParticipant = "member" | "former_member" | "platform_admin";

/**
 * Who may see and act on a group's money.
 *
 * Not `requireMember`. That returns null once `left_at` is set, so it would 403
 * exactly the person who owes money — leaving a group would cancel the debt by
 * accident. A debt outlives a departure, so anyone with a ledger row in the
 * group keeps access to the sheet and to settling up.
 *
 * What it does not grant: being added to a *new* expense. That still needs an
 * active membership.
 */
export async function requireSplitParticipant(
  groupId: string,
  actor: Actor,
): Promise<SplitParticipant> {
  if (actor.role === "admin") return "platform_admin";

  const [member] = await sql`
    SELECT 1 FROM group_members
    WHERE group_id = ${groupId}::uuid AND user_id = ${actor.id} AND left_at IS NULL`;
  if (member) return "member";

  const [ledger] = await sql`
    SELECT 1 WHERE EXISTS (
      SELECT 1 FROM expense_shares es
        JOIN expenses e ON e.id = es.expense_id
       WHERE e.group_id = ${groupId}::uuid AND es.user_id = ${actor.id}
    ) OR EXISTS (
      SELECT 1 FROM expenses e
       WHERE e.group_id = ${groupId}::uuid AND e.paid_by = ${actor.id}
    ) OR EXISTS (
      SELECT 1 FROM settlements s
       WHERE s.group_id = ${groupId}::uuid
         AND (s.from_user_id = ${actor.id} OR s.to_user_id = ${actor.id})
    )`;
  if (ledger) return "former_member";

  throw forbidden("not_a_member", "Only people in this group can see its money");
}

/**
 * Every ledger entry for a group, in the shape the pure functions consume.
 *
 * Three things this query deliberately does not do:
 *
 *   - it does not join `group_members`, so a departed member still appears and
 *     the balances still sum to zero
 *   - it excludes `collected_by = 'wibez'`, because WIBEZ collecting from each
 *     member creates no debt between them
 *   - it excludes voided expenses and cancelled or disputed settlements
 *
 * Only confirmed settlements affect balances. Claims remain visible as pending
 * in the settlement history until the recipient confirms receipt.
 */
export async function ledgerFor(groupId: string): Promise<LedgerEntry[]> {
  const expenses = await sql`
    SELECT e.id, e.paid_by,
           json_agg(json_build_object(
             'user_id', es.user_id, 'amount_cents', es.amount_cents, 'input_value', NULL
           ) ORDER BY es.user_id) AS shares
    FROM expenses e
    JOIN expense_shares es ON es.expense_id = e.id
    WHERE e.group_id = ${groupId}::uuid
      AND e.voided_at IS NULL
      AND e.collected_by = 'member'
    GROUP BY e.id, e.paid_by`;

  const settlements = await sql`
    SELECT id, from_user_id, to_user_id, amount_cents
    FROM settlements
    WHERE group_id = ${groupId}::uuid AND status = 'confirmed'`;

  return [
    ...expenses.map((e): LedgerEntry => ({
      kind: "expense",
      expense_id: e.id as string,
      paid_by: e.paid_by as string,
      shares: e.shares as Share[],
    })),
    ...settlements.map((s): LedgerEntry => ({
      kind: "settlement",
      settlement_id: s.id as string,
      from_user_id: s.from_user_id as string,
      to_user_id: s.to_user_id as string,
      amount_cents: s.amount_cents as number,
    })),
  ];
}

/**
 * Pairs who must never be routed a debt through simplification: anyone who has
 * blocked anyone else in the group.
 *
 * Simplification invents debts between people who never transacted. Without
 * this it would cheerfully tell you to pay somebody you blocked — and, once
 * peer PayNow QRs exist, show you their phone number to do it with.
 */
export async function forbiddenPairs(
  groupId: string,
): Promise<(readonly [string, string])[]> {
  const rows = await sql`
    SELECT b.blocker_id, b.blocked_id
    FROM blocks b
    WHERE EXISTS (SELECT 1 FROM group_members m
                   WHERE m.group_id = ${groupId}::uuid AND m.user_id = b.blocker_id)
      AND EXISTS (SELECT 1 FROM group_members m
                   WHERE m.group_id = ${groupId}::uuid AND m.user_id = b.blocked_id)`;
  return rows.map((r) => [r.blocker_id as string, r.blocked_id as string] as const);
}

/**
 * Expenses that would break the ledger's zero-sum property.
 *
 * Summing every balance in a group is always zero *given* the three things it
 * rests on, so summing it proves nothing — the useful check is on the
 * assumptions themselves:
 *
 *   - a member-collected expense whose shares do not sum to its total. The
 *     P0010 trigger makes this unreachable, so one here means the trigger has
 *     been dropped or bypassed.
 *   - a member-collected expense with no payer, which would debit participants
 *     and credit nobody. The CHECK constraint makes this unreachable too.
 *
 * Both are unreachable by design, which is exactly why they are worth watching:
 * if either appears, something removed a guarantee the rest of the feature is
 * built on. Run from the 15-minute cron, where it logs rather than blocks.
 */
export async function checkLedgerDrift(): Promise<string[]> {
  const rows = await sql`
    SELECT e.id
    FROM expenses e
    WHERE e.voided_at IS NULL AND e.collected_by = 'member'
      AND (
        e.paid_by IS NULL
        OR e.total_cents <> COALESCE((
          SELECT SUM(es.amount_cents)::int FROM expense_shares es
           WHERE es.expense_id = e.id
        ), 0)
      )
    LIMIT 50`;
  return rows.map((r) => r.id as string);
}
