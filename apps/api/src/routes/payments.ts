import { stripeAvailable } from "../services/stripe-payments";
import { Hono } from "hono";
import { z } from "zod";
import {
  buildPayNowPayload, paymentReference, planStage, shareReference, splitExpense,
  type PayNowProxy,
} from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAdmin, requireAuth } from "../middleware/auth";
import { requireMember } from "../services/groups";
import { toExpenseError } from "../services/expenses";
import { amountOutstanding, notifyPaymentReceived } from "../services/plan-payments";

/**
 * PayNow payments.
 *
 * The honest shape of this, and the reason it looks unfinished compared with a
 * card flow: PayNow is a push transfer. The payer's bank moves the money
 * directly and tells this server nothing. There is no webhook to wait for and
 * no status to poll without a bank feed, which needs a corporate account and an
 * agreement that does not exist yet.
 *
 * So: the QR is generated here and is completely real — a bank app will scan it
 * and pay the right amount to the right account with the right reference. What
 * is not automated is confirmation. An admin matches the reference against a
 * statement and marks it received, and every confirmation records who said so.
 *
 * The alternative — marking a payment "paid" the moment the group taps a
 * button — would put unverified money into the receipt path, and the receipt
 * rule (ARCHITECTURE §6) exists precisely to stop numbers nobody checked
 * reaching a group.
 */
export const paymentRoutes = new Hono();

const PAYMENT_PATHS = [
  "/requests/:id/paynow",
  "/requests/:id/collect-per-member",
  "/requests/:id/paid",
  "/requests/:id/payments",
  "/admin/payments",
  "/admin/payments/*",
] as const;
for (const path of PAYMENT_PATHS) paymentRoutes.use(path, requireAuth);

/** Who the money goes to. A UEN once there is a company; a mobile before that. */
function payee(): { proxy: PayNowProxy; name: string } | null {
  const uen = process.env.PAYNOW_UEN?.trim();
  if (uen) return { proxy: { kind: "uen", value: uen }, name: process.env.PAYNOW_NAME ?? "WIBEZ" };

  const mobile = process.env.PAYNOW_MOBILE?.trim();
  if (mobile) return { proxy: { kind: "mobile", value: mobile }, name: process.env.PAYNOW_NAME ?? "WIBEZ" };

  return null;
}

/**
 * The QR for an accepted quote — one payer for the whole thing.
 *
 * Still the default, and still the cheap path: one payment to reconcile against
 * one line on a statement. What used to be recorded here as deferred now exists
 * in two forms beside it (DECISIONS.md, 2026-09-25):
 *
 *   - a group ledger, where one member pays this QR and the rest settle up with
 *     them directly — `routes/expenses.ts`. WIBEZ takes no custody and there is
 *     nothing extra to reconcile.
 *   - per-member collection, below, where each member pays WIBEZ their own
 *     share. That is genuinely n reconciliations rather than one, which is why
 *     it is opt-in per request and never the default.
 */
