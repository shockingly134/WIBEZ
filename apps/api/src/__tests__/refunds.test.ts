import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { get, post } from "./helpers";
import { moneyFixture, type MoneyFixture } from "./money-helpers";

/**
 * Refunds (docs/PLAN-LIFECYCLE.md, Money). Nothing here moves money: a refund
 * row says what the admin owes by hand, and records when they say they sent it.
 */
let f: MoneyFixture;
beforeAll(async () => { f = await moneyFixture("Refund"); });
afterAll(async () => { await f.cleanup(); await sql.end(); });

const send = (id: string, body: Record<string, unknown> = {}, as = f.admin) => post(as, `/admin/refunds/${id}/send`, body);
const cancelBooking = (id: string, venue_fee_cents: unknown, as = f.admin) =>
  post(as, `/admin/requests/${id}/cancel-booking`, { venue_fee_cents });
const status = async (id: string) => (await sql`SELECT status FROM activity_requests WHERE id=${id}::uuid`)[0]!.status;
const payment = async (id: string) => (await sql`SELECT status, amount_cents, refunded_at FROM payments WHERE id=${id}::uuid`)[0]!;
const pause = () => new Promise((resolve) => setTimeout(resolve, 150));

describe("closing a plan before it is booked", () => {
  it("makes one pending full refund for each captured payment", async () => {
    const { id, organiser } = await f.accepted();
    const first = await f.pay(id, 5000);
    const second = await f.pay(id);
    const done = await post(organiser, `/requests/${id}/cancel`);
    expect(done.status).toBe(200);
    expect(done.body.data.refunds).toHaveLength(2);
    const rows = await f.refunds(id);
    expect(rows.map((r) => [r.payment_id, r.amount_cents, r.status, r.reason]).sort()).toEqual([
      [first, 5000, "pending", "closed_before_booking"], [second, 3800, "pending", "closed_before_booking"],
    ].sort());
    // Pending is not sent: the payments are still money WIBEZ holds.
    expect((await payment(first)).status).toBe("captured");
  });

  it("does the same when the admin declines it", async () => {
    const { id } = await f.accepted();
    await f.pay(id);
    expect((await post(f.admin, `/admin/requests/${id}/transition`, { to: "declined", reason: "No courts" })).status).toBe(200);
    const rows = await f.refunds(id);
    expect(f.total(rows)).toBe(8800);
    expect(rows.every((r) => r.status === "pending")).toBe(true);
  });

  it("does it for a status change made straight in Postgres, too", async () => {
    const { id, organiser } = await f.accepted();
    await f.pay(id);
    await sql`SELECT transition_request(${id}::uuid, 'cancelled'::request_status, ${organiser}::uuid, NULL)`;
    expect(f.total(await f.refunds(id))).toBe(8800);
  });

  it("owes nothing for a QR or a claim that never arrived", async () => {
    const { id, organiser } = await f.accepted();
    await get(f.member, `/requests/${id}/paynow`);
    await post(f.member, `/requests/${id}/paid`, {});
    await post(organiser, `/requests/${id}/cancel`);
    expect(await f.refunds(id)).toHaveLength(0);
  });

  it("refunds money that lands after the plan closed, once", async () => {
    const { id, organiser } = await f.accepted();
    const qr = (await get(f.member, `/requests/${id}/paynow`)).body.data;
    await post(f.member, `/requests/${id}/paid`, {});
    await post(organiser, `/requests/${id}/cancel`);
    expect((await f.confirm(qr.payment_id, { amount_cents: 8000 })).body.data.refund_required).toBe(true);
    expect((await f.confirm(qr.payment_id)).body.error.code).toBe("already_confirmed");
    const rows = await f.refunds(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amount_cents: 8000, status: "pending", reason: "closed_before_booking" });
  });

  it("misses no money when the cancellation and the capture happen at the same moment", async () => {
    for (const first of ["cancel", "capture"] as const) {
      const { id, organiser } = await f.accepted();
      const qr = (await get(f.member, `/requests/${id}/paynow`)).body.data;
      const cancel = (hold: boolean) => sql.begin(async (tx) => {
        await tx`SELECT transition_request(${id}::uuid, 'cancelled'::request_status, ${organiser}::uuid, NULL)`;
        if (hold) await tx`SELECT pg_sleep(0.4)`;
      });
      const capture = (hold: boolean) => sql.begin(async (tx) => {
        await tx`UPDATE payments SET status='captured', captured_at=now() WHERE id=${qr.payment_id}::uuid`;
        if (hold) await tx`SELECT pg_sleep(0.4)`;
      });
      const leader = first === "cancel" ? cancel(true) : capture(true);
      await pause();
      await Promise.all([leader, first === "cancel" ? capture(false) : cancel(false)]);
      const rows = await f.refunds(id);
      expect(rows, `${first} first`).toHaveLength(1);
      expect(f.total(rows)).toBe(8800);
    }
  });
});

