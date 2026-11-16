import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import {
  MAX_EXPENSE_CENTS,
  buildPayNowPayload,
  netBalances,
  pairwiseDebts,
  settlementReference,
  simplifyDebts,
  WalletExpenseSchema,
  convertToSgd, SettlementCreateSchema,
  type SettlementCreateInput, type SettlementForeignPayment, type WalletRate,
} from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { membershipOf, requireGroupWritable } from "../services/groups";
import { isBlockedBetween } from "../services/blocks";
import { saveWalletExpense } from "../services/wallet-plus";
import { enqueueSettlementNotification } from "../services/notification-reminders";
import {
  forbiddenPairs,
  ledgerFor,
  requireSplitParticipant,
  requireExpenseWriteAccess,
  toExpenseError,
} from "../services/expenses";

/**
 * The money splitter.
 *
 * Two rails, and they are different products:
 *
 *   member — one member paid and the others owe them. WIBEZ takes no custody,
 *            so there is nothing to reconcile and no regulated float. Settled
 *            between members.
 *   wibez  — each member paid WIBEZ directly (see payments.ts). No debt between
 *            members arises, so those expenses stay out of this ledger entirely.
 *
 * The arithmetic is in `packages/core/src/split.ts` and the allocation
 * invariant is in migration 0009. This file gathers facts and writes rows.
 */
export const expenseRoutes = new Hono();

/**
 * Path-scoped, not `use("*")`.
 *
 * This router is mounted at `/`, so a wildcard would attach `requireAuth` to
 * every path in the API including the routers mounted after it — the mistake
 * documented at `requests.ts:18-32`.
 */
const EXPENSE_PATHS = [
  "/groups/:groupId/expenses",
  "/groups/:groupId/expenses/*",
  "/groups/:groupId/balances",
  "/groups/:groupId/settlements",
  "/groups/:groupId/settlements/*",
  "/expenses/:id",
  "/expenses/:id/*",
  "/settlements/:id/*",
] as const;
for (const path of EXPENSE_PATHS) expenseRoutes.use(path, requireAuth);

/* ── validation ───────────────────────────────────────────────────────────── */

const uuid = z.string().uuid();

// Legacy clients may omit time and retry keys. All expense fields use the core schema.
const CreateExpenseSchema = WalletExpenseSchema.innerType().omit({ group_id: true }).extend({
  spent_at: WalletExpenseSchema.innerType().shape.spent_at.nullish(),
  idempotency_key: WalletExpenseSchema.innerType().shape.idempotency_key.optional(),
});

const parse = async <S extends z.ZodTypeAny>(
  c: { req: { json: () => Promise<unknown> } },
  schema: S,
): Promise<z.infer<S>> => {
  const parsed = schema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return parsed.data;
};

async function loadExpense(id: string) {
  const [row] = await sql`SELECT * FROM expenses WHERE id = ${id}::uuid`;
  if (!row) throw notFound("expense_not_found", "No such expense");
  return row;
}

const withShares = async (expenseId: string) => sql`
  SELECT es.user_id, es.amount_cents, es.input_value, es.payment_id,
         u.display_name, u.avatar_url
  FROM expense_shares es JOIN users u ON u.id = es.user_id
  WHERE es.expense_id = ${expenseId}::uuid
  ORDER BY u.display_name`;

/** Adapt the historical response while every ledger write uses the shared transaction. */
async function legacyExpense(actor: Parameters<typeof saveWalletExpense>[0], groupId: string, body: z.infer<typeof CreateExpenseSchema>, original?: Record<string, unknown>) {
  const result = await saveWalletExpense(actor, {
    ...body, group_id: groupId,
    paid_by: body.paid_by ?? (original?.paid_by as string | null | undefined) ?? actor.id,
    spent_at: body.spent_at ?? new Date().toISOString(),
    idempotency_key: body.idempotency_key ?? randomUUID(),
    supersedes: original ? original.id as string : body.supersedes,
    correction_reason: original ? body.correction_reason ?? "Expense correction approved by an authorised group member." : body.correction_reason,
  }, { defaultSpentAt: !body.spent_at });
  const expense = await loadExpense(result.id);
  return { ...expense, shares: await withShares(result.id) };
}