paymentRoutes.get("/requests/:id/paynow", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const selectedId = c.req.query("payment_id");
  if (selectedId && !z.string().uuid().safeParse(selectedId).success) throw badRequest("invalid_id", "Choose a payment");
  return sql.begin(async tx => {
    const [request] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    if (!request) throw notFound("request_not_found", "No such request");
    const [member] = await tx`SELECT m.user_id FROM group_members m JOIN users u ON u.id=m.user_id JOIN groups g ON g.id=m.group_id WHERE m.group_id=${request.group_id} AND m.user_id=${actor.id} AND m.left_at IS NULL AND u.deleted_at IS NULL AND g.archived_at IS NULL FOR SHARE OF m,u,g`;
    if (!member) throw forbidden("not_a_member", "Only active group members can pay");
    if (['cancelled','expired','declined'].includes(String(request.status))) throw conflict("plan_not_payable", "This plan is no longer payable");
    const [quote] = await tx`SELECT * FROM quotes WHERE request_id=${id}::uuid AND status='accepted' ORDER BY created_at DESC LIMIT 1`;
    if (!quote) throw badRequest("no_accepted_quote", "Accept the quote before paying for it");
    const { outstanding, extrasOnly } = await amountOutstanding(tx, id, Number(quote.total_cents));
    if (!extrasOnly && new Date(String(quote.expires_at)).getTime()<=Date.now()) throw conflict("quote_expired", "This quote has expired");
    // An extra cost agreed after the quote was paid is one transfer, however the quote was collected.
    const [collecting] = await tx`SELECT 1 FROM expenses WHERE request_id=${id}::uuid AND collected_by='wibez' AND voided_at IS NULL`;
    if (collecting && !selectedId && !extrasOnly) throw conflict("per_member_collection", "Choose your individual payment for this plan");
    // The open payment if there is one, otherwise the newest finished one.
    const [found] = await tx`SELECT * FROM payments WHERE request_id=${id}::uuid AND kind='activity' AND status<>'cancelled'
      AND ((${selectedId ?? null}::uuid IS NOT NULL AND id=${selectedId ?? null}::uuid AND (collection_mode='single' OR user_id=${actor.id}))
        OR (${selectedId ?? null}::uuid IS NULL AND collection_mode='single'))
      ORDER BY (status IN('pending','authorized')) DESC, created_at DESC LIMIT 1 FOR UPDATE`;
    if (selectedId && !found) throw notFound("payment_not_found", "No payment of yours for this plan");
    let existing: typeof found | undefined = found;
    let followUp = false;
    // A finished row, however it was paid, does not stand in the way of an extra cost.
    if (existing && extrasOnly && !selectedId && !["pending","authorized"].includes(String(existing.status))) existing = undefined;
    if (existing) {
      if (existing.rail === "card" || existing.stripe_ref) throw conflict("provider_managed_payment", "Continue this payment in secure checkout");
      const [active] = await tx`SELECT 1 FROM merchant_checkouts WHERE payment_id=${existing.id} AND status IN('creating','open','paid')`;
      if (active) throw conflict("checkout_in_progress", "Finish or cancel secure checkout before using a bank transfer");
      // A transfer that never arrived, or arrived short, leaves money to collect:
      // the finished row stays as the record and a new one asks for the rest.
      followUp = !selectedId && existing.collection_mode==='single' && ["captured","failed"].includes(String(existing.status)) && outstanding > 0;
      if (followUp) existing = undefined;
      else {
        if (!["pending","authorized"].includes(String(existing.status))) throw conflict("payment_terminal", "This payment has finished");
        // Instructions already issued for less than is now owed stand; the rest follows once they land.
        const partOfExtras = extrasOnly && Number(existing.amount_cents) < outstanding;
        if (existing.collection_mode==='single' && existing.amount_cents!==outstanding && !partOfExtras) throw conflict("payment_amount_changed", "The quote amount changed; ask support to reset payment");
      }
    }
    const to = payee();
    if (!to) throw badRequest("paynow_not_configured", "No manual PayNow account is set up yet");
    // References are unique, so a follow-up is keyed on its own row, not the plan.
    const nextId = crypto.randomUUID();
    const reference = existing?.reference ? String(existing.reference) : followUp || extrasOnly ? shareReference(nextId) : paymentReference(id,"activity");
    const amount = Number(existing?.amount_cents ?? outstanding);
    const payload = buildPayNowPayload({ proxy: to.proxy, amount_cents: amount, reference, merchant_name: to.name, ...(extrasOnly ? {} : { expires_at: new Date(String(quote.expires_at)) }) });
    const [payment] = existing
      ? await tx`UPDATE payments SET rail='paynow',qr_payload=${payload},reference=${reference} WHERE id=${existing.id} RETURNING *`
      : await tx`INSERT INTO payments(id,user_id,request_id,kind,rail,amount_cents,reference,qr_payload) VALUES(${nextId},${actor.id},${id}::uuid,'activity','paynow',${amount},${reference},${payload}) RETURNING *`;
    return ok(c,{payment_id:payment!.id,reference,qr_payload:payload,amount_cents:amount,per_head_cents:quote.per_head_cents,payee:to.name,status:payment!.status,confirmation:"manual",expires_at:extrasOnly?null:quote.expires_at});
  });
});

