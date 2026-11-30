import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { daysFromNow, get, post } from "./helpers";
import { moneyFixture, type MoneyFixture } from "./money-helpers";

/** The no-show deposit: inside the PayNow amount, charged or returned by the admin after the plan's time. */
let f: MoneyFixture, fourth: string;
beforeAll(async () => {
  f = await moneyFixture("Deposit");
  fourth = await f.join(await f.user());
});
afterAll(async () => { await f.cleanup(); await sql.end(); });

const four = () => ({ headcount: 4, deposit: 500, voters: [f.member, f.bystander, fourth] });
const settle = (id: string) => post(f.admin, `/admin/requests/${id}/deposit/settle`);
const finish = (id: string) => sql`UPDATE activity_requests
  SET preferred_windows=${JSON.stringify([{ start: daysFromNow(-2), end: daysFromNow(-1.9), preference: 0 }])}, selected_window_index=0
  WHERE id=${id}::uuid`;
const attendance = (id: string, entries: [string, "attended" | "no_show" | "excused"][]) =>
  post(f.admin, `/admin/requests/${id}/attendance`, { entries: entries.map(([user_id, outcome]) => ({ user_id, outcome })) });
const detail = async (id: string) => (await get(f.member, `/requests/${id}`)).body.data;

describe("a quote with a deposit", () => {
  it("adds it to the total as its own figure, and per head rounds up", async () => {
    const { id, total } = await f.accepted(four());
    expect(total).toBe(8400 + 800 + 2000);
    const quote = (await detail(id)).quote;
    expect(quote).toMatchObject({
      venue_total_cents: 8400, platform_fee_cents: 800, total_cents: 11200, per_head_cents: 2800,
      deposit_per_head_cents: 500, deposit_cents: 2000,
    });
    expect((await detail(id)).payment_summary.due_cents).toBe(11200);
  });

  it("refuses a deposit that is not whole, non-negative cents, or too large", async () => {
    for (const deposit of [-1, 1.5, 2_147_483_647]) {
      await expect(f.accepted({ deposit })).rejects.toThrow(/invalid_body|total_out_of_range/);
    }
  });
});

describe("settling it after the plan", () => {
  it("waits for the plan to finish, for a deposit, and for attendance", async () => {
    const plain = await f.booked();
    await finish(plain.id);
    expect((await settle(plain.id)).body.error.code).toBe("no_deposit");

    const { id, organiser } = await f.booked(four());
    expect((await settle(id)).body.error.code).toBe("plan_not_finished");
    await finish(id);
    expect((await settle(id)).body.error.code).toBe("attendance_not_recorded");
    expect((await post(organiser, `/admin/requests/${id}/deposit/settle`)).status).toBe(403);
    expect(await f.refunds(id)).toHaveLength(0);
  });

  it("keeps one head's deposit for one no-show and returns the rest, once", async () => {
    const { id, organiser, payment } = await f.booked(four());
    await finish(id);
    await attendance(id, [[organiser, "attended"], [f.member, "attended"], [f.bystander, "excused"], [fourth, "no_show"]]);

    const both = await Promise.all([settle(id), settle(id)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 200)!.body.data.settlement).toMatchObject({ no_show_count: 1, charged_cents: 500, refund_cents: 1500 });
    expect((await settle(id)).body.error.code).toBe("deposit_already_settled");
    const rows = await f.refunds(id);
    expect(rows).toEqual([expect.objectContaining({ payment_id: payment, amount_cents: 1500, status: "pending", reason: "deposit_returned" })]);

    // Returning a deposit does not make the plan unpaid, or ask anyone to pay again.
    await post(f.admin, `/admin/refunds/${rows[0]!.id}/send`);
    expect((await detail(id)).paid).toBe(true);
    expect((await get(f.member, `/requests/${id}/paynow`)).body.error.code).toBe("payment_terminal");
    // The booking cannot now be cancelled with a second round of refunds.
    expect((await post(f.admin, `/admin/requests/${id}/cancel-booking`, { venue_fee_cents: 0 })).body.error.code).toBe("deposit_already_settled");
    await expect(sql`UPDATE deposit_settlements SET refund_cents=0 WHERE request_id=${id}::uuid`).rejects.toMatchObject({ code: "P0047" });
  });

  it("returns it all when everyone came, and nothing when nobody did", async () => {
    const all = await f.booked(four());
    await finish(all.id);
    await attendance(all.id, [[all.organiser, "attended"]]);
    expect((await settle(all.id)).body.data.settlement).toMatchObject({ charged_cents: 0, refund_cents: 2000 });
    expect(f.total(await f.refunds(all.id))).toBe(2000);

    const none = await f.booked(four());
    await finish(none.id);
    await attendance(none.id, [[none.organiser, "no_show"], [f.member, "no_show"], [f.bystander, "no_show"], [fourth, "no_show"]]);
    expect((await settle(none.id)).body.data.settlement).toMatchObject({ charged_cents: 2000, refund_cents: 0 });
    expect(await f.refunds(none.id)).toHaveLength(0);
  });

  it("gives a no-show's own share no deposit back", async () => {
    const plan = await f.accepted(four());
    const shares = await f.collect(plan.id, plan.organiser);
    expect(shares.map((s) => s.amount_cents)).toEqual([2800, 2800, 2800, 2800]);
    expect((await f.book(plan.id)).status).toBe(201);
    await finish(plan.id);
    await attendance(plan.id, [[plan.organiser, "attended"], [f.member, "attended"], [f.bystander, "attended"], [fourth, "no_show"]]);
    expect((await settle(plan.id)).status).toBe(200);
    const rows = await f.refunds(plan.id);
    const theirs = shares.find((s) => s.user_id === fourth)!.payment_id;
    expect(rows.map((r) => r.amount_cents)).toEqual([500, 500, 500]);
    expect(rows.map((r) => r.payment_id)).not.toContain(theirs);
  });
});
