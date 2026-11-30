import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { requireMember } from "../services/groups";
import { checkoutReturnUrl, ownCard, paymentCustomer, stripeAvailable, stripeRequest, verifyStripeEvent } from "../services/stripe-payments";

export const stripeWebhookRoutes = new Hono();
export const paymentMethodRoutes = new Hono();
for (const path of ["/wallet/payment-methods", "/wallet/payment-methods/*", "/requests/:id/checkout", "/requests/:id/checkout/:checkoutId/cancel"]) paymentMethodRoutes.use(path, requireAuth);

paymentMethodRoutes.get("/wallet/payment-methods", async c => {
  c.header("Cache-Control", "private, no-store");
  if (!stripeAvailable() || !process.env.PAYMENT_RETURN_URL) return ok(c, { available: false, cards: [] });
  const customerId = await paymentCustomer(c.get("actor").id);
  if (!customerId) return ok(c, { available: true, cards: [] });
  const customer = await stripeRequest<{ invoice_settings: { default_payment_method: string | null } }>(`customers/${customerId}`);
  const methods = await stripeRequest<{ data: { id: string; card: { brand: string; last4: string; exp_month: number; exp_year: number } }[] }>(`payment_methods?customer=${encodeURIComponent(customerId)}&type=card&limit=100`);
  return ok(c, { available: true, cards: methods.data.map(method => ({ id: method.id, brand:method.card.brand,last4:method.card.last4,exp_month:method.card.exp_month,exp_year:method.card.exp_year, is_default: customer.invoice_settings.default_payment_method === method.id })) });
});
paymentMethodRoutes.post("/wallet/payment-methods/setup", async c => {
  const returnUrl = checkoutReturnUrl();
  const customer = await paymentCustomer(c.get("actor").id, true);
  const session = await stripeRequest<{ url: string }>("checkout/sessions", "POST", { mode: "setup", customer: customer!, "payment_method_types[0]": "card", success_url: returnUrl, cancel_url: returnUrl });
  return ok(c, { url: session.url });
});
paymentMethodRoutes.post("/wallet/payment-methods/:id/default", async c => {
  const customer = await ownCard(c.get("actor").id, c.req.param("id"));
  await stripeRequest(`customers/${customer}`, "POST", { "invoice_settings[default_payment_method]": c.req.param("id") });
  return ok(c, { saved: true });
});
paymentMethodRoutes.delete("/wallet/payment-methods/:id", async c => {
  const customer = await ownCard(c.get("actor").id, c.req.param("id"));
  const details = await stripeRequest<{ invoice_settings: { default_payment_method: string | null } }>(`customers/${customer}`);
  if (details.invoice_settings.default_payment_method === c.req.param("id")) await stripeRequest(`customers/${customer}`, "POST", { "invoice_settings[default_payment_method]": "" });
  await stripeRequest(`payment_methods/${c.req.param("id")}/detach`, "POST", {});
  return ok(c, { deleted: true });
});