expenseRoutes.post("/groups/:groupId/expenses", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");

  // Creating a bill needs an active membership, not merely a ledger row.
  const role = await membershipOf(groupId, actor.id);
  if (!role) throw forbidden("not_a_member", "Only members of the group can add an expense");

  await requireGroupWritable(groupId, actor);
  const body = await parse(c, CreateExpenseSchema);
  return ok(c, await legacyExpense(actor, groupId, body), 201);
});

expenseRoutes.get("/groups/:groupId/expenses", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireSplitParticipant(groupId, actor);

  const includeVoided = c.req.query("include_voided") === "true";
  const rows = await sql`
    SELECT e.*, u.display_name AS paid_by_name, u.avatar_url AS paid_by_avatar,
           (SELECT count(*)::int FROM expense_shares es WHERE es.expense_id = e.id)
             AS participant_count,
           (SELECT es.amount_cents FROM expense_shares es
             WHERE es.expense_id = e.id AND es.user_id = ${actor.id}) AS your_share_cents
    FROM expenses e
    LEFT JOIN users u ON u.id = e.paid_by
    WHERE e.group_id = ${groupId}::uuid
      ${includeVoided ? sql`` : sql`AND e.voided_at IS NULL`}
    ORDER BY e.spent_at DESC, e.created_at DESC
    LIMIT 200`;
  return ok(c, rows);
});

expenseRoutes.get("/expenses/:id", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const actor = c.get("actor");
  const expense = await loadExpense(c.req.param("id"));
  await requireSplitParticipant(expense.group_id as string, actor);
  const [details] = await sql`SELECT CASE WHEN r.user_id=${actor.id} THEN r.id ELSE NULL END AS receipt_id,
    u.display_name AS paid_by_name,u.avatar_url AS paid_by_avatar,
    (SELECT count(*)::int FROM expense_shares s WHERE s.expense_id=e.id) AS participant_count,
    (SELECT s.amount_cents FROM expense_shares s WHERE s.expense_id=e.id AND s.user_id=${actor.id}) AS your_share_cents
    FROM expenses e LEFT JOIN users u ON u.id=e.paid_by LEFT JOIN wallet_expense_details d ON d.expense_id=e.id LEFT JOIN wallet_receipts r ON r.id=d.receipt_id WHERE e.id=${expense.id}`;
  const [member] = await sql`SELECT m.role FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.group_id=${expense.group_id} AND m.user_id=${actor.id} AND m.left_at IS NULL AND g.archived_at IS NULL`;
  const canAmend = expense.collected_by === "member" && !expense.voided_at && (actor.role === "admin" || (!!member && (expense.created_by === actor.id || expense.paid_by === actor.id || member.role === "owner" || member.role === "admin")));
  return ok(c, { ...expense, ...details, can_amend: canAmend, receipt_id: details?.receipt_id ?? null, shares: await withShares(expense.id as string) });
});

/**
 * Who may correct an expense: whoever recorded it, whoever paid, or the group's
 * owner. Not everyone — a bill somebody else is owed against is not yours to
 * rewrite.
 */
async function assertMayAmend(expense: Record<string, unknown>, actorId: string, actorRole: string) {
  if (expense.created_by === actorId || expense.paid_by === actorId) return;
  if (actorRole === "admin") return;
  const role = await membershipOf(expense.group_id as string, actorId);
  if (role === "owner" || role === "admin") return;
  throw forbidden(
    "not_your_expense",
    "Only the person who added it, the person who paid, or the group's owner can change it",
  );
}

/**
 * Correcting an expense writes a new one and voids the old.
 *
 * The same rule receipts follow (CLAUDE.md rule 8). Editing in place would
 * rewrite a number somebody may already have settled against, and the guard
 * trigger refuses it anyway.
 */
