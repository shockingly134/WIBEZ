import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { parseEmvQr, verifyPayNowPayload } from "@wibez/core";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

/**
 * PayNow is a push transfer: the QR is real and complete, confirmation is not
 * automatic. Most of what matters here is that the product never claims money
 * arrived when nobody checked.
 */
let a: string, b: string, outsider: string, admin: string, groupId: string, inviteToken: string;
const created: string[] = [];
const WINDOW = { start: daysFromNow(7), end: daysFromNow(7.1) };

beforeAll(async () => {
  process.env.PAYNOW_MOBILE = "91234567";
  process.env.PAYNOW_NAME = "WIBEZ";
  a = await makeUser(); b = await makeUser();
  outsider = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(a, b, outsider, admin);
  const g = await post(a, "/groups", { name: "Paying Group" });
  groupId = g.body.data.id;
  inviteToken = g.body.data.invite.token;
  await post(b, `/invites/${g.body.data.invite.token}/accept`);
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Pay Hall', '20 Test Rd', 'badminton', TRUE) ON CONFLICT DO NOTHING`;
});

beforeEach(async () => {
  process.env.PAYNOW_MOBILE = "91234567";
  await sql`DELETE FROM payments WHERE request_id IN
            (SELECT id FROM activity_requests WHERE group_id = ${groupId}::uuid)`;
});

afterAll(async () => {
  delete process.env.PAYNOW_MOBILE;
  delete process.env.PAYNOW_NAME;
  await sql`DELETE FROM venues WHERE name = 'Pay Hall'`;
  await cleanupUsers(created);
  await sql.end();
});

/** A request with a quote the group has accepted — the only payable state. */
async function accepted() {
  // Quote requests are capped per organiser per day, so each plan gets its own.
  const o = await makeUser();
  created.push(o);
  await post(o, `/invites/${inviteToken}/accept`);
  const r = await post(o, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Pay for this",
    preferred_windows: [{ ...WINDOW, preference: 0 }],
    headcount_requested: 2, budget_per_head_cents: 5000,
    venue_preference: "Pay Hall",
  });
  const id = r.body.data.id as string;
  await put(a, `/requests/${id}/vote`, { vote: "in" });
  await put(b, `/requests/${id}/vote`, { vote: "in" });
  await post(o, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
  await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
  await quotePlan(o, admin, id, {
    line_items: [{ label: "Two courts", qty: 2, unit_cents: 4200 }],
  });
  await post(o, `/requests/${id}/accept-quote`);
  return id;
}

describe("the QR", () => {
  it("encodes the quote's total and a reference, and passes its own checksum", async () => {
    const id = await accepted();
    const r = await get(a, `/requests/${id}/paynow`);
    expect(r.status).toBe(200);

    expect(verifyPayNowPayload(r.body.data.qr_payload)).toBe(true);
    const fields = parseEmvQr(r.body.data.qr_payload);
    // 2 x 4200 venue = 8400, plus the S$2 fee for each of 2 heads = 8800.
    expect(fields["54"]).toBe("88.00");
    expect(r.body.data.amount_cents).toBe(8800);
    expect(parseEmvQr(fields["62"]!)["01"]).toBe(r.body.data.reference);
  });

  it("says plainly that confirmation is manual", async () => {
    // A scanned QR is not a confirmed payment, and implying otherwise is how a
    // booking gets made against money that never arrived.
    const id = await accepted();
    expect((await get(a, `/requests/${id}/paynow`)).body.data.confirmation).toBe("manual");
  });

  it("returns the same reference every time, so reconciliation is stable", async () => {
    const id = await accepted();
    const first = await get(a, `/requests/${id}/paynow`);
    const again = await get(a, `/requests/${id}/paynow`);
    expect(again.body.data.reference).toBe(first.body.data.reference);
    expect(again.body.data.payment_id).toBe(first.body.data.payment_id);
  });

  it("gives two requests different references", async () => {
    const one = await get(a, `/requests/${await accepted()}/paynow`);
    const two = await get(a, `/requests/${await accepted()}/paynow`);
    expect(one.body.data.reference).not.toBe(two.body.data.reference);
  });

  it("refuses before the group has accepted a quote", async () => {
    const r = await post(a, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Not quoted yet",
      preferred_windows: [{ ...WINDOW, preference: 0 }], headcount_requested: 2,
    });
    const res = await get(a, `/requests/${r.body.data.id}/paynow`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("no_accepted_quote");
  });

  it("refuses a non-member", async () => {
    const id = await accepted();
    expect((await get(outsider, `/requests/${id}/paynow`)).status).toBe(403);
  });

  it("says so rather than emitting a dead QR when no payee is configured", async () => {
    delete process.env.PAYNOW_MOBILE;
    const id = await accepted();
    const r = await get(a, `/requests/${id}/paynow`);
    expect(r.body.error.code).toBe("paynow_not_configured");
  });
});

