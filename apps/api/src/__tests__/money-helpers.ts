import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

/**
 * A group with one admin and plans taken to Finalised or Booked, for the refund
 * tests. Every plan has a fresh organiser (the daily quote limit) and a quote of
 * 8400 venue cents plus 200 a head, plus any deposit.
 */
export async function moneyFixture(label: string) {
  process.env.PAYNOW_MOBILE = "91234567";
  process.env.PAYNOW_NAME = "WIBEZ";
  const created: string[] = [];
  const user = async (opts?: { role: "admin" }) => {
    const id = await makeUser(opts);
    created.push(id);
    return id;
  };
  const admin = await user({ role: "admin" });
  const owner = await user();
  const member = await user();
  const bystander = await user();
  const outsider = await user();
  const group = await post(owner, "/groups", { name: `${label} group` });
  const groupId = group.body.data.id as string;
  // Added directly: an invite link runs out after 20 uses.
  const join = async (id: string) => { await sql`INSERT INTO group_members (group_id, user_id) VALUES (${groupId}::uuid, ${id}::uuid)`; return id; };
  await join(member);
  await join(bystander);
  const hall = `${label} hall`;
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES (${hall}, '1 Test Road', 'badminton', TRUE) ON CONFLICT DO NOTHING`;

  async function accepted({ headcount = 2, deposit = 0, voters = [member] as string[] } = {}) {
    const organiser = await join(await user());
    const r = await post(organiser, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: `${label} outing`,
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: headcount, budget_per_head_cents: 9000, venue_preference: hall,
    });
    const id = r.body.data.id as string;
    for (const voter of [organiser, ...voters]) await put(voter, `/requests/${id}/vote`, { vote: "in" });
    await post(organiser, `/requests/${id}/decide`, { window_index: 0, headcount });
    await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
    const quoted = await quotePlan(organiser, admin, id, {
      line_items: [{ label: "Two courts", qty: 2, unit_cents: 4200 }],
      ...(deposit ? { deposit_per_head_cents: deposit } : {}),
    });
    if (quoted.status !== 201) throw new Error(`quote failed: ${JSON.stringify(quoted.body)}`);
    await post(organiser, `/requests/${id}/accept-quote`);
    return { id, organiser, total: quoted.body.data.total_cents as number };
  }

  const confirm = (payment: string, body: Record<string, unknown> = {}) => post(admin, `/admin/payments/${payment}/confirm`, body);
  /** One PayNow transfer: QR, claim, admin capture. Returns the payment id. */
  async function pay(id: string, amount_cents?: number, payer = member) {
    const qr = await get(payer, `/requests/${id}/paynow`);
    if (qr.status !== 200) throw new Error(`paynow failed: ${JSON.stringify(qr.body)}`);
    const payment = qr.body.data.payment_id as string;
    await post(payer, `/requests/${id}/paid`, {});
    await confirm(payment, amount_cents === undefined ? {} : { amount_cents });
    return payment;
  }
  const book = (id: string) => post(admin, `/admin/requests/${id}/book`, { vendor: "Test vendor" });
  async function booked(opts: Parameters<typeof accepted>[0] = {}) {
    const plan = await accepted(opts);
    const payment = await pay(plan.id);
    const done = await book(plan.id);
    if (done.status !== 201) throw new Error(`booking failed: ${JSON.stringify(done.body)}`);
    return { ...plan, payment };
  }
  /** Per-member collection, every share captured. */
  async function collect(id: string, starter: string) {
    const made = await post(starter, `/requests/${id}/collect-per-member`, {});
    if (made.status !== 201) throw new Error(`collect failed: ${JSON.stringify(made.body)}`);
    const rows = made.body.data.payments as { payment_id: string; user_id: string; amount_cents: number }[];
    for (const row of rows) await confirm(row.payment_id);
    return rows;
  }
  const refunds = (requestId: string) => sql<{ id: string; payment_id: string; amount_cents: number; status: string; reason: string }[]>`
    SELECT id, payment_id, amount_cents, status, reason FROM refunds WHERE request_id=${requestId}::uuid ORDER BY created_at, id`;
  const total = (rows: readonly { amount_cents: number; status: string }[]) =>
    rows.filter((r) => r.status !== "cancelled").reduce((sum, r) => sum + r.amount_cents, 0);

  async function cleanup() {
    delete process.env.PAYNOW_MOBILE;
    delete process.env.PAYNOW_NAME;
    await sql`DELETE FROM venues WHERE name = ${hall} AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.venue_id = venues.id)`;
    await cleanupUsers(created);
  }

  return { admin, owner, member, bystander, outsider, groupId, user, join, accepted, booked, pay, confirm, book, collect, refunds, total, cleanup };
}

export type MoneyFixture = Awaited<ReturnType<typeof moneyFixture>>;
