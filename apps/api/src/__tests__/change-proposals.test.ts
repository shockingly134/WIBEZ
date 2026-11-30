import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { daysFromNow, get, post } from "./helpers";
import { moneyFixture, type MoneyFixture } from "./money-helpers";

/** Admin-proposed changes to a paid plan, and a venue that falls through. */
let f: MoneyFixture;
beforeAll(async () => { f = await moneyFixture("Proposal"); });
afterAll(async () => { await f.cleanup(); await sql.end(); });

const propose = (id: string, options: unknown[] = [{ label: "Extra shuttlecocks", extra_cents: 1000 }], kind = "change", as = f.admin) =>
  post(as, `/admin/requests/${id}/proposals`, { kind, message: "The court price went up.", options });
const respond = (user: string, id: string, proposal: string, body: Record<string, unknown>) =>
  post(user, `/requests/${id}/proposals/${proposal}/respond`, body);
const accept = (user: string, id: string, proposal: string, option_index = 0) =>
  respond(user, id, proposal, { choice: "accept", option_index });
const plan = async (user: string, id: string) => (await get(user, `/requests/${id}`)).body.data;
const row = async (id: string) => (await sql`SELECT * FROM activity_requests WHERE id=${id}::uuid`)[0]!;
const proposalStatus = async (id: string) => (await sql`SELECT status FROM plan_change_proposals WHERE id=${id}::uuid`)[0]!.status;
const later = () => ({ start: daysFromNow(9), end: daysFromNow(9.1) });

async function paid(opts?: Parameters<MoneyFixture["accepted"]>[0]) {
  const made = await f.accepted(opts);
  await f.pay(made.id);
  return made;
}

describe("when the admin may propose", () => {
  it("only on a paid plan awaiting booking, or a booked one whose venue fell through", async () => {
    const unpaid = await f.accepted();
    expect((await propose(unpaid.id)).body.error.code).toBe("proposal_wrong_stage");

    const { id, organiser } = await paid();
    expect((await propose(id, undefined, "change", organiser)).status).toBe(403);
    expect((await propose(id)).status).toBe(201);
    expect((await propose(id)).body.error.code).toBe("proposal_in_progress");

    const done = await f.booked();
    expect((await propose(done.id)).body.error.code).toBe("proposal_wrong_stage");
    expect((await propose(done.id, undefined, "venue_fell_through")).status).toBe(201);
  });

  it("refuses a time under 24 hours away, a negative cost, or too many options", async () => {
    const { id } = await paid();
    const soon = { start: daysFromNow(0.5), end: daysFromNow(0.6) };
    expect((await propose(id, [{ label: "Tonight", chosen_window: soon, extra_cents: 0 }])).body.error.code).toBe("quote_time_too_soon");
    expect((await propose(id, [{ label: "Cheaper", extra_cents: -100 }])).status).toBe(400);
    expect((await propose(id, [{ label: "Huge", extra_cents: 2_147_483_647 }])).body.error.code).toBe("total_out_of_range");
    const option = { label: "A", extra_cents: 0 };
    expect((await propose(id, [option, option, option, option])).status).toBe(400);
  });

  it("is shown to the organiser and admin only, who alone can answer", async () => {
    const { id, organiser } = await paid();
    const made = (await propose(id)).body.data;
    expect((await plan(organiser, id)).open_proposal).toMatchObject({ id: made.id, status: "open" });
    expect((await plan(f.bystander, id)).open_proposal).toBeNull();
    expect((await plan(f.owner, id)).open_proposal).toBeNull();
    for (const user of [f.bystander, f.owner, f.admin, f.outsider]) {
      expect((await accept(user, id, made.id)).status).toBe(403);
    }
    expect((await accept(organiser, id, made.id, 2)).status).toBe(400);
    const notes = await sql`SELECT user_id, group_id FROM notifications WHERE dedupe_key=${`proposal:${made.id}`}`;
    expect(notes).toEqual([{ user_id: organiser, group_id: null }]);
  });

  it("holds booking until it is answered, and can be withdrawn", async () => {
    const { id, organiser } = await paid();
    const made = (await propose(id)).body.data;
    expect((await f.book(id)).body.error.code).toBe("proposal_in_progress");
    expect((await post(f.admin, `/admin/requests/${id}/proposals/${made.id}/withdraw`)).status).toBe(200);
    expect((await post(f.admin, `/admin/requests/${id}/proposals/${made.id}/withdraw`)).body.error.code).toBe("proposal_not_open");
    expect((await accept(organiser, id, made.id)).body.error.code).toBe("proposal_not_open");
    expect((await f.book(id)).status).toBe(201);
  });

  it("is withdrawn when the plan closes by another route", async () => {
    const { id, organiser } = await paid();
    const made = (await propose(id)).body.data;
    await post(organiser, `/requests/${id}/cancel`);
    expect(await proposalStatus(made.id)).toBe("withdrawn");
    expect(f.total(await f.refunds(id))).toBe(8800);
  });
});

