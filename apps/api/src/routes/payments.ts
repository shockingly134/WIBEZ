import { Hono } from "hono";
import { z } from "zod";
import { buildPayNowPayload, paymentReference, type PayNowProxy } from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAdmin, requireAuth } from "../middleware/auth";
import { requireMember } from "../services/groups";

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
 * The QR for an accepted quote.
 *
 * One payer per request in v0.1 (PRODUCT §7) — per-member splitting is deferred
 * until one-payer is shown to be a real problem, and splitting a PayNow push
 * across six people is six reconciliations rather than one.
 */
paymentRoutes.get("/requests/:id/paynow", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  const [request] = await sql`SELECT * FROM activity_requests WHERE id = ${id}::uuid`;
  if (!request) throw notFound("request_not_found", "No such request");
  await requireMember(request.group_id as string, actor);

  const [quote] = await sql`
    SELECT * FROM quotes WHERE request_id = ${id}::uuid AND status = 'accepted'
    ORDER BY created_at DESC LIMIT 1`;
  if (!quote) {
    throw badRequest("no_accepted_quote", "Accept the quote before paying for it");
  }

  const to = payee();
  if (!to) {
    throw badRequest(
      "paynow_not_configured",
      "No PayNow account is set up yet, so there is nothing to pay into.",
    );
  }

  const reference = paymentReference(id, "activity");

  // One payment row per request, reused so a reopened screen shows the same
  // reference the admin is already reconciling against.
  const [existing] = await sql`
    SELECT * FROM payments
    WHERE request_id = ${id}::uuid AND kind = 'activity' AND rail = 'paynow'`;

  const payload = buildPayNowPayload({
    proxy: to.proxy,
    amount_cents: quote.total_cents as number,
    reference,
    merchant_name: to.name,
    expires_at: new Date(quote.expires_at as string),
  });

  const payment = existing
    ? (await sql`
        UPDATE payments SET qr_payload = ${payload}, reference = ${reference}
        WHERE id = ${existing.id} RETURNING *`)[0]!
    : (await sql`
        INSERT INTO payments (user_id, request_id, kind, rail, amount_cents,
                              status, reference, qr_payload)
        VALUES (${actor.id}, ${id}::uuid, 'activity', 'paynow',
                ${quote.total_cents}, 'pending', ${reference}, ${payload})
        RETURNING *`)[0]!;

  return ok(c, {
    payment_id: payment.id,
    reference,
    qr_payload: payload,
    amount_cents: quote.total_cents,
    per_head_cents: quote.per_head_cents,
    payee: to.name,
    status: payment.status,
    /**
     * Said plainly to the group rather than implied: a scanned QR is not a
     * confirmed payment, and pretending otherwise is how a booking gets made
     * against money that never arrived.
     */
    confirmation: "manual",
    expires_at: quote.expires_at,
  });
});

/** The payer says they have sent it. A claim, recorded as a claim. */
paymentRoutes.post("/requests/:id/paid", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  const [request] = await sql`SELECT group_id FROM activity_requests WHERE id = ${id}::uuid`;
  if (!request) throw notFound("request_not_found", "No such request");
  await requireMember(request.group_id as string, actor);

  const parsed = z.object({ note: z.string().max(200).optional() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "note is optional");

  const [payment] = await sql`
    SELECT * FROM payments
    WHERE request_id = ${id}::uuid AND kind = 'activity' AND rail = 'paynow'`;
  if (!payment) throw notFound("payment_not_found", "Generate the QR first");
  if (payment.status === "captured") throw conflict("already_confirmed", "This is already paid");

  const [row] = await sql`
    UPDATE payments
    SET status = 'authorized', payer_note = ${parsed.data.note ?? null}, user_id = ${actor.id}
    WHERE id = ${payment.id}
    RETURNING id, status, reference`;

  return ok(c, {
    ...row!,
    /** The status the group sees is "waiting on us", never "done". */
    message: "Thanks — we'll confirm it against the account and book it in.",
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
    ORDER BY p.created_at ASC`;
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
    amount_cents: z.number().int().nonnegative().optional(),
    note: z.string().max(500).optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "received is a boolean");

  const [payment] = await sql`SELECT * FROM payments WHERE id = ${c.req.param("id")}::uuid`;
  if (!payment) throw notFound("payment_not_found", "No such payment");
  if (payment.status === "captured") {
    throw conflict("already_confirmed", "This payment is already confirmed");
  }

  const [row] = await sql`
    UPDATE payments
    SET status = ${parsed.data.received ? "captured" : "failed"}::payment_status,
        amount_cents = ${parsed.data.amount_cents ?? payment.amount_cents},
        captured_at = ${parsed.data.received ? new Date().toISOString() : null},
        confirmed_by = ${actor.id},
        confirmed_at = NOW(),
        payer_note = ${parsed.data.note ?? payment.payer_note}
    WHERE id = ${payment.id}
    RETURNING *`;
  return ok(c, row!);
});

/** What a group is shown about money on their own request. */
paymentRoutes.get("/requests/:id/payments", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const [request] = await sql`SELECT group_id FROM activity_requests WHERE id = ${id}::uuid`;
  if (!request) throw notFound("request_not_found", "No such request");
  await requireMember(request.group_id as string, actor);

  const rows = await sql`
    SELECT p.id, p.kind, p.rail, p.amount_cents, p.status, p.reference,
           p.created_at, p.captured_at, u.display_name AS payer_name
    FROM payments p JOIN users u ON u.id = p.user_id
    WHERE p.request_id = ${id}::uuid ORDER BY p.created_at`;
  return ok(c, rows);
});