paymentMethodRoutes.post("/requests/:id/checkout", async c => {
  const parsed = z.object({ idempotency_key: z.string().min(8).max(100), payment_id: z.string().uuid().optional() }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "A payment retry key is required");
  const body = parsed.data;
  const actor = c.get("actor");
  const requestId = c.req.param("id");
  const configuredReturn = checkoutReturnUrl();
  const returnUrl = new URL("/requests/pay",configuredReturn);
  returnUrl.searchParams.set("id",requestId);
  const cancelUrl = new URL(returnUrl);
  cancelUrl.searchParams.set("checkout","cancelled");
  const [request] = await sql`SELECT * FROM activity_requests WHERE id=${requestId}::uuid`;
  if (!request) throw notFound("request_not_found", "No such plan");
  await requireMember(String(request.group_id), actor);
  const customer = await paymentCustomer(actor.id, true);
  const checkout = await sql.begin(async tx => {
    const [lockedRequest] = await tx`SELECT * FROM activity_requests WHERE id=${requestId}::uuid FOR UPDATE`;
    if (!lockedRequest) throw notFound("request_not_found", "No such plan");
    const [member] = await tx`SELECT m.user_id FROM group_members m JOIN users u ON u.id=m.user_id JOIN groups g ON g.id=m.group_id WHERE m.group_id=${lockedRequest.group_id} AND m.user_id=${actor.id} AND m.left_at IS NULL AND u.deleted_at IS NULL AND g.archived_at IS NULL FOR SHARE OF m,u,g`;
    if (!member) throw forbidden("not_a_member", "Only active members of this group can pay");
    if (['cancelled','expired','declined'].includes(String(lockedRequest.status))) throw conflict("plan_not_payable", "This plan is no longer payable");
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`checkout-key:${actor.id}:${body.idempotency_key}`},0))`;
    const [prior] = await tx`SELECT mc.*,p.request_id FROM merchant_checkouts mc JOIN payments p ON p.id=mc.payment_id WHERE mc.user_id=${actor.id} AND mc.idempotency_key=${body.idempotency_key}`;
    if (prior) {
      if (prior.request_id !== requestId || (body.payment_id && prior.payment_id !== body.payment_id)) throw conflict("idempotency_conflict", "This retry key belongs to another payment");
      if (prior.status === "expired" || prior.status === "failed" || prior.status === "paid") throw conflict("checkout_terminal", "This checkout has finished; reload the payment");
      return prior;
    }
    const [quote] = await tx`SELECT * FROM quotes WHERE request_id=${requestId}::uuid AND status='accepted' ORDER BY created_at DESC LIMIT 1`;
    if (!quote || new Date(String(quote.expires_at)).getTime() <= Date.now()) throw conflict("quote_unavailable", "A current accepted quote is required");

    const [perMember] = await tx`SELECT 1 FROM expenses WHERE request_id=${requestId}::uuid AND collected_by='wibez' AND voided_at IS NULL`;
    if (perMember && !body.payment_id) throw conflict("per_member_collection", "Choose your individual payment for this plan");
    let payment;
    if (body.payment_id) {
      [payment] = await tx`SELECT p.* FROM payments p WHERE p.id=${body.payment_id} AND p.request_id=${requestId}::uuid AND (p.collection_mode='single' OR (p.user_id=${actor.id} AND p.collection_mode='per_member' AND EXISTS(SELECT 1 FROM expense_shares es WHERE es.payment_id=p.id))) FOR UPDATE OF p`;
      if (!payment) throw forbidden("payment_not_owned", "Choose your own payment for this plan");
    } else {
      [payment] = await tx`SELECT * FROM payments WHERE request_id=${requestId}::uuid AND kind='activity' AND collection_mode='single' AND status NOT IN('cancelled','failed','refunded') ORDER BY created_at LIMIT 1 FOR UPDATE`;
      if (!payment) [payment] = await tx`INSERT INTO payments(user_id,request_id,kind,rail,amount_cents) VALUES(${actor.id},${requestId}::uuid,'activity','card',${quote.total_cents}) RETURNING *`;
    }
    if (payment!.rail === "paynow" && !payment!.stripe_ref) throw conflict("manual_payment", "This payment already has bank transfer instructions; continue with manual reconciliation");
    if (payment!.status !== "pending") throw conflict("payment_in_progress", "This payment was already sent or received");
    if (payment!.collection_mode === "single" && payment!.amount_cents !== quote.total_cents) throw conflict("payment_amount_changed", "The quote amount changed; ask support to reset payment");
    const [active] = await tx`SELECT * FROM merchant_checkouts WHERE payment_id=${payment!.id} AND status IN('creating','open')`;
    if (active) {
      if (active.user_id !== actor.id) throw conflict("payment_in_progress", "Another member already opened checkout");
      return active;
    }
    const [created] = await tx`INSERT INTO merchant_checkouts(id,payment_id,user_id,quote_id,idempotency_key,amount_cents) VALUES(${crypto.randomUUID()},${payment!.id},${actor.id},${quote.id},${body.idempotency_key},${payment!.amount_cents}) RETURNING *`;
    return created!;
  });
  if (checkout.url) return ok(c, { url: checkout.url, payment_id: checkout.payment_id, checkout_id: checkout.id });
  // A network retry reuses Stripe's idempotency key and the immutable local amount.
  const session = await stripeRequest<{ id: string; url: string }>("checkout/sessions", "POST", {
    mode: "payment", customer: customer!, success_url: returnUrl.toString(), cancel_url: cancelUrl.toString(),
    "payment_method_types[0]": "card", "payment_method_types[1]": "paynow", "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "sgd",
    "line_items[0][price_data][unit_amount]": String(checkout.amount_cents), "line_items[0][price_data][product_data][name]": "WIBEZ activity payment",
    "metadata[checkout_id]": String(checkout.id), "client_reference_id": String(checkout.id),
  }, `checkout:${checkout.id}`);
  await sql`UPDATE merchant_checkouts SET stripe_session_id=${session.id},url=${session.url},status='open' WHERE id=${checkout.id} AND status='creating'`;
  return ok(c, { url: session.url, payment_id: checkout.payment_id, checkout_id: checkout.id });
});

paymentMethodRoutes.post("/requests/:id/checkout/:checkoutId/cancel", async c => {
  const actor = c.get("actor");
  await sql.begin(async tx => {
    const [request] = await tx`SELECT * FROM activity_requests WHERE id=${c.req.param("id")}::uuid FOR UPDATE`;
    if (!request) throw notFound("request_not_found", "No such plan");
    await requireMember(String(request.group_id), actor);
    const [checkout] = await tx`SELECT mc.* FROM merchant_checkouts mc JOIN payments p ON p.id=mc.payment_id WHERE mc.id=${c.req.param("checkoutId")}::uuid AND mc.user_id=${actor.id} AND p.request_id=${request.id} FOR UPDATE OF mc`;
    if (!checkout) throw notFound("checkout_not_found", "No checkout of yours for this plan");
    if (checkout.status === "paid") throw conflict("already_paid", "This checkout is already paid");
    if (checkout.status === "expired" || checkout.status === "failed") return;
    if (!checkout.stripe_session_id) throw conflict("checkout_starting", "Checkout is still starting; try again shortly");
    // Stripe refuses expiry if payment completed. Never mark locally cancelled before that acknowledgement.
    await stripeRequest(`checkout/sessions/${checkout.stripe_session_id}/expire`, "POST", {});
    await tx`UPDATE merchant_checkouts SET status='expired' WHERE id=${checkout.id} AND status<>'paid'`;
  });
  return ok(c, { cancelled: true });
});

stripeWebhookRoutes.post("/webhooks/stripe", async c => {
  const event = verifyStripeEvent(await c.req.text(), c.req.header("stripe-signature"));
  if (!event.id || !event.type || !event.data?.object) throw badRequest("invalid_event", "Invalid payment event");
  const [processed] = await sql`SELECT id FROM stripe_events WHERE id=${event.id}`;
  if (processed) return ok(c, {received:true});
  const session = event.data.object;
  const relevant = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired"].includes(event.type) && session.mode === "payment";
  const metadata = session.metadata as { checkout_id?: string } | undefined;
  let rail: "card" | "paynow" | undefined;
  if (relevant && session.payment_status === "paid") {
    if (typeof session.payment_intent !== "string" || !/^pi_[A-Za-z0-9]+$/.test(session.payment_intent)) throw badRequest("invalid_event", "Payment intent is missing");
    const intent = await stripeRequest<{ status: string; currency: string; amount_received: number; payment_method: { type: string } }>(`payment_intents/${session.payment_intent}?expand[]=payment_method`);
    if (intent.status !== "succeeded" || intent.currency !== "sgd" || intent.amount_received !== session.amount_total || !["card","paynow"].includes(intent.payment_method?.type)) throw badRequest("payment_mismatch", "The payment provider has not confirmed this amount");
    rail = intent.payment_method.type as "card" | "paynow";
  }
  await sql.begin(async tx => {
    const [inserted] = await tx`INSERT INTO stripe_events(id,type) VALUES(${event.id},${event.type}) ON CONFLICT DO NOTHING RETURNING id`;
    if (!inserted || !relevant || !metadata?.checkout_id || !z.string().uuid().safeParse(metadata.checkout_id).success) return;
    // Plan first, as everywhere that records money: a capture can add a refund on a closed plan.
    await tx`SELECT r.id FROM activity_requests r JOIN payments p ON p.request_id=r.id JOIN merchant_checkouts mc ON mc.payment_id=p.id
      WHERE mc.id=${metadata.checkout_id} FOR UPDATE OF r`;
    const [checkout] = await tx`SELECT * FROM merchant_checkouts WHERE id=${metadata.checkout_id} FOR UPDATE`;
    if (!checkout || (checkout.stripe_session_id && checkout.stripe_session_id !== session.id)) throw badRequest("checkout_mismatch", "Payment session does not match");
    if (checkout.status === "paid") return;
    const [customer] = await tx`SELECT stripe_customer_id FROM payment_customers WHERE user_id=${checkout.user_id}`;
    if (!customer || session.customer !== customer.stripe_customer_id) throw badRequest("checkout_customer_mismatch", "Payment customer does not match");
    if (session.currency !== "sgd" || session.amount_total !== checkout.amount_cents) throw badRequest("payment_amount_mismatch", "Payment amount does not match");
    if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      await tx`UPDATE merchant_checkouts SET status=${event.type.endsWith("expired") ? "expired" : "failed"} WHERE id=${checkout.id} AND status<>'paid'`;
    } else if (session.payment_status === "paid" && rail) {
      const [payment] = await tx`SELECT * FROM payments WHERE id=${checkout.payment_id} FOR UPDATE`;
      if (!payment || !['pending','authorized'].includes(String(payment.status))) throw conflict("payment_already_final", "This payment was already reconciled");
      await tx`UPDATE payments SET status='captured',rail=${rail}::payment_rail,stripe_ref=${String(session.payment_intent)},captured_at=now(),confirmed_at=now(),user_id=${checkout.user_id} WHERE id=${checkout.payment_id}`;
      await tx`UPDATE merchant_checkouts SET status='paid',stripe_session_id=${String(session.id)} WHERE id=${checkout.id}`;
    }
  });
  return ok(c, { received: true });
});