expenseRoutes.post("/expenses/:id/revise", async (c) => {
  const actor = c.get("actor");
  const original = await loadExpense(c.req.param("id"));
  await assertMayAmend(original, actor.id, actor.role);

  const body = await parse(c, CreateExpenseSchema);
  return ok(c, await legacyExpense(actor, original.group_id as string, body, original), 201);
});

expenseRoutes.post("/expenses/:id/void", async (c) => {
  const actor = c.get("actor");
  const expense = await loadExpense(c.req.param("id"));
  await assertMayAmend(expense, actor.id, actor.role);

  if (expense.voided_at) {
    throw conflict("expense_already_voided", "That expense has already been removed");
  }

  // Voided, not deleted: the shares stay so anything already settled against
  // them still reconciles, and the balance simply moves.
  const row=await sql.begin(async(tx)=>{
    const access=await requireExpenseWriteAccess(tx,expense.group_id as string,actor.id,true);
    const [original]=await tx`SELECT * FROM expenses WHERE id=${expense.id} FOR UPDATE`;
    if(!original||original.voided_at)throw conflict("expense_already_voided","That expense has already been removed");
    if(original.collected_by!=="member")throw forbidden("managed_expense","Booking-collected expenses must be handled through the booking console.");
    if(original.created_by!==actor.id&&original.paid_by!==actor.id&&!access.platformAdmin&&!['owner','admin'].includes(access.role??''))throw forbidden("not_your_expense","Only its creator, payer or a group admin can remove this expense.");
    await tx`SELECT set_config('app.expense_correction_reason',${access.platformAdmin?"Platform administrator approved removal of this expense.":"Expense removal approved by an authorised group member."},true)`;
    const [updated]=await tx`UPDATE expenses SET voided_at=now(),voided_by=${actor.id} WHERE id=${expense.id} AND voided_at IS NULL RETURNING *`;
    return updated;
  });
  if (!row) throw conflict("expense_already_voided", "That expense has already been removed");
  return ok(c, row);
});

/* ── the sheet ────────────────────────────────────────────────────────────── */

/**
 * Who is up, who is down, and the shortest way to square it.
 *
 * Both views are returned. `transfers` is the honest default — every debt in it
 * came from an expense the two people were both on. `simplified` asks for fewer
 * payments but invents pairs, so it is only what the group sees when they have
 * turned it on.
 */
expenseRoutes.get("/groups/:groupId/balances", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireSplitParticipant(groupId, actor);

  const entries = await ledgerFor(groupId);
  const balances = netBalances(entries);

  const [group] = await sql`SELECT simplify_debts FROM groups WHERE id = ${groupId}::uuid`;
  if (!group) throw notFound("group_not_found", "No such group");

  const simplify = group.simplify_debts === true;
  const transfers = simplify
    ? simplifyDebts(balances, { forbidden_pairs: await forbiddenPairs(groupId) })
    : pairwiseDebts(entries);

  // Names for everyone on the sheet, including anyone who has left — balances
  // are computed from the ledger, never from the membership list.
  const ids = balances.map((b) => b.user_id);
  const people = ids.length === 0 ? [] : await sql`
    SELECT u.id, u.display_name, u.avatar_url,
           (SELECT m.left_at IS NOT NULL FROM group_members m
             WHERE m.group_id = ${groupId}::uuid AND m.user_id = u.id) IS NOT FALSE AS has_left
    FROM users u WHERE u.id = ANY(${ids}::uuid[])`;
  const byId = new Map(people.map((p) => [p.id as string, p]));

  return ok(c, {
    simplified: simplify,
    balances: balances.map((b) => ({
      ...b,
      display_name: byId.get(b.user_id)?.display_name ?? "Deleted user",
      avatar_url:   byId.get(b.user_id)?.avatar_url ?? null,
      has_left:     byId.get(b.user_id)?.has_left ?? true,
    })),
    transfers: await Promise.all(transfers.map(async (transfer) => {
      const [pending] = await sql`SELECT coalesce(sum(amount_cents),0)::bigint AS cents FROM settlements
        WHERE group_id=${groupId}::uuid AND from_user_id=${transfer.from_user_id} AND to_user_id=${transfer.to_user_id} AND status='claimed'`;
      const pending_cents = Number(pending?.cents ?? 0);
      return { ...transfer, pending_cents, additional_cents: Math.max(0, transfer.amount_cents - pending_cents) };
    })),
    /** What the caller personally owes or is owed. */
    you: balances.find((b) => b.user_id === actor.id)?.net_cents ?? 0,
  });
});

