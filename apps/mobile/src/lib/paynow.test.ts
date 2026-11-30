import { describe, expect, it } from "vitest";
import { currentSinglePayment, paynowState, type PaymentRow, type PaynowFacts } from "./paynow";

const NOW = Date.parse("2026-12-01T00:00:00Z");
const quote = { status: "accepted", total_cents: 8800, expires_at: "2026-12-02T00:00:00Z" };

const row = (over: Partial<PaymentRow> = {}): PaymentRow => ({
  id: "p1", kind: "activity", rail: "paynow", status: "pending", amount_cents: 8800,
  user_id: "me", collection_mode: "single", checkout_status: null, ...over,
});
const facts = (over: Partial<PaynowFacts> = {}): PaynowFacts => ({
  rows: [], quote, planStatus: "accepted", paid: false, cardsAvailable: false, now: NOW, ...over,
});

describe("what the plan card offers for payment", () => {
  it("offers the first PayNow QR when card checkout is not connected", () => {
    expect(paynowState(facts())).toEqual({ kind: "show_qr", amount_cents: 8800, received_cents: 0, not_received: false });
  });

  it("sends people to secure checkout when it is connected and no bank instructions exist", () => {
    expect(paynowState(facts({ cardsAvailable: true }))).toEqual({ kind: "pay_screen", reason: "secure" });
  });

  it("stays on bank transfer once instructions were issued", () => {
    expect(paynowState(facts({ cardsAvailable: true, rows: [row()] })).kind).toBe("show_qr");
  });

  it("never offers a second transfer while a claim is waiting, even past the deadline", () => {
    const rows = [row({ status: "authorized" })];
    expect(paynowState(facts({ rows }))).toEqual({ kind: "claimed", amount_cents: 8800 });
    expect(paynowState(facts({ rows, now: Date.parse(quote.expires_at) }))).toEqual({ kind: "claimed", amount_cents: 8800 });
  });

  it("refuses new payment from the deadline on, but lets money already sent be reported", () => {
    const late = { now: Date.parse(quote.expires_at) };
    expect(paynowState(facts(late))).toEqual({ kind: "expired", claim_payment_id: null });
    expect(paynowState(facts({ ...late, rows: [row()] }))).toEqual({ kind: "expired", claim_payment_id: "p1" });
  });

  it("asks only for the rest after a short payment", () => {
    expect(paynowState(facts({ rows: [row({ status: "captured", amount_cents: 5000 })] })))
      .toEqual({ kind: "show_qr", amount_cents: 3800, received_cents: 5000, not_received: false });
  });

  it("says a transfer was not found, until new instructions are open", () => {
    const failed = row({ status: "failed" });
    expect(paynowState(facts({ rows: [failed] }))).toMatchObject({ kind: "show_qr", not_received: true });
    expect(paynowState(facts({ rows: [failed, row({ id: "p2" })] }))).toMatchObject({ kind: "show_qr", not_received: false });
  });

  it("hands per-person and card checkout payments to the pay screen", () => {
    expect(paynowState(facts({ rows: [row({ collection_mode: "per_member" })] }))).toEqual({ kind: "pay_screen", reason: "per_member" });
    expect(paynowState(facts({ rows: [row({ rail: "card", checkout_status: "open" })] }))).toEqual({ kind: "pay_screen", reason: "checkout" });
  });

  it("offers nothing when paid, closed or without an accepted quote", () => {
    expect(paynowState(facts({ paid: true }))).toEqual({ kind: "paid" });
    for (const planStatus of ["cancelled", "declined", "expired"]) {
      expect(paynowState(facts({ planStatus }))).toEqual({ kind: "closed" });
    }
    expect(paynowState(facts({ quote: { ...quote, status: "superseded" } }))).toEqual({ kind: "closed" });
    expect(paynowState(facts({ quote: null }))).toEqual({ kind: "closed" });
  });

  it("ignores cancelled rows and deposits", () => {
    expect(paynowState(facts({ rows: [row({ status: "cancelled" }), row({ kind: "deposit", status: "captured" })] })))
      .toMatchObject({ kind: "show_qr", received_cents: 0 });
  });
});

describe("the one payment a screen should show", () => {
  it("is the open one, else the newest (rows arrive oldest first)", () => {
    const old = row({ id: "a", status: "failed" });
    const open = row({ id: "b" });
    expect(currentSinglePayment([old, open])?.id).toBe("b");
    expect(currentSinglePayment([old, row({ id: "c", status: "captured" })])?.id).toBe("c");
    expect(currentSinglePayment([row({ collection_mode: "per_member" })])).toBeUndefined();
  });
});

describe("an extra cost agreed after the quote was paid", () => {
  const paidRow = row({ status: "captured", amount_cents: 8800 });
  const extras = (over: Partial<PaynowFacts> = {}) => facts({ rows: [paidRow], due_cents: 9800, now: Date.parse(quote.expires_at), ...over });

  it("asks for the extra alone, with no deadline, even after the quote's", () => {
    expect(paynowState(extras())).toEqual({ kind: "show_qr", amount_cents: 1000, received_cents: 8800, not_received: false, extra: true });
  });

  it("does so however the quote was collected", () => {
    const rows = [row({ status: "captured", amount_cents: 4400, collection_mode: "per_member" }), row({ id: "p2", status: "captured", amount_cents: 4400, collection_mode: "per_member" })];
    expect(paynowState(extras({ rows, cardsAvailable: true }))).toMatchObject({ kind: "show_qr", amount_cents: 1000, extra: true });
    const byCard = row({ status: "captured", rail: "card", checkout_status: "paid" });
    expect(paynowState(extras({ rows: [byCard], cardsAvailable: true }))).toMatchObject({ kind: "show_qr", extra: true });
  });

  it("shows a claim as a claim", () => {
    const claim = row({ id: "p2", status: "authorized", amount_cents: 1000 });
    expect(paynowState(extras({ rows: [paidRow, claim] }))).toEqual({ kind: "claimed", amount_cents: 1000 });
  });

  it("is still held to the deadline while the quote itself is unpaid", () => {
    const short = row({ status: "captured", amount_cents: 5000 });
    expect(paynowState(extras({ rows: [short] }))).toMatchObject({ kind: "expired" });
  });
});
