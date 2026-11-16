import { describe, expect, it } from "vitest";
import { convertToSgd, csvCell, decimalMinor, decimalRatio, parseExpenseCsv, receiptSplit, reconciledReceiptSplit, WalletExpenseSchema } from "./wallet-plus";
import { splitExpense } from "./split";

describe("wallet provenance and cent conservation", () => {
  it("parses decimal digits exactly, including zero and three minor-unit currencies", () => {
    expect(decimalMinor("12.03")).toBe(1203); expect(decimalMinor("1203", 0)).toBe(1203); expect(decimalMinor("1.234", 3)).toBe(1234);
    expect(() => decimalMinor("1.234")).toThrow(); expect(() => decimalMinor("1e3")).toThrow(); expect(() => decimalMinor("-10")).toThrow(); expect(() => decimalMinor("21474836.48")).toThrow();
  });
  it("locks rounded SGD using integer ratios rather than floating point", () => {
    const rate = { ...decimalRatio("1.333333"), minor_digits: 2 };
    expect(convertToSgd(10001, rate)).toBe(13335);
    expect(convertToSgd(1234, { numerator: "9", denominator: "1000", minor_digits: 0 })).toBe(1111);
    expect(convertToSgd(1234, { numerator: "4", denominator: "1", minor_digits: 3 })).toBe(494);
    expect(decimalRatio("7e-5")).toEqual({ numerator: "7", denominator: "100000" });
    expect(convertToSgd(1000000, { ...decimalRatio("7e-5"), minor_digits: 0 })).toBe(7000);
    expect(() => convertToSgd(1.5, rate)).toThrow();
  });
  it("allocates shared items, service charge and GST without losing a cent", () => {
    const result = receiptSplit([{ label: "Shared dinner", amount_cents: 10001, participants: ["a", "b", "c"] }, { label: "Drink", amount_cents: 555, participants: ["b"] }], 1000, 900);
    expect(result.total_cents).toBe(12657); // 10556 subtotal + 1056 service + 1045 GST.
    const split = splitExpense({ total_cents: result.total_cents, input: result.split });
    expect(split.ok).toBe(true);
    if (split.ok) expect(split.shares.reduce((sum, share) => sum + share.amount_cents, 0)).toBe(12657);
  });
  it("conserves cents through varied shared receipt inputs", () => {
    for (let amount = 1; amount < 200; amount++) {
      const result = receiptSplit([{ label: "Shared", amount_cents: amount, participants: ["a", "b", "c"] }], 1000, 900);
      expect(result.split.mode).toBe("exact");
      if (result.split.mode === "exact") expect(result.split.amounts.reduce((sum, share) => sum + share.amount_cents, 0)).toBe(result.total_cents);
    }
  });
  it("rejects missing correction reasons at the shared boundary", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(WalletExpenseSchema.safeParse({ group_id: id, description: "Correction", total_cents: 100, split: { mode: "equal", participants: [id] }, spent_at: "2026-10-01T12:00:00+08:00", supersedes: id, idempotency_key: "correction123" }).success).toBe(false);
  });
});
describe("safe CSV import and export", () => {
  it("reads quoted commas, escaped quotes and CRLF records", () => {
    expect(parseExpenseCsv('date,description,amount\r\n2026-10-01,"Dinner, \\"friends\\"",54.20'.replaceAll('\\"', '""'))[0]).toMatchObject({ date: "2026-10-01", amount_cents: 5420 });
  });
  it("rejects malformed, negative, ambiguous and impossible amounts/dates", () => {
    for (const csv of ["date,description,amount\n2026-02-30,Dinner,12", "date,description,amount\n2026-10-01,Dinner,-1", "date,description,amount\n2026-10-01,Dinner,1.234", "date,description\n2026-10-01,Dinner"]) expect(() => parseExpenseCsv(csv)).toThrow();
  });
  it("prevents spreadsheet formulas even after whitespace", () => {
    expect(csvCell("=HYPERLINK(\"evil\")")).toContain("'=HYPERLINK"); expect(csvCell("  @SUM(A1)")).toContain("'  @SUM"); expect(csvCell("Dinner")).toBe('"Dinner"');
  });
});

describe("reviewed receipt bill adjustments", () => {
  it("has no implicit taxes or service charge", () => {
    expect(receiptSplit([{ label: "Meal", amount_cents: 1000, participants: ["a"] }]).total_cents).toBe(1000);
  });
  it("allocates bill discounts and charges proportionally with exact cents", () => {
    const result = reconciledReceiptSplit({ items: [{ label: "Meal", amount_cents: 1000, participants: ["a"] }, { label: "Drink", amount_cents: 500, participants: ["b"] }], adjustments: [{ label: "Discount", amount_cents: -200 }, { label: "Service", amount_cents: 50 }], total_cents: 1350 });
    expect(result.split).toEqual({ mode: "exact", amounts: [{ user_id: "a", amount_cents: 900 }, { user_id: "b", amount_cents: 450 }] });
  });
  it("rejects unmatched totals, missing assignments and negative final totals", () => {
    const items = [{ label: "Meal", amount_cents: 1000, participants: ["a"] }];
    expect(() => reconciledReceiptSplit({ items, adjustments: [], total_cents: 1001 })).toThrow(/reconcile/);
    expect(() => reconciledReceiptSplit({ items: [{ ...items[0]!, participants: [] }], adjustments: [], total_cents: 1000 })).toThrow(/assign/);
    expect(() => reconciledReceiptSplit({ items, adjustments: [{ label: "Discount", amount_cents: -1100 }], total_cents: -100 })).toThrow();
  });
  it("conserves every cent for shared items and rounding ties", () => {
    for (let total = 1; total <= 200; total++) {
      const result = reconciledReceiptSplit({ items: [{ label: "Shared", amount_cents: 200, participants: ["a", "b", "c"] }], adjustments: [{ label: "Bill adjustment", amount_cents: total - 200 }], total_cents: total });
      expect(result.split.mode === "exact" && result.split.amounts.reduce((sum, share) => sum + share.amount_cents, 0)).toBe(total);
    }
  });
});