/* ── settling up ──────────────────────────────────────────────────────────── */

function assertSameSettlement(existing: Record<string, unknown> | undefined, actorId: string, body: SettlementCreateInput) {
  const fx = existing?.foreign_payment as SettlementForeignPayment | null;
  if (!existing || existing.from_user_id !== actorId || existing.to_user_id !== body.to_user_id
    || existing.amount_cents !== body.amount_cents || existing.method !== (body.method ?? "paynow")
    || (existing.intent_id ?? null) !== (body.intent_id ?? null)
    || existing.note !== (body.note ?? null)
    || (fx?.currency ?? null) !== (body.foreign?.currency ?? null)
    || (fx?.amount_minor ?? null) !== (body.foreign?.amount_minor ?? null)
    || (fx?.rate_id ?? null) !== (body.foreign?.rate_id ?? null)
    || (fx?.payment_date ?? null) !== (body.foreign?.payment_date ?? null)) {
    throw conflict("idempotency_conflict", "That payment reference has already been used for another payment");
  }
}

/**
 * "I sent you S$12."
 *
 * A claim stays pending until the payee confirms it. Only confirmation changes
 * the ledger; cancellation and dispute cannot erase a confirmed payment.
 *
 * `from_user_id` is always the actor. Recording an expense somebody else paid is
 * fine; recording a settlement on their behalf is a debtor erasing their own
 * debt by assertion.
 */