describe("accepting an option", () => {
  it("with an extra cost: booking waits for it, and the QR asks for that alone, even after the quote's deadline", async () => {
    const { id, organiser } = await paid();
    const made = (await propose(id)).body.data;
    const both = await Promise.all([accept(organiser, id, made.id), accept(organiser, id, made.id)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    await sql`UPDATE quotes SET expires_at = now() - interval '1 day' WHERE request_id=${id}::uuid`;

    let seen = await plan(organiser, id);
    expect(seen.paid).toBe(false);
    expect(seen.payment_summary).toEqual({ due_cents: 9800, captured_cents: 8800, claimed_cents: 0 });
    expect((await f.book(id)).body.error.code).toBe("payment_required");
    await expect(sql`SELECT transition_request(${id}::uuid, 'booked'::request_status, ${f.admin}::uuid, NULL)`)
      .rejects.toMatchObject({ code: "P0042" });

    const qr = await get(f.bystander, `/requests/${id}/paynow`);
    expect(qr.status).toBe(200);
    expect(qr.body.data).toMatchObject({ amount_cents: 1000, expires_at: null });
    expect((await get(f.member, `/requests/${id}/paynow`)).body.data.payment_id).toBe(qr.body.data.payment_id);
    await post(f.bystander, `/requests/${id}/paid`, {});
    await f.confirm(qr.body.data.payment_id, { amount_cents: 400 });

    const rest = (await get(f.member, `/requests/${id}/paynow`)).body.data;
    expect(rest.amount_cents).toBe(600);
    await f.confirm(rest.payment_id);
    seen = await plan(organiser, id);
    expect(seen.paid).toBe(true);
    expect((await f.book(id)).status).toBe(201);
  });

  it("collects an extra cost with one transfer even on a per-member plan", async () => {
    const made = await f.accepted();
    await f.collect(made.id, made.organiser);
    const proposal = (await propose(made.id)).body.data;
    await accept(made.organiser, made.id, proposal.id);
    const qr = await get(f.member, `/requests/${made.id}/paynow`);
    expect(qr.status).toBe(200);
    expect(qr.body.data.amount_cents).toBe(1000);
    await post(f.member, `/requests/${made.id}/paid`, {});
    await f.confirm(qr.body.data.payment_id);
    expect((await f.book(made.id)).status).toBe(201);
  });

  it("with a new time: the plan moves and everyone's votes stay", async () => {
    const { id, organiser } = await paid();
    const before = await row(id);
    const time = later();
    const proposal = (await propose(id, [{ label: "Same court, later day", chosen_window: time, extra_cents: 0 }])).body.data;
    expect((await accept(organiser, id, proposal.id)).status).toBe(200);
    const after = await row(id);
    expect(after.status).toBe("accepted");
    expect((after.preferred_windows as { start: string }[])[after.selected_window_index as number]!.start).toBe(time.start);
    expect(after.headcount_confirmed).toBe(before.headcount_confirmed);
    const seen = await plan(organiser, id);
    expect(seen.vote_tally.in).toBe(2);
    expect(seen.paid).toBe(true);
    expect((await f.book(id)).status).toBe(201);
  });
});

describe("turning it down", () => {
  it("before booking cancels the plan with a full refund", async () => {
    const { id, organiser } = await paid();
    const proposal = (await propose(id)).body.data;
    const done = await respond(organiser, id, proposal.id, { choice: "cancel" });
    expect(done.status).toBe(200);
    expect((await row(id)).status).toBe("cancelled");
    expect(await proposalStatus(proposal.id)).toBe("declined");
    expect(await f.refunds(id)).toEqual([expect.objectContaining({ amount_cents: 8800, status: "pending", reason: "proposal_declined" })]);
    expect((await respond(organiser, id, proposal.id, { choice: "cancel" })).body.error.code).toBe("proposal_not_open");
    expect(f.total(await f.refunds(id))).toBe(8800);
  });

  it("after booking leaves it booked until the admin cancels with no fee and a full refund", async () => {
    const { id, organiser } = await f.booked();
    const proposal = (await propose(id, [{ label: "Sunday instead", chosen_window: later(), extra_cents: 0 }], "venue_fell_through")).body.data;
    // While the venue has fallen through, no fee may be charged.
    const early = await post(f.admin, `/admin/requests/${id}/cancel-booking`, { venue_fee_cents: 100 });
    expect(early.body.error.code).toBe("fee_not_allowed");

    expect((await respond(organiser, id, proposal.id, { choice: "cancel" })).status).toBe(200);
    expect((await row(id)).status).toBe("booked");
    expect(await f.refunds(id)).toHaveLength(0);
    expect((await get(f.admin, "/admin/booked-attention")).body.data)
      .toContainEqual(expect.objectContaining({ request_id: id, why: "alternatives_declined" }));

    expect((await post(f.admin, `/admin/requests/${id}/cancel-booking`, { venue_fee_cents: 100 })).body.error.code).toBe("fee_not_allowed");
    const done = await post(f.admin, `/admin/requests/${id}/cancel-booking`, { venue_fee_cents: 0 });
    expect(done.body.data.cancellation).toEqual({ venue_fee_cents: 0, wibez_fee_cents: 0, refund_cents: 8800 });
    expect(await f.refunds(id)).toEqual([expect.objectContaining({ amount_cents: 8800, reason: "venue_fell_through" })]);
  });

  it("keeps the no-fee rule when a later proposal is withdrawn", async () => {
    const { id, organiser } = await f.booked();
    const first = (await propose(id, undefined, "venue_fell_through")).body.data;
    await respond(organiser, id, first.id, { choice: "cancel" });
    const second = (await propose(id, undefined, "venue_fell_through")).body.data;
    await post(f.admin, `/admin/requests/${id}/proposals/${second.id}/withdraw`);
    expect((await post(f.admin, `/admin/requests/${id}/cancel-booking`, { venue_fee_cents: 100 })).body.error.code).toBe("fee_not_allowed");
  });

  it("an alternative accepted after booking keeps the plan booked", async () => {
    const { id, organiser } = await f.booked();
    const time = later();
    const proposal = (await propose(id, [{ label: "Sunday instead", chosen_window: time, extra_cents: 0 }], "venue_fell_through")).body.data;
    expect((await accept(organiser, id, proposal.id)).status).toBe(200);
    const after = await row(id);
    expect(after.status).toBe("booked");
    expect((after.preferred_windows as { start: string }[])[0]!.start).toBe(time.start);
    // The booking stands again, so a later cancellation by the group can carry the venue's fee.
    expect((await post(f.admin, `/admin/requests/${id}/cancel-booking`, { venue_fee_cents: 100 })).status).toBe(200);
  });
});
