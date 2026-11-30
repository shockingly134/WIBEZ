import { describe, expect, it } from "vitest";
import {
  CancelBookingSchema, CreateProposalSchema, RespondProposalSchema,
  allocateRefund, bookedCancellation, depositSettlement,
} from "../cancellation";

describe("the fee for cancelling a booked plan", () => {
  it("is the venue's fee plus 10% of it; the rest is refunded", () => {
    expect(bookedCancellation({ captured_cents: 11000, venue_fee_cents: 5000 }))
      .toEqual({ ok: true, venue_fee_cents: 5000, wibez_fee_cents: 500, refund_cents: 5500 });
  });

  it("rounds WIBEZ's share down, so it is never more than 10%", () => {
    expect(bookedCancellation({ captured_cents: 5000, venue_fee_cents: 999 })).toMatchObject({ wibez_fee_cents: 99 });
    expect(bookedCancellation({ captured_cents: 5000, venue_fee_cents: 9 })).toMatchObject({ wibez_fee_cents: 0, refund_cents: 4991 });
  });

  it("refunds everything when the venue charges nothing", () => {
    expect(bookedCancellation({ captured_cents: 8800, venue_fee_cents: 0 }))
      .toEqual({ ok: true, venue_fee_cents: 0, wibez_fee_cents: 0, refund_cents: 8800 });
  });

  it("refuses a fee that, with the 10%, is more than was received", () => {
    expect(bookedCancellation({ captured_cents: 11000, venue_fee_cents: 10000 }))
      .toEqual({ ok: true, venue_fee_cents: 10000, wibez_fee_cents: 1000, refund_cents: 0 });
    expect(bookedCancellation({ captured_cents: 11000, venue_fee_cents: 10001 })).toEqual({ ok: false, error: "fee_exceeds_payment" });
  });

  it("takes only whole, non-negative cents that fit the column", () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648]) {
      expect(bookedCancellation({ captured_cents: 5000, venue_fee_cents: bad })).toEqual({ ok: false, error: "invalid_amount" });
      expect(bookedCancellation({ captured_cents: bad, venue_fee_cents: 0 })).toEqual({ ok: false, error: "invalid_amount" });
    }
  });
});

describe("sharing a refund across the payments it came from", () => {
  const p = (id: string, refundable_cents: number, created_at = "2026-12-01T00:00:00Z") => ({ id, refundable_cents, created_at });
  const sum = (lines: { amount_cents: number }[]) => lines.reduce((s, l) => s + l.amount_cents, 0);

  it("sums to the total exactly, deterministically, whatever order the rows arrive in", () => {
    const rows = [p("a", 3000, "2026-12-01T00:00:01Z"), p("b", 3000, "2026-12-01T00:00:02Z"), p("c", 3000, "2026-12-01T00:00:03Z")];
    const lines = allocateRefund(rows, 5000);
    expect(lines).toEqual([
      { payment_id: "a", amount_cents: 1667 }, { payment_id: "b", amount_cents: 1667 }, { payment_id: "c", amount_cents: 1666 },
    ]);
    expect(sum(lines)).toBe(5000);
    expect(allocateRefund([...rows].reverse(), 5000)).toEqual(lines);
  });

  it("breaks a tie by age, then by id", () => {
    expect(allocateRefund([p("b", 10), p("a", 10)], 1)).toEqual([{ payment_id: "a", amount_cents: 1 }]);
    expect(allocateRefund([p("a", 10, "2026-12-02T00:00:00Z"), p("b", 10)], 1)).toEqual([{ payment_id: "b", amount_cents: 1 }]);
  });

  it("never takes more from a payment than is left on it, and drops empty lines", () => {
    const lines = allocateRefund([p("spent", 0), p("part", 200), p("whole", 800)], 1000);
    expect(lines).toEqual([{ payment_id: "part", amount_cents: 200 }, { payment_id: "whole", amount_cents: 800 }]);
    expect(allocateRefund([p("a", 100)], 0)).toEqual([]);
  });

  it("holds for awkward amounts at the size of the column", () => {
    const rows = [p("a", 2_147_483_647), p("b", 2_147_483_646), p("c", 1)];
    for (const total of [1, 2_147_483_647, 4_294_967_293, 4_294_967_294]) {
      const lines = allocateRefund(rows, total);
      expect(sum(lines)).toBe(total);
      for (const line of lines) {
        expect(Number.isInteger(line.amount_cents)).toBe(true);
        expect(line.amount_cents).toBeLessThanOrEqual(rows.find((r) => r.id === line.payment_id)!.refundable_cents);
      }
    }
  });

  it("refuses to refund more than there is, or a broken amount", () => {
    expect(() => allocateRefund([p("a", 100)], 101)).toThrow();
    expect(() => allocateRefund([p("a", 100)], -1)).toThrow();
    expect(() => allocateRefund([p("a", 100)], 1.5)).toThrow();
    expect(() => allocateRefund([p("a", -100), p("b", 300)], 100)).toThrow();
    expect(() => allocateRefund([], 1)).toThrow();
  });
});