expenseRoutes.post("/groups/:groupId/settlements", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireSplitParticipant(groupId, actor);

  const body = await parse(c, SettlementCreateSchema);
  if (body.to_user_id === actor.id) {
    throw badRequest("cannot_pay_yourself", "You cannot settle up with yourself");
  }

  // The payee needs a reason to be on this sheet — an active membership or a
  // ledger row. Anything else is money sent into a group they are not part of.
  await requireSplitParticipant(groupId, {
    ...actor, id: body.to_user_id, role: "member",
  }).catch(() => {
    throw badRequest("payee_not_in_group", "They are not part of this group's money");
  });

  // A retry uses the saved snapshot even if a provider/cache rate later changes.
  if (body.idempotency_key) {
    const [existing] = await sql`SELECT * FROM settlements WHERE group_id=${groupId}::uuid AND idempotency_key=${body.idempotency_key}`;
    if (existing) { assertSameSettlement(existing, actor.id, body); return ok(c, existing, 200); }
  }
  let foreignPayment: SettlementForeignPayment | null = null;
  if (body.foreign) {
    const fx = body.foreign;
    const parsedDate = new Date(`${fx.payment_date}T00:00:00Z`);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
    if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== fx.payment_date || fx.payment_date > today) {
      throw badRequest("invalid_payment_date", "Choose a valid payment date today or earlier");
    }
    const [rate] = await sql`SELECT * FROM wallet_fx_rates WHERE id=${fx.rate_id}::uuid`;
    if (!rate || rate.currency !== fx.currency || String(rate.requested_date) !== fx.payment_date) {
      throw badRequest("rate_mismatch", "Get the published rate for this payment currency and date again");
    }
    let converted: number;
    try { converted = convertToSgd(fx.amount_minor, rate as WalletRate); }
    catch { throw badRequest("invalid_conversion", "The converted payment amount is out of range"); }
    if (converted !== body.amount_cents) throw badRequest("conversion_mismatch", "The SGD amount does not match the saved exchange rate");
    foreignPayment = {
      currency: fx.currency, amount_minor: fx.amount_minor, rate_id: fx.rate_id, payment_date: fx.payment_date,
      rate_date: String(rate.rate_date), numerator: String(rate.numerator), denominator: String(rate.denominator),
      minor_digits: Number(rate.minor_digits), source: String(rate.source),
    };
  }

  const settlementId = crypto.randomUUID();
  let reference = settlementReference(settlementId);
  const row=await sql.begin(async(tx)=>{
    const parties=[actor.id,body.to_user_id].sort();
    const active=await tx`SELECT id FROM users WHERE id=ANY(${parties}::uuid[]) AND deleted_at IS NULL ORDER BY id FOR SHARE`;
    if(active.length!==2)throw forbidden("account_unavailable","Both payment participants must have an active account.");
    // Departed people with existing ledger records may settle their balance;
    // a stale membership or platform role does not create a personal debt.
    for(const party of parties){
      const [eligible]=await tx`SELECT 1 WHERE EXISTS(SELECT 1 FROM group_members WHERE group_id=${groupId}::uuid AND user_id=${party} AND left_at IS NULL)
        OR EXISTS(SELECT 1 FROM expenses e WHERE e.group_id=${groupId}::uuid AND (e.paid_by=${party} OR EXISTS(SELECT 1 FROM expense_shares es WHERE es.expense_id=e.id AND es.user_id=${party})))
        OR EXISTS(SELECT 1 FROM settlements WHERE group_id=${groupId}::uuid AND (from_user_id=${party} OR to_user_id=${party}))`;
      if(!eligible)throw forbidden("not_a_member","Both people need a membership or existing ledger relationship to settle this group.");
    }
    if (body.intent_id) {
      const [intent] = await tx`SELECT * FROM peer_payment_intents WHERE id=${body.intent_id} FOR UPDATE`;
      if (!intent || intent.from_user_id !== actor.id || intent.to_user_id !== body.to_user_id || intent.group_id !== groupId || intent.amount_cents !== body.amount_cents || body.method !== "paynow") throw badRequest("intent_mismatch", "Open PayNow again for these payment details");
      const [claimed] = await tx`SELECT * FROM settlements WHERE intent_id=${body.intent_id}`;
      if (claimed) { assertSameSettlement(claimed, actor.id, { ...body, idempotency_key: undefined }); return claimed; }
      if (new Date(intent.expires_at as string).getTime() <= Date.now()) throw conflict("intent_expired", "This PayNow instruction expired; open a new one");
      reference = String(intent.reference);
    }
    const [saved]=await tx`
    INSERT INTO settlements
      (id, reference, group_id, from_user_id, to_user_id, amount_cents, method, note, idempotency_key, foreign_payment, intent_id)
    VALUES (${settlementId}, ${reference}, ${groupId}::uuid, ${actor.id}, ${body.to_user_id}::uuid, ${body.amount_cents},
            ${body.method}, ${body.note ?? null}, ${body.idempotency_key ?? null}, ${foreignPayment ? JSON.stringify(foreignPayment) : null}::jsonb, ${body.intent_id ?? null})
    ON CONFLICT (group_id, idempotency_key) WHERE idempotency_key IS NOT NULL
    DO NOTHING
    RETURNING *`;
    return saved;
  });

  // A repeated tap is the same settlement, not a second one.
  if (!row) {
    const [existing] = await sql`
      SELECT * FROM settlements
      WHERE group_id = ${groupId}::uuid AND idempotency_key = ${body.idempotency_key ?? null}`;
    assertSameSettlement(existing, actor.id, body);
    return ok(c, existing, 200);
  }

  await enqueueSettlementNotification(row.id as string).catch(()=>console.error("Settlement notification could not be queued"));
  return ok(c, row, 201);
});

expenseRoutes.get("/groups/:groupId/settlements", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireSplitParticipant(groupId, actor);

  const rows = await sql`
    SELECT s.*, f.display_name AS from_name, t.display_name AS to_name
    FROM settlements s
    JOIN users f ON f.id = s.from_user_id
    JOIN users t ON t.id = s.to_user_id
    WHERE s.group_id = ${groupId}::uuid
    ORDER BY s.created_at DESC LIMIT 200`;
  return ok(c, rows);
});