describe("the admin records what they sent", () => {
  async function owed() {
    const { id, organiser } = await f.accepted();
    const paid = await f.pay(id);
    await post(organiser, `/requests/${id}/cancel`);
    const [refund] = await f.refunds(id);
    return { id, organiser, paid, refund: refund! };
  }

  it("lists it, records it once, marks the payment refunded and tells the payer privately", async () => {
    const { id, paid, refund } = await owed();
    const pending = await get(f.admin, "/admin/refunds?status=pending");
    expect(pending.body.data.find((r: { id: string }) => r.id === refund.id)).toMatchObject({
      request_id: id, payment_id: paid, amount_cents: 8800, payment_amount_cents: 8800, title: "Refund outing",
    });
    expect((await get(f.admin, "/admin/refunds?status=refunded")).body.error.code).toBe("unknown_status");

    const done = await send(refund.id, { bank_reference: "BANK-1", note: "private admin note" });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: "sent", bank_reference: "BANK-1" });
    const [row] = await sql`SELECT approved_by, sent_at FROM refunds WHERE id=${refund.id}::uuid`;
    expect(row!.approved_by).toBe(f.admin);
    expect(row!.sent_at).toBeTruthy();
    expect(await payment(paid)).toMatchObject({ status: "refunded", amount_cents: 8800 });

    expect((await send(refund.id)).body.error.code).toBe("refund_not_editable");
    expect((await post(f.admin, `/admin/refunds/${refund.id}/cancel`, { note: "oops" })).body.error.code).toBe("refund_not_editable");
    expect((await f.confirm(paid)).body.error.code).toBe("already_confirmed");
    expect(f.total(await f.refunds(id))).toBe(8800);

    const mine = (await get(f.member, "/me/export")).body.data.refunds;
    expect(mine).toContainEqual(expect.objectContaining({ amount_cents: 8800, status: "sent" }));
    expect(JSON.stringify(mine)).not.toContain("private admin note");

    const notes = await sql`SELECT user_id, group_id, body FROM notifications WHERE dedupe_key=${`refund:${refund.id}:sent`}`;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ user_id: f.member, group_id: null });
    expect(notes[0]!.body).not.toContain("private");
  });

  it("records one of two clicks arriving together", async () => {
    const { refund } = await owed();
    const results = await Promise.all([send(refund.id), send(refund.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("can cancel a pending refund with a reason, and put it back once", async () => {
    const { id, paid, refund } = await owed();
    expect((await post(f.admin, `/admin/refunds/${refund.id}/cancel`, {})).status).toBe(400);
    expect((await post(f.admin, `/admin/refunds/${refund.id}/restore`)).body.error.code).toBe("refund_not_editable");
    expect((await post(f.admin, `/admin/refunds/${refund.id}/cancel`, { note: "Wrong row" })).status).toBe(200);
    expect(f.total(await f.refunds(id))).toBe(0);

    const both = await Promise.all([
      post(f.admin, `/admin/refunds/${refund.id}/restore`), post(f.admin, `/admin/refunds/${refund.id}/restore`),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const rows = await f.refunds(id);
    expect(rows).toHaveLength(2);
    expect(f.total(rows)).toBe(8800);
    expect(rows.find((r) => r.status === "pending")).toMatchObject({ payment_id: paid, reason: "closed_before_booking" });
  });

  it("Postgres never lets the refunds on a payment exceed it, even two at once", async () => {
    const { id, paid, refund } = await owed();
    const add = (amount: number, extra: { status?: string; hold?: boolean } = {}) => sql.begin(async (tx) => {
      await tx`INSERT INTO refunds(request_id,payment_id,amount_cents,reason,status)
        VALUES(${id}::uuid,${paid}::uuid,${amount},'closed_before_booking',${extra.status ?? "pending"})`;
      if (extra.hold) await tx`SELECT pg_sleep(0.4)`;
    });
    await expect(add(1)).rejects.toMatchObject({ code: "P0046" });
    await sql`UPDATE refunds SET status='cancelled' WHERE id=${refund.id}::uuid`;
    await expect(add(8801)).rejects.toMatchObject({ code: "P0046" });
    await expect(add(100, { status: "sent" })).rejects.toMatchObject({ code: "P0047" });
    await expect(add(0)).rejects.toThrow();

    const leader = add(5000, { hold: true });
    await pause();
    const second = add(5000);
    await expect(second).rejects.toMatchObject({ code: "P0046" });
    await leader;
    expect(f.total(await f.refunds(id))).toBe(5000);
  });

  it("freezes what a refund says, and the payment it came from", async () => {
    const { id, paid, refund } = await owed();
    await expect(sql`UPDATE refunds SET amount_cents=1 WHERE id=${refund.id}::uuid`).rejects.toMatchObject({ code: "P0047" });
    await expect(sql`UPDATE refunds SET status='cancelled', reason='deposit_returned' WHERE id=${refund.id}::uuid`).rejects.toMatchObject({ code: "P0047" });
    await expect(sql`UPDATE payments SET amount_cents=1 WHERE id=${paid}::uuid`).rejects.toMatchObject({ code: "P0046" });
    await expect(sql`UPDATE payments SET status='failed' WHERE id=${paid}::uuid`).rejects.toMatchObject({ code: "P0046" });
    // "refunded" only once the whole amount is recorded as sent.
    await expect(sql`UPDATE payments SET status='refunded' WHERE id=${paid}::uuid`).rejects.toMatchObject({ code: "P0046" });
    await send(refund.id);
    await expect(sql`UPDATE refunds SET status='pending' WHERE id=${refund.id}::uuid`).rejects.toMatchObject({ code: "P0047" });
    await expect(sql`UPDATE payments SET status='captured' WHERE id=${paid}::uuid`).rejects.toMatchObject({ code: "P0046" });
    expect(f.total(await f.refunds(id))).toBe(8800);
  });

  it("is shown to every member of the group, without the admin's notes", async () => {
    const { id } = await owed();
    const seen = (await get(f.bystander, `/requests/${id}`)).body.data;
    expect(seen.refunds).toEqual([{ amount_cents: 8800, status: "pending", reason: "closed_before_booking" }]);
    expect((await get(f.outsider, `/requests/${id}`)).status).toBe(403);
    const admin = (await get(f.admin, `/admin/requests/${id}`)).body.data;
    expect(admin.refunds).toHaveLength(1);
  });

  it("is for admins only", async () => {
    const { id, organiser, refund } = await owed();
    for (const user of [organiser, f.member, f.owner]) {
      expect((await get(user, "/admin/refunds")).status).toBe(403);
      expect((await get(user, "/admin/booked-attention")).status).toBe(403);
      expect((await send(refund.id, {}, user)).status).toBe(403);
      expect((await post(user, `/admin/refunds/${refund.id}/cancel`, { note: "no" })).status).toBe(403);
      expect((await post(user, `/admin/refunds/${refund.id}/restore`)).status).toBe(403);
      expect((await cancelBooking(id, 0, user)).status).toBe(403);
      expect((await post(user, `/admin/requests/${id}/deposit/settle`)).status).toBe(403);
      expect((await post(user, `/admin/requests/${id}/proposals`, {})).status).toBe(403);
      expect((await post(user, `/admin/requests/${id}/proposals/${id}/withdraw`)).status).toBe(403);
    }
    expect((await get(null, "/admin/refunds")).status).toBe(401);
    expect((await f.refunds(id))[0]!.status).toBe("pending");
  });
});

describe("cancelling a booked plan", () => {
  it("is only possible with the venue's fee recorded", async () => {
    const { id, organiser } = await f.booked();
    expect((await post(organiser, `/requests/${id}/cancel`)).body.error.code).toBe("admin_required");
    const generic = await post(f.admin, `/admin/requests/${id}/transition`, { to: "cancelled" });
    expect(generic.status).toBe(409);
    expect(generic.body.error.code).toBe("cancellation_fee_required");
    await expect(sql`SELECT transition_request(${id}::uuid, 'cancelled'::request_status, ${f.admin}::uuid, NULL)`)
      .rejects.toMatchObject({ code: "P0048" });
    expect(await status(id)).toBe("booked");
    expect(await f.refunds(id)).toHaveLength(0);
  });

  it("keeps the venue's fee and 10% of it, and refunds the rest, once", async () => {
    const { id, payment: paid } = await f.booked();
    for (const bad of [-1, 1.5, "3000", undefined, 2_147_483_648]) {
      expect((await cancelBooking(id, bad)).status).toBe(400);
    }
    const tooMuch = await cancelBooking(id, 8100);
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.error.code).toBe("fee_exceeds_payment");
    expect(await status(id)).toBe("booked");

    const both = await Promise.all([cancelBooking(id, 3000), cancelBooking(id, 3000)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const done = both.find((r) => r.status === 200)!;
    expect(done.body.data.cancellation).toEqual({ venue_fee_cents: 3000, wibez_fee_cents: 300, refund_cents: 5500 });
    expect((await cancelBooking(id, 0)).body.error.code).toBe("request_not_booked");

    expect(await status(id)).toBe("cancelled");
    const [booking] = await sql`SELECT status FROM bookings WHERE request_id=${id}::uuid`;
    expect(booking!.status).toBe("cancelled");
    const rows = await f.refunds(id);
    expect(rows).toEqual([expect.objectContaining({ payment_id: paid, amount_cents: 5500, status: "pending", reason: "cancelled_after_booking" })]);
    const [charge] = await sql`SELECT * FROM cancellation_charges WHERE request_id=${id}::uuid`;
    expect(charge).toMatchObject({ captured_cents: 8800, venue_fee_cents: 3000, wibez_fee_cents: 300, refund_cents: 5500, entered_by: f.admin });

    // Sending the partial refund leaves the payment captured: WIBEZ still holds the fee.
    await send(rows[0]!.id);
    expect((await payment(paid)).status).toBe("captured");
    const seen = (await get(f.bystander, `/requests/${id}`)).body.data;
    expect(seen.cancellation).toEqual({ venue_fee_cents: 3000, wibez_fee_cents: 300, refund_cents: 5500 });
    expect(seen.refunds).toEqual([{ amount_cents: 5500, status: "sent", reason: "cancelled_after_booking" }]);
  });

  it("records a cancellation that leaves nothing to refund", async () => {
    const { id } = await f.booked();
    expect((await cancelBooking(id, 8000)).body.data.cancellation).toEqual({ venue_fee_cents: 8000, wibez_fee_cents: 800, refund_cents: 0 });
    expect(await f.refunds(id)).toHaveLength(0);
  });

  it("spreads the refund across everybody who paid a share", async () => {
    const plan = await f.accepted();
    const shares = await f.collect(plan.id, plan.organiser);
    expect((await f.book(plan.id)).status).toBe(201);
    expect((await cancelBooking(plan.id, 3000)).status).toBe(200);
    const rows = await f.refunds(plan.id);
    expect(rows.map((r) => r.payment_id).sort()).toEqual(shares.map((s) => s.payment_id).sort());
    expect(rows.map((r) => r.amount_cents)).toEqual([2750, 2750]);
  });

  it("refunds in full money that lands after the cancellation", async () => {
    const plan = await f.accepted();
    await f.pay(plan.id);
    await f.book(plan.id);
    // A second transfer nobody asked for, claimed before and confirmed after.
    const [late] = await sql`INSERT INTO payments(user_id,request_id,kind,rail,amount_cents,status)
      VALUES(${f.member},${plan.id}::uuid,'activity','paynow',700,'authorized') RETURNING id`;
    await cancelBooking(plan.id, 8000);
    expect((await f.confirm(late!.id as string)).body.data.refund_required).toBe(true);
    expect(await f.refunds(plan.id)).toEqual([
      expect.objectContaining({ payment_id: late!.id, amount_cents: 700, reason: "cancelled_after_booking" }),
    ]);
  });

  it("keeps the charge as it was recorded, with WIBEZ's share checked by Postgres", async () => {
    const { id } = await f.booked();
    await expect(sql`INSERT INTO cancellation_charges(request_id,captured_cents,venue_fee_cents,wibez_fee_cents,refund_cents,entered_by)
      VALUES(${id}::uuid,8800,1000,500,7300,${f.admin})`).rejects.toThrow();
    await cancelBooking(id, 1000);
    await expect(sql`UPDATE cancellation_charges SET venue_fee_cents=0 WHERE request_id=${id}::uuid`).rejects.toMatchObject({ code: "P0047" });
  });

  it("lets the organiser or group owner ask for it privately, once", async () => {
    const { id, organiser } = await f.booked();
    expect((await post(f.bystander, `/requests/${id}/conversation/cancel-request`, {})).status).toBe(403);
    expect((await post(f.outsider, `/requests/${id}/conversation/cancel-request`, {})).status).toBe(403);
    expect((await post(organiser, `/requests/${id}/conversation/cancel-request`, { note: "Half of us are ill" })).status).toBe(201);
    expect((await post(f.owner, `/requests/${id}/conversation/cancel-request`, {})).status).toBe(200);
    const lines = await sql`SELECT body FROM plan_messages WHERE request_id=${id}::uuid`;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.body).toContain("Half of us are ill");
    expect((await get(organiser, `/requests/${id}`)).body.data.cancel_requested).toBe(true);
    expect((await get(f.bystander, `/requests/${id}`)).body.data.cancel_requested).toBe(false);
    const waiting = (await get(f.admin, "/admin/booked-attention")).body.data;
    expect(waiting).toContainEqual(expect.objectContaining({ request_id: id, why: "cancel_requested" }));
    expect(await status(id)).toBe("booked");
    await cancelBooking(id, 0);
    expect((await get(f.admin, "/admin/booked-attention")).body.data.map((r: { request_id: string }) => r.request_id)).not.toContain(id);

    const early = await f.accepted();
    expect((await post(early.organiser, `/requests/${early.id}/conversation/cancel-request`, {})).body.error.code).toBe("request_not_booked");
  });
});