describe("the no-show deposit", () => {
  it("is returned in full when everyone came", () => {
    expect(depositSettlement({ deposit_per_head_cents: 500, headcount: 4, no_show_count: 0 })).toEqual({ charged_cents: 0, refund_cents: 2000 });
  });

  it("is kept only for the people who did not come, never more than were booked", () => {
    expect(depositSettlement({ deposit_per_head_cents: 500, headcount: 4, no_show_count: 1 })).toEqual({ charged_cents: 500, refund_cents: 1500 });
    expect(depositSettlement({ deposit_per_head_cents: 500, headcount: 4, no_show_count: 9 })).toEqual({ charged_cents: 2000, refund_cents: 0 });
  });

  it("refuses anything that is not whole and non-negative", () => {
    expect(() => depositSettlement({ deposit_per_head_cents: 1.5, headcount: 4, no_show_count: 0 })).toThrow();
    expect(() => depositSettlement({ deposit_per_head_cents: 500, headcount: 4, no_show_count: -1 })).toThrow();
  });
});

describe("what the money routes accept", () => {
  it("takes the venue fee only as whole cents", () => {
    expect(CancelBookingSchema.safeParse({ venue_fee_cents: 0 }).success).toBe(true);
    for (const venue_fee_cents of [-1, 1.5, "100", 2_147_483_648, undefined]) {
      expect(CancelBookingSchema.safeParse({ venue_fee_cents }).success).toBe(false);
    }
    expect(CancelBookingSchema.safeParse({ venue_fee_cents: 1, refund_cents: 1 }).success).toBe(false);
  });

  it("takes one to three alternatives with a non-negative extra cost", () => {
    const option = { label: "Later slot", extra_cents: 0 };
    const body = { kind: "change", message: "The 7pm slot has gone.", options: [option] };
    expect(CreateProposalSchema.safeParse(body).success).toBe(true);
    expect(CreateProposalSchema.safeParse({ ...body, options: [] }).success).toBe(false);
    expect(CreateProposalSchema.safeParse({ ...body, options: [option, option, option, option] }).success).toBe(false);
    expect(CreateProposalSchema.safeParse({ ...body, options: [{ ...option, extra_cents: -1 }] }).success).toBe(false);
    expect(CreateProposalSchema.safeParse({ ...body, message: "  " }).success).toBe(false);
    expect(CreateProposalSchema.safeParse({ ...body, kind: "refund" }).success).toBe(false);
  });

  it("wants a choice, and an option when accepting", () => {
    expect(RespondProposalSchema.safeParse({ choice: "accept", option_index: 0 }).success).toBe(true);
    expect(RespondProposalSchema.safeParse({ choice: "cancel" }).success).toBe(true);
    expect(RespondProposalSchema.safeParse({ choice: "accept" }).success).toBe(false);
    expect(RespondProposalSchema.safeParse({ choice: "accept", option_index: 3 }).success).toBe(false);
  });
});