async function loadSettlement(id: string) {
  const [row] = await sql`SELECT * FROM settlements WHERE id = ${id}::uuid`;
  if (!row) throw notFound("settlement_not_found", "No such settlement");
  return row;
}

/** Only the person who was supposed to receive the money can say it arrived. */
function assertPayee(settlement: Record<string, unknown>, actorId: string) {
  if (settlement.to_user_id !== actorId) {
    throw forbidden("not_the_payee", "Only the person being paid can answer for this");
  }
}

expenseRoutes.post("/settlements/:id/confirm", async (c) => {
  const actor = c.get("actor");
  const settlement = await loadSettlement(c.req.param("id"));
  assertPayee(settlement, actor.id);
  if (settlement.status === "confirmed") return ok(c, settlement);
  if (settlement.status === "cancelled") {
    throw conflict("settlement_cancelled", "That payment was cancelled");
  }

  const [row] = await sql`
    UPDATE settlements SET status = 'confirmed', confirmed_at = NOW(), disputed_at = NULL
    WHERE id = ${settlement.id} AND status IN ('claimed', 'disputed') RETURNING *`;
  if (!row) {
    const current = await loadSettlement(settlement.id as string);
    if (current.status === 'confirmed') return ok(c, current);
    throw conflict('settlement_cancelled', 'That payment was cancelled');
  }
  await enqueueSettlementNotification(row.id as string).catch(()=>console.error("Settlement confirmation notification could not be queued"));
  return ok(c, row);
});

/**
 * "I never got this."
 *
 * Disputing takes the money back out of the balance, which is the honest
 * outcome: an unpaid debt should read as unpaid. It is not an accusation the
 * app adjudicates — WIBEZ never saw this money and cannot know who is right.
 */
expenseRoutes.post("/settlements/:id/dispute", async (c) => {
  const actor = c.get("actor");
  const settlement = await loadSettlement(c.req.param("id"));
  assertPayee(settlement, actor.id);

  const body = await parse(c, z.object({ reason: z.string().max(280).nullish() }).partial());
  const [row] = await sql`
    UPDATE settlements
    SET status = 'disputed', disputed_at = NOW(), confirmed_at = NULL,
        note = coalesce(${body.reason ?? null}, note)
    WHERE id = ${settlement.id} AND status IN ('claimed', 'disputed') RETURNING *`;
  if (!row) throw conflict("settlement_terminal", "Cancelled or confirmed payments cannot be disputed");
  await enqueueSettlementNotification(row.id as string).catch(()=>console.error("Settlement dispute notification could not be queued"));
  return ok(c, row);
});

expenseRoutes.post("/settlements/:id/cancel", async (c) => {
  const actor = c.get("actor");
  const settlement = await loadSettlement(c.req.param("id"));
  if (settlement.from_user_id !== actor.id) throw forbidden("not_the_payer", "Only the person who sent it can take it back");
  const [row] = await sql`UPDATE settlements SET status = 'cancelled'
    WHERE id = ${settlement.id} AND status IN ('claimed', 'disputed') RETURNING *`;
  if (row) {await enqueueSettlementNotification(row.id as string).catch(()=>console.error("Settlement cancellation notification could not be queued"));return ok(c, row);}
  const current = await loadSettlement(settlement.id as string);
  if (current.status === "cancelled") return ok(c, current);
  throw conflict("already_confirmed", "They have already confirmed this one");
});

/* ── the peer QR ──────────────────────────────────────────────────────────── */

/**
 * A PayNow QR addressed to another member.
 *
 * WIBEZ is not in this transaction. The money goes bank to bank, nothing here
 * sees it land, and the reference carries a `SPLIT-` prefix so it can never be
 * mistaken for something WIBEZ received on a statement.
 *
 * Two refusals that are not edge cases:
 *
 *   - a matched group is people the algorithm introduced, and PRODUCT §8 puts
 *     the safety layer before the stranger path. Handing a stranger somebody's
 *     mobile number over a S$12 debt is not a trade this makes.
 *   - a block in either direction ends it. Simplification can invent a debt
 *     between two people who never transacted, so without this the sheet could
 *     route you to somebody you blocked and then show you their number.
 *
 * There is no "show the QR but hide the number" version: the proxy is inside
 * the payload in plaintext, and `parseEmvQr` is exported.
 */
