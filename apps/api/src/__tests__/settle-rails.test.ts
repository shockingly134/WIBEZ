import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { parseEmvQr, verifyPayNowPayload } from "@wibez/core";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, post, put } from "./helpers";

/**
 * The two ways money actually moves.
 *
 *   peer  — a QR addressed to another member. WIBEZ never sees it, so the tests
 *           are about consent and who is allowed to be shown a phone number.
 *   wibez — each member pays WIBEZ their own share. The tests are about the
 *           references not colliding and the shares summing to the quote.
 */

let owner: string, a: string, b: string, admin: string, stranger: string;
let groupId: string;
const created: string[] = [];

beforeAll(async () => {
  process.env.PAYNOW_MOBILE = process.env.PAYNOW_MOBILE ?? "+6591234567";
  process.env.PAYNOW_NAME = process.env.PAYNOW_NAME ?? "WIBEZ";

  owner = await makeUser(); a = await makeUser(); b = await makeUser();
  admin = await makeUser({ role: "admin" }); stranger = await makeUser();
  created.push(owner, a, b, admin, stranger);

  const g = await post(owner, "/groups", { name: "Rails" });
  groupId = g.body.data.id;
  const token = g.body.data.invite.token;
  for (const u of [a, b]) await post(u, `/invites/${token}/accept`);

  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Rails Hall', '3 Rails Rd', 'rails-badminton', TRUE)`;
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql`DELETE FROM venues WHERE activity_type = 'rails-badminton'`;
  await sql.end();
});

/* ── the peer QR ──────────────────────────────────────────────────────────── */

const shareProxy = (user: string, value = "91234567", shared = true) =>
  put(user, "/me/payout-proxy", { kind: "mobile", value, display_name: "RAY T", shared });

