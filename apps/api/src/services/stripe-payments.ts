import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError, badRequest, forbidden } from "../http";
import { sql } from "../db";

export function stripeAvailable() { return !!process.env.STRIPE_SECRET_KEY?.trim() && !process.env.STRIPE_SECRET_KEY.includes("...") && !!process.env.STRIPE_WEBHOOK_SECRET?.trim() && !process.env.STRIPE_WEBHOOK_SECRET.includes("..."); }
export function checkoutReturnUrl() {
  const raw = process.env.PAYMENT_RETURN_URL;
  if (!raw) throw new HttpError(503, "payments_unavailable", "Card payments are not configured yet");
  const url = new URL(raw);
  if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.hostname === "localhost")) throw new HttpError(503, "payments_unavailable", "Card payment return address is unavailable");
  return url.toString();
}
export async function stripeRequest<T = Record<string, unknown>>(path: string, method = "GET", fields?: Record<string, string>, key?: string): Promise<T> {
  if (!stripeAvailable()) throw new HttpError(503, "payments_unavailable", "Card payments are not connected yet");
  let response: Response;
  try {
    response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method, headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, "Stripe-Version": "2024-06-20", ...(fields ? { "Content-Type": "application/x-www-form-urlencoded" } : {}), ...(key ? { "Idempotency-Key": key } : {}) },
      body: fields ? new URLSearchParams(fields) : undefined, signal: AbortSignal.timeout(15000),
    });
  } catch { throw new HttpError(503, "payment_provider_unavailable", "The payment provider is unavailable; try again"); }
  const result = await response.json() as T;
  if (!response.ok) throw new HttpError(502, "payment_provider_error", "The payment provider could not complete this request");
  return result;
}
export async function paymentCustomer(userId: string, create = false): Promise<string | null> {
  const [saved] = await sql`SELECT stripe_customer_id FROM payment_customers WHERE user_id=${userId}`;
  if (saved) return String(saved.stripe_customer_id);
  if (!create) return null;
  return sql.begin(async tx => {
    const [user] = await tx`SELECT id FROM users WHERE id=${userId} AND deleted_at IS NULL FOR SHARE`;
    if (!user) throw forbidden("account_unavailable", "This account is unavailable");
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`stripe-customer:${userId}`},0))`;
    const [existing] = await tx`SELECT stripe_customer_id FROM payment_customers WHERE user_id=${userId}`;
    if (existing) return String(existing.stripe_customer_id);
    const customer = await stripeRequest<{ id: string }>("customers", "POST", { "metadata[wibez_user_id]": userId }, `customer:${userId}`);
    await tx`INSERT INTO payment_customers(user_id,stripe_customer_id) VALUES(${userId},${customer.id})`;
    return customer.id;
  });
}
export async function ownCard(userId: string, methodId: string) {
  if (!/^pm_[A-Za-z0-9]+$/.test(methodId)) throw badRequest("invalid_card", "Choose a saved card");
  const customer = await paymentCustomer(userId);
  if (!customer) throw forbidden("card_not_owned", "This card does not belong to you");
  const method = await stripeRequest<{ id: string; customer: string | null; type: string }>(`payment_methods/${methodId}`);
  if (method.customer !== customer || method.type !== "card") throw forbidden("card_not_owned", "This card does not belong to you");
  return customer;
}
/** Verify the untouched request body and reject replay outside Stripe's five-minute tolerance. */
export function verifyStripeEvent(body: string, signature: string | undefined, secret = process.env.STRIPE_WEBHOOK_SECRET, now = Date.now()) {
  if (!secret || !signature) throw badRequest("invalid_signature", "Invalid payment signature");
  const fields = signature.split(",").map(part => part.split("="));
  const timestamp = fields.find(([key]) => key === "t")?.[1] ?? "";
  if (!/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300) throw badRequest("invalid_signature", "Invalid payment signature");
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest();
  const valid = fields.some(([key, value]) => key === "v1" && /^[0-9a-f]{64}$/i.test(value ?? "") && timingSafeEqual(expected, Buffer.from(value!, "hex")));
  if (!valid) throw badRequest("invalid_signature", "Invalid payment signature");
  try { return JSON.parse(body) as { id: string; type: string; data: { object: Record<string, unknown> } }; }
  catch { throw badRequest("invalid_event", "Invalid payment event"); }
}
