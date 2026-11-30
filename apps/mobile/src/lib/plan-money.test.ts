import { describe, expect, it } from "vitest";
import { FEE_COPY, cancelConfirm, cancellationLines, optionDetail, refundLine } from "./plan-money";

describe("what a plan says about money going back", () => {
  it("never says a refund was sent before WIBEZ records it", () => {
    expect(refundLine({ amount_cents: 5500, status: "pending", reason: "cancelled_after_booking" })).toBe("Refund of S$55.00 · waiting for WIBEZ");
    expect(refundLine({ amount_cents: 5500, status: "sent", reason: "cancelled_after_booking" })).toBe("Refund of S$55.00 · sent");
    expect(refundLine({ amount_cents: 500, status: "pending", reason: "deposit_returned" })).toBe("Deposit refund of S$5.00 · waiting for WIBEZ");
  });

  it("breaks a booked cancellation down to the cent", () => {
    expect(cancellationLines({ venue_fee_cents: 3000, wibez_fee_cents: 300, refund_cents: 5500 })).toEqual([
      ["Venue's cancellation fee", "S$30.00"], ["WIBEZ fee (10% of it)", "S$3.00"], ["Refunded to the group", "S$55.00"],
    ]);
  });

  it("describes an option with its time and extra cost", () => {
    expect(optionDetail({ label: "Later", extra_cents: 0 })).toBe("No extra cost");
    expect(optionDetail({ label: "Later", extra_cents: 1000, chosen_window: { start: "2026-12-06T11:00:00Z", end: "2026-12-06T13:00:00Z" } }))
      .toMatch(/6 Dec.*7:00.*S\$10\.00 more/);
  });

  it("states the fee before anyone asks to cancel a booking", () => {
    expect(FEE_COPY).toBe("The venue may charge a cancellation fee. WIBEZ adds 10% of that fee; the rest of your payment is refunded.");
  });

  it("promises a refund on cancel only when money has been received or sent", () => {
    const summary = (captured_cents: number, claimed_cents: number) => ({ payment_summary: { due_cents: 8800, captured_cents, claimed_cents } });
    expect(cancelConfirm({}).message).toBe("Everyone in the group will see it as cancelled. This can't be undone.");
    expect(cancelConfirm(summary(8800, 0)).message).toContain("refunded in full once WIBEZ approves it");
    expect(cancelConfirm(summary(0, 8800)).message).toContain("If a transfer arrives");
  });
});