/**
 * Each of us pays our own share, straight to WIBEZ.
 *
 * Opt-in per request, because the cost is real and lands on a person: one QR is
 * one line to find on a bank statement, six QRs are six. ARCHITECTURE §7
 * recorded that cost as the reason to wait, and waiting was right — this exists
 * because the alternative for a group with no obvious payer is worse, not
 * because the cost went away.
 *
 * Shares are drawn up once, among the "in" voters who are still in the group.
 * Someone leaving later changes no share already issued.
 *
 * What it writes:
 *
 *   - one `collected_by = 'wibez'` expense, with no payer. Nobody in the group
 *     is out of pocket, so no debt between members arises and this expense
 *     stays out of the ledger entirely.
 *   - one `payments` row per share, each with its own reference derived from
 *     the payment id. `paymentReference` keys on the request, and
 *     `payments.reference` is uniquely indexed, so six members deriving it the
 *     old way would collide on insert.
 *
 * The split divides `quote.total_cents`, never `per_head_cents` — that column
 * is rounded up so the group never collects less than the bill, and multiplying
 * it back would collect more.
 */
paymentRoutes.post("/requests/:id/collect-per-member", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const parsed = z.object({provider:z.enum(["manual","stripe"]).default("manual")}).safeParse(await c.req.json().catch(()=>({})));
  if (!parsed.success) throw badRequest("invalid_body","Choose a payment provider");
  const hosted = parsed.data.provider === "stripe";
  if (hosted && (!stripeAvailable() || !process.env.PAYMENT_RETURN_URL)) throw conflict("payments_unavailable","Secure payments are not connected yet");

  const [request] = await sql`SELECT * FROM activity_requests WHERE id = ${id}::uuid`;
  if (!request) throw notFound("request_not_found", "No such request");
  await requireMember(request.group_id as string, actor);

  const [quote] = await sql`
    SELECT * FROM quotes WHERE request_id = ${id}::uuid AND status = 'accepted'
    ORDER BY created_at DESC LIMIT 1`;
  if (!quote) throw badRequest("no_accepted_quote", "Accept the quote before paying for it");

  const to = payee();
  if (!to && !hosted) {
    throw badRequest(
      "paynow_not_configured",
      "No PayNow account is set up yet, so there is nothing to pay into.",
    );
  }

  // Who is in, as a list rather than a count. This is the only place the
  // headcount stops being a number: `quotes.per_head_cents` divides by a figure
  // the admin may have overridden, which can match no set of people at all.
  const voters = await sql`
    SELECT v.user_id FROM request_votes v
    JOIN group_members m ON m.group_id = ${request.group_id} AND m.user_id = v.user_id AND m.left_at IS NULL
    WHERE v.request_id = ${id}::uuid AND v.vote = 'in' ORDER BY v.user_id`;
  const participants = voters.map((v) => v.user_id as string);
  if (participants.length === 0) {
    throw badRequest("nobody_confirmed", "Nobody has said they are coming yet");
  }

  const [already] = await sql`
    SELECT 1 FROM expenses
    WHERE request_id = ${id}::uuid AND collected_by = 'wibez' AND voided_at IS NULL`;
  if (already) {
    throw conflict("already_collecting", "This plan is already being paid for per member");
  }
  const [singlePayer] = await sql`
    SELECT 1 FROM payments
    WHERE request_id = ${id}::uuid AND kind = 'activity' AND rail = 'paynow'
      AND (reference IS NOT NULL OR status <> 'pending' OR EXISTS(SELECT 1 FROM merchant_checkouts mc WHERE mc.payment_id=payments.id AND mc.status IN('creating','open','paid')))`;
  if (singlePayer) {
    throw conflict(
      "already_paid",
      "Payment instructions already exist — keep this payment on its original collection path",
    );
  }

  const split = splitExpense({
    total_cents: quote.total_cents as number,
    input: { mode: "equal", participants },
  });
  if (!split.ok) throw badRequest(split.error, split.detail);

  const created = await sql.begin(async (tx) => {
    const [current] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    const [member] = await tx`SELECT m.user_id FROM group_members m JOIN users u ON u.id=m.user_id JOIN groups g ON g.id=m.group_id WHERE m.group_id=${current!.group_id} AND m.user_id=${actor.id} AND m.left_at IS NULL AND u.deleted_at IS NULL AND g.archived_at IS NULL FOR SHARE OF m,u,g`;
    if (!member) throw forbidden("not_a_member","Only active group members can start collection");
    if (['cancelled','expired','declined'].includes(String(current!.status))) throw conflict("plan_not_payable","This plan is no longer payable");
    const [currentQuote] = await tx`SELECT id FROM quotes WHERE id=${quote.id} AND status='accepted' AND expires_at>now()`;
    if (!currentQuote) throw conflict("quote_unavailable","A current accepted quote is required");
    const [collecting] = await tx`SELECT 1 FROM expenses WHERE request_id=${id}::uuid AND collected_by='wibez' AND voided_at IS NULL`;
    if (collecting) throw conflict("already_collecting", "This plan is already being paid for per member");
    const [started] = await tx`SELECT 1 FROM payments p WHERE request_id=${id}::uuid AND collection_mode='single' AND ((rail='paynow' AND reference IS NOT NULL) OR status<>'pending' OR EXISTS(SELECT 1 FROM merchant_checkouts mc WHERE mc.payment_id=p.id AND mc.status IN('creating','open','paid')))`;
    if (started) throw conflict("payment_in_progress", "A payment has already started for this plan");
    await tx`UPDATE payments SET status='cancelled' WHERE request_id=${id}::uuid AND collection_mode='single' AND status='pending'`;
    const [expense] = await tx`
      INSERT INTO expenses
        (group_id, request_id, collected_by, paid_by, created_by, description,
         total_cents, split_mode, split_input)
      VALUES (${request.group_id}, ${id}::uuid, 'wibez', NULL, ${actor.id},
              ${request.title}, ${quote.total_cents}, 'equal',
              ${JSON.stringify({ mode: "equal", participants })})
      RETURNING *`;
    const expenseId = expense!.id as string;

    const rows = [];
    for (const share of split.shares) {
      const [payment] = await tx`
        INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status, collection_mode)
        VALUES (${share.user_id}::uuid, ${id}::uuid, 'activity', ${hosted ? 'card' : 'paynow'}::payment_rail,
                ${share.amount_cents}, 'pending','per_member')
        RETURNING id`;
      const paymentId = payment!.id as string;
      const reference = shareReference(paymentId);
      const payload = hosted ? null : buildPayNowPayload({
        proxy: to!.proxy,
        amount_cents: share.amount_cents,
        reference,
        merchant_name: to!.name,
        expires_at: new Date(quote.expires_at as string),
      });
      await tx`
        UPDATE payments SET reference = ${reference}, qr_payload = ${payload}
        WHERE id = ${paymentId}`;
      await tx`
        INSERT INTO expense_shares (expense_id, user_id, amount_cents, payment_id)
        VALUES (${expenseId}, ${share.user_id}::uuid, ${share.amount_cents}, ${paymentId})`;

      rows.push({
        payment_id: paymentId, user_id: share.user_id,
        amount_cents: share.amount_cents, reference, qr_payload: payload,
      });
    }
    return { expense: expense!, rows };
  }).catch((err) => { throw toExpenseError(err); });

  return ok(c, {
    expense_id: created.expense.id,
    total_cents: quote.total_cents,
    payments: created.rows,
    payee: to?.name ?? "WIBEZ",
    confirmation: hosted ? "provider" : "manual",
    expires_at: quote.expires_at,
  }, 201);
});