describe("a PayNow QR addressed to another member", () => {
  it("builds a real, valid QR once they have shared a number", async () => {
    await shareProxy(owner);
    const r = await get(a, `/groups/${groupId}/settlements/${owner}/paynow?amount_cents=1200`);

    expect(r.status).toBe(200);
    expect(verifyPayNowPayload(r.body.data.qr_payload)).toBe(true);
    expect(r.body.data.reference).toMatch(/^SPLIT-/);
    expect(r.body.data.payee_display_name).toBe("RAY T");
    // Never "confirmed": WIBEZ does not see this money and cannot say it landed.
    expect(r.body.data.confirmation).toBe("peer");

    const fields = parseEmvQr(r.body.data.qr_payload);
    expect(fields["54"]).toBe("12.00");
  });

  it("refuses before they have shared it", async () => {
    await shareProxy(b, "98765432", false);
    const r = await get(a, `/groups/${groupId}/settlements/${b}/paynow?amount_cents=500`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("payee_has_not_shared");
  });

  it("says so plainly when they have no number at all", async () => {
    const g = await post(owner, "/groups", { name: "No proxy" });
    const token = g.body.data.invite.token;
    await post(stranger, `/invites/${token}/accept`);
    const r = await get(owner, `/groups/${g.body.data.id}/settlements/${stranger}/paynow?amount_cents=500`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("payee_has_no_paynow");
  });

  it("revoking the share closes the QR immediately", async () => {
    await shareProxy(owner);
    expect((await get(a, `/groups/${groupId}/settlements/${owner}/paynow?amount_cents=100`)).status)
      .toBe(200);
    await del(owner, "/me/payout-proxy");
    expect((await get(a, `/groups/${groupId}/settlements/${owner}/paynow?amount_cents=100`)).status)
      .toBe(409);
    await shareProxy(owner);
  });

  it("refuses to hand a phone number around a matched group", async () => {
    // A matched group is strangers the algorithm introduced. A S$12 debt is not
    // a reason to give one of them somebody's mobile number.
    const g = await post(owner, "/groups", { name: "Matched" });
    const gid = g.body.data.id;
    const token = g.body.data.invite.token;
    await post(a, `/invites/${token}/accept`);
    await sql`UPDATE groups SET kind = 'matched' WHERE id = ${gid}::uuid`;

    const r = await get(a, `/groups/${gid}/settlements/${owner}/paynow?amount_cents=1200`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("peer_paynow_matched_group");
  });

  it("refuses across a block", async () => {
    await post(a, "/blocks", { user_id: owner });
    const r = await get(a, `/groups/${groupId}/settlements/${owner}/paynow?amount_cents=1200`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("blocked");
    await sql`DELETE FROM blocks WHERE blocker_id = ${a} AND blocked_id = ${owner}`;
  });

  it("refuses a stranger to the group entirely", async () => {
    const r = await get(stranger, `/groups/${groupId}/settlements/${owner}/paynow?amount_cents=100`);
    expect(r.status).toBe(403);
  });

  it("rejects a badly typed number rather than emitting a dead QR", async () => {
    const r = await put(owner, "/me/payout-proxy", { kind: "mobile", value: "12345", shared: true });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_paynow_proxy");
    await shareProxy(owner);
  });
});

describe("deleting an account", () => {
  it("refuses while money is outstanding, and allows it once settled", async () => {
    const g = await post(owner, "/groups", { name: "Owing" });
    const gid = g.body.data.id;
    const token = g.body.data.invite.token;
    const leaver = await makeUser();
    created.push(leaver);
    await post(leaver, `/invites/${token}/accept`);

    await post(owner, `/groups/${gid}/expenses`, {
      description: "Court", total_cents: 4_000,
      split: { mode: "equal", participants: [owner, leaver] },
    });

    const blocked = await del(leaver, "/me");
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe("has_unsettled_balance");

    const claim = await post(leaver, `/groups/${gid}/settlements`, { to_user_id: owner, amount_cents: 2_000 });
    expect((await del(leaver, "/me")).status).toBe(403);
    await post(owner, `/settlements/${claim.body.data.id}/confirm`);
    expect((await del(leaver, "/me")).status).toBe(200);
  });
});

/* ── per-member collection ────────────────────────────────────────────────── */

describe("each of us pays WIBEZ", () => {
  /** A request with an accepted quote, the long way round — through the real
   *  transitions, because that is what the route reads. */
  async function accepted() {
    const r = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "rails-badminton", title: "Badminton",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: 3, budget_per_head_cents: 2_000,
    });
    const id = r.body.data.id as string;
    for (const u of [owner, a, b]) await put(u, `/requests/${id}/vote`, { vote: "in" });
    await post(owner, `/requests/${id}/submit`);
    await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
    await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Court", qty: 1, unit_cents: 9_001 }],
      chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    });
    await post(owner, `/requests/${id}/accept-quote`);
    return id;
  }

  it("gives every member their own QR, summing to the quote", async () => {
    const id = await accepted();
    const r = await post(owner, `/requests/${id}/collect-per-member`);

    expect(r.status).toBe(201);
    const payments = r.body.data.payments as { amount_cents: number; reference: string; qr_payload: string }[];
    expect(payments).toHaveLength(3);

    // Every cent of the quote is asked for, once.
    expect(payments.reduce((n, p) => n + p.amount_cents, 0)).toBe(r.body.data.total_cents);

    // Six members deriving the reference from the request id would collide on
    // the unique index. Keyed on the payment, they cannot.
    expect(new Set(payments.map((p) => p.reference)).size).toBe(3);
    for (const p of payments) {
      expect(p.reference).toMatch(/^WIBEZ-S/);
      expect(verifyPayNowPayload(p.qr_payload)).toBe(true);
    }
  });

  it("keeps those shares out of the group's ledger — nobody owes anybody", async () => {
    const id = await accepted();
    await post(owner, `/requests/${id}/collect-per-member`);

    const [expense] = await sql`
      SELECT collected_by, paid_by FROM expenses WHERE request_id = ${id}::uuid`;
    expect(expense!.collected_by).toBe("wibez");
    expect(expense!.paid_by).toBeNull();

    const sheet = (await get(owner, `/groups/${groupId}/balances`)).body.data;
    expect(sheet.balances.find((x: any) => x.user_id === owner)?.net_cents ?? 0)
      .not.toBe(9_001);
  });

  it("refuses twice over", async () => {
    const id = await accepted();
    expect((await post(owner, `/requests/${id}/collect-per-member`)).status).toBe(201);
    const again = await post(owner, `/requests/${id}/collect-per-member`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("already_collecting");
  });

  it("refuses without an accepted quote", async () => {
    const r = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "rails-badminton", title: "Unquoted",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: 3,
    });
    const out = await post(owner, `/requests/${r.body.data.id}/collect-per-member`);
    expect(out.status).toBe(400);
    expect(out.body.error.code).toBe("no_accepted_quote");
  });

  it("reconciles as one request rather than n scattered claims", async () => {
    const id = await accepted();
    await post(owner, `/requests/${id}/collect-per-member`);

    const r = await get(admin, "/admin/payments/by-request?status=pending");
    const row = (r.body.data as any[]).find((x) => x.request_id === id);
    expect(row.payment_count).toBe(3);
    expect(row.collected_cents).toBe(row.quote_total_cents);
    expect(row.payments).toHaveLength(3);
  });

  it("403s a member reading the console" , async () => {
    expect((await get(owner, "/admin/payments/by-request")).status).toBe(403);
  });
});