expenseRoutes.get("/groups/:groupId/settlements/:toUserId/paynow", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  const toUserId = c.req.param("toUserId");
  await requireSplitParticipant(groupId, actor);

  if (toUserId === actor.id) {
    throw badRequest("cannot_pay_yourself", "You cannot settle up with yourself");
  }

  const [group] = await sql`SELECT kind FROM groups WHERE id = ${groupId}::uuid`;
  if (!group) throw notFound("group_not_found", "No such group");
  if (group.kind === "matched") {
    throw forbidden(
      "peer_paynow_matched_group",
      "Settle this between yourselves — we do not pass phone numbers around a group that was matched",
    );
  }

  if (await isBlockedBetween(actor.id, toUserId)) {
    throw forbidden("blocked", "You cannot settle up with them");
  }

  await requireSplitParticipant(groupId, { ...actor, id: toUserId, role: "member" }).catch(() => {
    throw badRequest("payee_not_in_group", "They are not part of this group’s money");
  });
  const [activePayee] = await sql`SELECT id FROM users WHERE id=${toUserId}::uuid AND deleted_at IS NULL`;
  if (!activePayee) throw forbidden("account_unavailable", "This account is unavailable");

  const [proxy] = await sql`
    SELECT p.kind, p.value, p.display_name, p.shared_at, u.display_name AS user_name
    FROM payout_proxies p JOIN users u ON u.id = p.user_id
    WHERE p.user_id = ${toUserId}::uuid`;

  // Not an error state as far as the group is concerned — they settle it
  // between themselves and mark it. The route still has to say which it is.
  if (!proxy) {
    throw conflict(
      "payee_has_no_paynow",
      "They have not added a PayNow number. Settle it between yourselves and mark it as sent.",
    );
  }
  if (!proxy.shared_at) {
    throw forbidden(
      "payee_has_not_shared",
      "They have not shared their PayNow number with the group.",
    );
  }

  const amount = Number(c.req.query("amount_cents"));
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_EXPENSE_CENTS) {
    throw badRequest("invalid_amount", "How much are you sending?");
  }

  const intent = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`peer:${groupId}:${actor.id}:${toUserId}:${amount}`},0))`;
    const [existing] = await tx`SELECT i.* FROM peer_payment_intents i WHERE group_id=${groupId}::uuid AND from_user_id=${actor.id} AND to_user_id=${toUserId}::uuid AND amount_cents=${amount} AND expires_at>now() AND NOT EXISTS(SELECT 1 FROM settlements s WHERE s.intent_id=i.id) ORDER BY created_at DESC LIMIT 1`;
    if (existing) return existing;
    const id = crypto.randomUUID();
    const [created] = await tx`INSERT INTO peer_payment_intents(id,group_id,from_user_id,to_user_id,amount_cents,reference) VALUES(${id},${groupId}::uuid,${actor.id},${toUserId}::uuid,${amount},${settlementReference(id)}) RETURNING *`;
    return created!;
  });
  const reference = String(intent.reference);
  const payload = buildPayNowPayload({
    proxy: { kind: proxy.kind as "mobile" | "uen", value: proxy.value as string },
    amount_cents: amount,
    reference,
    merchant_name: (proxy.display_name as string | null) ?? (proxy.user_name as string),
  });

  return ok(c, {
    qr_payload: payload,
    intent_id: String(intent.id),
    expires_at: intent.expires_at,
    reference,
    amount_cents: amount,
    /** Shown above the QR so the payer can check it against their banking app
     *  before they send anything. */
    payee_display_name: (proxy.display_name as string | null) ?? (proxy.user_name as string),
    /** Never "confirmed": WIBEZ does not see this money and cannot say it
     *  landed. Only the payee can. */
    confirmation: "peer" as const,
  });
});