/** The payer says they have sent it. A claim, recorded as a claim. */
paymentRoutes.post("/requests/:id/paid", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  return sql.begin(async tx => {
  const [request] = await tx`SELECT * FROM activity_requests WHERE id = ${id}::uuid FOR UPDATE`;
  if (!request) throw notFound("request_not_found", "No such request");
  const [member] = await tx`SELECT m.user_id FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=${request.group_id} AND m.user_id=${actor.id} AND m.left_at IS NULL AND u.deleted_at IS NULL FOR SHARE OF m,u`;
  if (!member) throw forbidden("not_a_member", "Only active group members can record a payment");

  const parsed = z.object({ note: z.string().max(200).optional(), payment_id: z.string().uuid().optional() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "note is optional");

  const [payment] = await tx`
    SELECT * FROM payments
    WHERE request_id = ${id}::uuid AND kind = 'activity' AND rail='paynow' AND status<>'cancelled'
      AND ((${parsed.data.payment_id ?? null}::uuid IS NOT NULL AND id=${parsed.data.payment_id ?? null}::uuid AND (collection_mode='single' OR user_id=${actor.id}))
        OR (${parsed.data.payment_id ?? null}::uuid IS NULL AND collection_mode='single'))
    ORDER BY (status IN('pending','authorized')) DESC, created_at DESC LIMIT 1 FOR UPDATE`;
  if (!payment) throw notFound("payment_not_found", "Generate the QR first");
  const [activeCheckout] = await tx`SELECT 1 FROM merchant_checkouts WHERE payment_id=${payment.id} AND status IN('creating','open','paid')`;
  if (activeCheckout) throw conflict("checkout_in_progress", "Finish or cancel card checkout before recording a bank transfer");
  if (payment.status === "captured") throw conflict("already_confirmed", "This is already paid");

  if (!["pending","authorized"].includes(String(payment.status))) throw conflict("payment_terminal", "This payment has finished");
  const [row] = await tx`
    UPDATE payments
    SET status = 'authorized', payer_note = ${parsed.data.note ?? null}, user_id = ${actor.id}
    WHERE id = ${payment.id} AND status IN ('pending','authorized')
    RETURNING id, status, reference`;

  return ok(c, {
    ...row!,
    /** The status the group sees is "waiting on us", never "done". */
    message: "Thanks. WIBEZ will check the account and confirm.",
  });
  });
});
/** What the console reconciles: everything claimed but not yet matched. */
paymentRoutes.get("/admin/payments", requireAdmin, async (c) => {
  const status = c.req.query("status") ?? "authorized";
  if (!["pending", "authorized", "captured", "failed", "refunded", "cancelled"].includes(status)) {
    throw badRequest("unknown_status", `Not a payment status: ${status}`);
  }

  const rows = await sql`
    SELECT p.id, p.reference, p.amount_cents, p.status, p.kind, p.rail,
           p.created_at, p.payer_note, p.confirmed_at,
           u.display_name AS payer_name,
           r.id AS request_id, r.title, r.activity_type, r.status AS request_status,
           g.name AS group_name,
           cu.display_name AS confirmed_by_name
    FROM payments p
    JOIN users u ON u.id = p.user_id
    JOIN activity_requests r ON r.id = p.request_id
    JOIN groups g ON g.id = r.group_id
    LEFT JOIN users cu ON cu.id = p.confirmed_by
    WHERE p.status = ${status}::payment_status
    ORDER BY r.id, p.created_at ASC`;

  return ok(c, rows);
});