describe("claiming and confirming", () => {
  it("records a claim as a claim, not as money", async () => {
    const id = await accepted();
    await get(a, `/requests/${id}/paynow`);
    const claim = await post(a, `/requests/${id}/paid`, { note: "sent from DBS" });
    expect(claim.body.data.status).toBe("authorized");
    expect(claim.body.data.status).not.toBe("captured");
  });

  it("needs a QR first — there is nothing to claim against otherwise", async () => {
    const id = await accepted();
    expect((await post(a, `/requests/${id}/paid`, {})).status).toBe(404);
  });

  it("surfaces the claim to the console", async () => {
    const id = await accepted();
    await get(a, `/requests/${id}/paynow`);
    await post(a, `/requests/${id}/paid`, {});
    const queue = await get(admin, "/admin/payments?status=authorized");
    const row = queue.body.data.find((p: any) => p.request_id === id);
    expect(row.reference).toBeTruthy();
    expect(row.group_name).toBe("Paying Group");
  });

  it("only an admin turns a claim into money, and it records who", async () => {
    const id = await accepted();
    const qr = await get(a, `/requests/${id}/paynow`);
    await post(a, `/requests/${id}/paid`, {});

    expect((await post(a, `/admin/payments/${qr.body.data.payment_id}/confirm`, {})).status)
      .toBe(403);

    const done = await post(admin, `/admin/payments/${qr.body.data.payment_id}/confirm`, {});
    expect(done.body.data.status).toBe("captured");
    expect(done.body.data.confirmed_by).toBe(admin);
    expect(done.body.data.captured_at).not.toBeNull();
  });

  it("records a short payment at what actually landed", async () => {
    const id = await accepted();
    const qr = await get(a, `/requests/${id}/paynow`);
    await post(a, `/requests/${id}/paid`, {});
    const done = await post(admin, `/admin/payments/${qr.body.data.payment_id}/confirm`, {
      amount_cents: 9000, note: "Paid 90.00, chasing the rest",
    });
    expect(done.body.data.amount_cents).toBe(9000);
  });

  it("can mark a claim as never arrived", async () => {
    const id = await accepted();
    const qr = await get(a, `/requests/${id}/paynow`);
    await post(a, `/requests/${id}/paid`, {});
    const done = await post(admin, `/admin/payments/${qr.body.data.payment_id}/confirm`, {
      received: false,
    });
    expect(done.body.data.status).toBe("failed");
    expect(done.body.data.captured_at).toBeNull();
  });

  it("refuses to confirm the same payment twice", async () => {
    const id = await accepted();
    const qr = await get(a, `/requests/${id}/paynow`);
    await post(admin, `/admin/payments/${qr.body.data.payment_id}/confirm`, {});
    const again = await post(admin, `/admin/payments/${qr.body.data.payment_id}/confirm`, {});
    expect(again.status).toBe(409);
  });

  it("shows the group its own payments and nobody else's", async () => {
    const id = await accepted();
    await get(a, `/requests/${id}/paynow`);
    expect((await get(b, `/requests/${id}/payments`)).body.data).toHaveLength(1);
    expect((await get(outsider, `/requests/${id}/payments`)).status).toBe(403);
  });
});
