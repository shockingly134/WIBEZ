import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseEmvQr } from "@wibez/core";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

/**
 * Payment before booking (docs/PLAN-LIFECYCLE.md, Money). PayNow is a push
 * transfer: nothing here moves money. A member claims, an admin checks the
 * account and records what arrived, and only that counts.
 */
let admin: string, member: string, bystander: string, outsider: string, groupId: string, inviteToken: string;
const created: string[] = [];
const HALL = "Payment gate hall";

beforeAll(async () => {
  process.env.PAYNOW_MOBILE = "91234567";
  process.env.PAYNOW_NAME = "WIBEZ";
  admin = await makeUser({ role: "admin" });
  const owner = await makeUser();
  member = await makeUser(); bystander = await makeUser(); outsider = await makeUser();
  created.push(admin, owner, member, bystander, outsider);
  const group = await post(owner, "/groups", { name: "Payment gate group" });
  groupId = group.body.data.id;
  inviteToken = group.body.data.invite.token;
  await post(member, `/invites/${inviteToken}/accept`);
  await post(bystander, `/invites/${inviteToken}/accept`);
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES (${HALL}, '1 Test Road', 'badminton', TRUE) ON CONFLICT DO NOTHING`;
});

afterAll(async () => {
  delete process.env.PAYNOW_MOBILE;
  delete process.env.PAYNOW_NAME;
  await sql`DELETE FROM venues WHERE name = ${HALL}`;
  await cleanupUsers(created);
  await sql.end();
});

/** A plan with an accepted quote of 8800 cents, run by a fresh organiser. */
async function accepted() {
  const organiser = await makeUser();
  created.push(organiser);
  await post(organiser, `/invites/${inviteToken}/accept`);
  const window = { start: daysFromNow(7), end: daysFromNow(7.1) };
  const r = await post(organiser, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Gate outing",
    preferred_windows: [{ ...window, preference: 0 }],
    headcount_requested: 2, budget_per_head_cents: 5000, venue_preference: HALL,
  });
  const id = r.body.data.id as string;
  await put(organiser, `/requests/${id}/vote`, { vote: "in" });
  await put(member, `/requests/${id}/vote`, { vote: "in" });
  await post(organiser, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
  await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
  await quotePlan(organiser, admin, id, { line_items: [{ label: "Two courts", qty: 2, unit_cents: 4200 }] });
  await post(organiser, `/requests/${id}/accept-quote`);
  return { id, organiser };
}

const plan = async (user: string, id: string) => (await get(user, `/requests/${id}`)).body.data;
const card = async (user: string, id: string) =>
  (await get(user, `/groups/${groupId}/plan-cards`)).body.data.plans.find((p: { id: string }) => p.id === id);
const confirm = (payment: string, body: Record<string, unknown> = {}) =>
  post(admin, `/admin/payments/${payment}/confirm`, body);
const book = (id: string) => post(admin, `/admin/requests/${id}/book`, { vendor: "Test vendor" });

describe("what a plan says about payment", () => {
  it("reports unpaid with the amount due, to the organiser and to any member", async () => {
    const { id, organiser } = await accepted();
    for (const user of [organiser, member, bystander]) {
      for (const seen of [await plan(user, id), await card(user, id)]) {
        expect(seen.paid).toBe(false);
        expect(seen.payment_summary).toEqual({ due_cents: 8800, captured_cents: 0, claimed_cents: 0 });
      }
    }
  });

  it("owes nothing before a quote is accepted", async () => {
    const organiser = await makeUser();
    created.push(organiser);
    await post(organiser, `/invites/${inviteToken}/accept`);
    const r = await post(organiser, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "No quote yet", headcount_requested: 2,
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
    });
    const seen = await plan(organiser, r.body.data.id);
    expect(seen.paid).toBe(false);
    expect(seen.payment_summary).toEqual({ due_cents: 0, captured_cents: 0, claimed_cents: 0 });
  });

  it("counts a claim as a claim, from a member who is not the organiser; outsiders get 403", async () => {
    const { id } = await accepted();
    expect((await get(outsider, `/requests/${id}/paynow`)).status).toBe(403);
    expect((await post(outsider, `/requests/${id}/paid`, {})).status).toBe(403);
    const qr = await get(member, `/requests/${id}/paynow`);
    expect(qr.body.data.amount_cents).toBe(8800);
    const claim = await post(member, `/requests/${id}/paid`, {});
    expect(claim.body.data.status).toBe("authorized");
    expect(claim.body.data.message).toBe("Thanks. WIBEZ will check the account and confirm.");
    const seen = await plan(bystander, id);
    expect(seen.paid).toBe(false);
    expect(seen.payment_summary).toEqual({ due_cents: 8800, captured_cents: 0, claimed_cents: 8800 });
  });
});

describe("booking waits for the full amount", () => {
  it("refuses to book before any capture, through the API and in Postgres", async () => {
    const { id } = await accepted();
    await get(member, `/requests/${id}/paynow`);
    await post(member, `/requests/${id}/paid`, {});
    const refused = await book(id);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("payment_required");
    await expect(sql`SELECT transition_request(${id}::uuid, 'booked'::request_status, ${admin}::uuid, NULL)`)
      .rejects.toMatchObject({ code: "P0042" });
    await expect(sql`UPDATE activity_requests SET status = 'booked' WHERE id = ${id}::uuid`).rejects.toThrow();
  });

  it("takes a short payment, asks for only the rest, and books once the total has landed", async () => {
    const { id } = await accepted();
    const first = (await get(member, `/requests/${id}/paynow`)).body.data;
    await post(member, `/requests/${id}/paid`, {});
    expect((await confirm(first.payment_id, { amount_cents: 5000 })).status).toBe(200);

    let seen = await plan(member, id);
    expect(seen.paid).toBe(false);
    expect(seen.payment_summary).toEqual({ due_cents: 8800, captured_cents: 5000, claimed_cents: 0 });
    expect((await book(id)).body.error.code).toBe("payment_required");

    const rest = (await get(bystander, `/requests/${id}/paynow`)).body.data;
    expect(rest.payment_id).not.toBe(first.payment_id);
    expect(rest.reference).not.toBe(first.reference);
    expect(rest.amount_cents).toBe(3800);
    expect(parseEmvQr(rest.qr_payload)["54"]).toBe("38.00");
    // Asking again shows the same instructions, not a third row.
    expect((await get(member, `/requests/${id}/paynow`)).body.data.payment_id).toBe(rest.payment_id);

    const claim = await post(bystander, `/requests/${id}/paid`, {});
    expect(claim.body.data.id).toBe(rest.payment_id);
    await confirm(rest.payment_id);

    seen = await plan(member, id);
    expect(seen.paid).toBe(true);
    expect(seen.payment_summary.captured_cents).toBe(8800);
    expect((await card(member, id)).paid).toBe(true);
    expect((await get(member, `/requests/${id}/paynow`)).body.error.code).toBe("payment_terminal");
    expect((await book(id)).status).toBe(201);
  });

  it("lets the group try again after a transfer that never arrived, keeping the record", async () => {
    const { id } = await accepted();
    const first = (await get(member, `/requests/${id}/paynow`)).body.data;
    await post(member, `/requests/${id}/paid`, {});
    await confirm(first.payment_id, { received: false });
    const again = (await get(member, `/requests/${id}/paynow`)).body.data;
    expect(again.payment_id).not.toBe(first.payment_id);
    expect(again.amount_cents).toBe(8800);
    const [old] = await sql`SELECT status, confirmed_by FROM payments WHERE id = ${first.payment_id}::uuid`;
    expect(old).toMatchObject({ status: "failed", confirmed_by: admin });
  });

  it("refuses to record nothing, or an impossible amount, as received", async () => {
    const { id } = await accepted();
    const qr = (await get(member, `/requests/${id}/paynow`)).body.data;
    for (const amount_cents of [0, -1, 1.5, 3_000_000_000]) {
      expect((await confirm(qr.payment_id, { amount_cents })).status).toBe(400);
    }
  });

  it("keeps refusing payment after the quote's deadline", async () => {
    const { id } = await accepted();
    await sql`UPDATE quotes SET expires_at = now() - interval '1 minute' WHERE request_id = ${id}::uuid`;
    const r = await get(member, `/requests/${id}/paynow`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("quote_expired");
  });
});

describe("what the admin records", () => {
  it("only an admin can see or reconcile payments", async () => {
    const { id, organiser } = await accepted();
    const qr = (await get(member, `/requests/${id}/paynow`)).body.data;
    await post(member, `/requests/${id}/paid`, {});
    for (const user of [member, organiser]) {
      expect((await get(user, "/admin/payments/by-request?status=authorized")).status).toBe(403);
      expect((await post(user, `/admin/payments/${qr.payment_id}/confirm`, {})).status).toBe(403);
      expect((await get(user, `/admin/requests/${id}`)).status).toBe(403);
    }
  });

  it("shows the claim with what is due and already received, by plan and on the plan", async () => {
    const { id } = await accepted();
    await get(member, `/requests/${id}/paynow`);
    await post(member, `/requests/${id}/paid`, {});
    const queue = await get(admin, "/admin/payments/by-request?status=authorized");
    const row = queue.body.data.find((p: { request_id: string }) => p.request_id === id);
    expect(row).toMatchObject({ request_status: "accepted", quote_total_cents: 8800, captured_cents: 0, collected_cents: 8800 });
    expect(row.payments[0]).toMatchObject({ rail: "paynow", amount_cents: 8800 });

    const detail = (await get(admin, `/admin/requests/${id}`)).body.data;
    expect(detail.paid).toBe(false);
    expect(detail.payment_summary).toEqual({ due_cents: 8800, captured_cents: 0, claimed_cents: 8800 });
    expect(detail.payments).toHaveLength(1);
    expect(detail.payments[0]).toMatchObject({ status: "authorized", rail: "paynow" });
    expect(detail.payments[0].payer_name).toBeTruthy();
  });

  it("flags money that landed on a closed plan as needing a refund", async () => {
    const { id, organiser } = await accepted();
    const qr = (await get(member, `/requests/${id}/paynow`)).body.data;
    await post(member, `/requests/${id}/paid`, {});
    await post(organiser, `/requests/${id}/cancel`);
    const done = await confirm(qr.payment_id);
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: "captured", refund_required: true });
  });

  it("does not ask for a refund on a live plan, or when nothing arrived", async () => {
    const live = await accepted();
    const a = (await get(member, `/requests/${live.id}/paynow`)).body.data;
    expect((await confirm(a.payment_id)).body.data.refund_required).toBe(false);
    const closed = await accepted();
    const b = (await get(member, `/requests/${closed.id}/paynow`)).body.data;
    await post(closed.organiser, `/requests/${closed.id}/cancel`);
    expect((await confirm(b.payment_id, { received: false })).body.data.refund_required).toBe(false);
  });

  it("tells the payer and the organiser privately, and nobody else", async () => {
    const { id, organiser } = await accepted();
    const qr = (await get(member, `/requests/${id}/paynow`)).body.data;
    await post(member, `/requests/${id}/paid`, { note: `secret ${randomUUID()}` });
    await confirm(qr.payment_id);
    const rows = await sql`SELECT user_id, group_id, request_id, title, body, url FROM notifications
                           WHERE dedupe_key = ${`payment:${qr.payment_id}:captured`}`;
    expect(rows.map((r) => r.user_id).sort()).toEqual([member, organiser].sort());
    for (const r of rows) {
      expect(r).toMatchObject({ group_id: null, request_id: id, title: "Payment received", url: `/requests/${id}` });
      expect(r.body).toContain("Gate outing");
      expect(r.body).not.toContain("secret");
    }
  });

  it("sends nothing when the transfer did not arrive", async () => {
    const { id } = await accepted();
    const qr = (await get(member, `/requests/${id}/paynow`)).body.data;
    await confirm(qr.payment_id, { received: false });
    const rows = await sql`SELECT 1 FROM notifications WHERE dedupe_key = ${`payment:${qr.payment_id}:captured`}`;
    expect(rows).toHaveLength(0);
  });
});