/**
 * The same queue, grouped by request.
 *
 * Per-member collection turns one booking into six payment rows. Reconciling
 * those as six unrelated claims is how one gets missed; as one request with six
 * references and a running total against the quote, a gap is visible. The flat
 * list above stays as it is — the console's existing screen reads it.
 */
paymentRoutes.get("/admin/payments/by-request", requireAdmin, async (c) => {
  const status = c.req.query("status") ?? "authorized";
  if (!["pending", "authorized", "captured", "failed", "refunded", "cancelled"].includes(status)) {
    throw badRequest("unknown_status", `Not a payment status: ${status}`);
  }

  const rows = await sql`
    SELECT r.id AS request_id, r.title, r.activity_type, g.name AS group_name,
           r.status AS request_status,
           (SELECT coalesce(sum(c.amount_cents), 0)::int FROM payments c
             WHERE c.request_id = r.id AND c.kind = 'activity' AND c.status IN ('captured', 'refunded')) AS captured_cents,
           count(*)::int AS payment_count,
           SUM(p.amount_cents)::int AS collected_cents,
           -- What is due: the accepted quote and any accepted extra costs.
           plan_amount_due(r.id)::int AS quote_total_cents,
           json_agg(json_build_object(
             'id', p.id, 'reference', p.reference, 'amount_cents', p.amount_cents,
             'payer_name', u.display_name, 'payer_note', p.payer_note,
             'rail', p.rail, 'kind', p.kind, 'status', p.status,
             'created_at', p.created_at
           ) ORDER BY p.created_at) AS payments
    FROM payments p
    JOIN users u ON u.id = p.user_id
    JOIN activity_requests r ON r.id = p.request_id
    JOIN groups g ON g.id = r.group_id
    WHERE p.status = ${status}::payment_status
    GROUP BY r.id, r.title, r.activity_type, r.status, g.name
    ORDER BY min(p.created_at) ASC`;

  return ok(c, rows);
});

/**
 * An admin has matched the reference against the account.
 *
 * This is the only thing that turns a claim into money the product believes in,
 * and it records who believed it.
 */
paymentRoutes.post("/admin/payments/:id/confirm", requireAdmin, async (c) => {
  const actor = c.get("actor");
  const parsed = z.object({
    received: z.boolean().default(true),
    /** Set when the amount that landed is not the amount asked for. */
    amount_cents: z.number().int().nonnegative().max(2_147_483_647).optional(),
    note: z.string().max(500).optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "received is a boolean and the amount is whole cents");
  if (parsed.data.received && parsed.data.amount_cents === 0) {
    throw badRequest("invalid_amount", "A received payment must be more than zero");
  }

  const done = await sql.begin(async tx => {
  const [lookup] = await tx`SELECT request_id FROM payments WHERE id=${c.req.param("id")}::uuid`;
  if (!lookup) throw notFound("payment_not_found", "No such payment");
  const [plan] = await tx`SELECT id, status, title, organiser_id, created_by FROM activity_requests WHERE id=${lookup.request_id} FOR UPDATE`;
  const checkouts = await tx`SELECT status FROM merchant_checkouts WHERE payment_id=${c.req.param("id")}::uuid FOR UPDATE`;
  const [payment] = await tx`SELECT * FROM payments WHERE id = ${c.req.param("id")}::uuid FOR UPDATE`;
  if (!payment) throw notFound("payment_not_found", "No such payment");
  if (payment.status === "captured" || payment.status === "refunded") {
    throw conflict("already_confirmed", "This payment is already confirmed");
  }

  const activeCheckout = checkouts.some(row => ["creating","open","paid"].includes(String(row.status)));
  if (activeCheckout || payment.rail === "card") throw conflict("provider_managed_payment", "This payment is managed by card checkout");
  const [row] = await tx`
    UPDATE payments
    SET status = ${parsed.data.received ? "captured" : "failed"}::payment_status,
        amount_cents = ${parsed.data.amount_cents ?? payment.amount_cents},
        captured_at = ${parsed.data.received ? new Date().toISOString() : null},
        confirmed_by = ${actor.id},
        confirmed_at = NOW(),
        payer_note = ${parsed.data.note ?? payment.payer_note}
    WHERE id = ${payment.id}
    RETURNING *`;
  return { row: row!, plan: plan! };
  });

  const { row, plan } = done;
  // Money can land after a plan closed. It is recorded, because it arrived, and
  // Postgres adds a pending refund for it (0045). Sending it is still manual.
  const closed = planStage({ status: plan.status as string }) === "cancelled";
  if (parsed.data.received) {
    // The record is already committed; a failed notification must not report it as failed.
    await notifyPaymentReceived({
      id: row.id as string, payerId: row.user_id as string,
      organiserId: (plan.organiser_id ?? plan.created_by) as string,
      requestId: plan.id as string, title: plan.title as string, closed,
    }).catch(() => console.error("[payments] receipt notification failed"));
  }
  return ok(c, { ...row, refund_required: parsed.data.received && closed });
});
/** What a group is shown about money on their own request. */
paymentRoutes.get("/requests/:id/payments", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const [request] = await sql`SELECT group_id FROM activity_requests WHERE id = ${id}::uuid`;
  if (!request) throw notFound("request_not_found", "No such request");
  await requireMember(request.group_id as string, actor);

  const rows = await sql`
    SELECT p.id, p.kind, p.rail, p.amount_cents, p.status, p.reference,p.user_id,p.collection_mode,
           p.created_at, p.captured_at, u.display_name AS payer_name,
           (SELECT mc.status FROM merchant_checkouts mc WHERE mc.payment_id=p.id ORDER BY mc.created_at DESC LIMIT 1) AS checkout_status,
           (SELECT mc.id FROM merchant_checkouts mc WHERE mc.payment_id=p.id AND mc.user_id=${actor.id} ORDER BY mc.created_at DESC LIMIT 1) AS checkout_id
    FROM payments p JOIN users u ON u.id = p.user_id
    WHERE p.request_id = ${id}::uuid ORDER BY p.created_at`;
  return ok(c, rows);
});
