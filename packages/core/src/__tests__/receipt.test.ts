import { describe, it, expect } from "vitest";
import {
  validateReceiptCopy, assertReceiptCopy, extractFigures,
  formatCents, InventedFigureError,
} from "../receipt";

/** Venue 8400, fee 1200, total 9600, per head 1600. */
const COMPUTED = [8400, 1200, 9600, 1600];

describe("formatCents", () => {
  it("formats cents as Singapore dollars without floats", () => {
    expect(formatCents(0)).toBe("S$0.00");
    expect(formatCents(5)).toBe("S$0.05");
    expect(formatCents(1400)).toBe("S$14.00");
    expect(formatCents(123456)).toBe("S$1,234.56");
  });

  it("handles a negative figure, for a refund line", () => {
    expect(formatCents(-500)).toBe("-S$5.00");
  });
});

describe("extractFigures", () => {
  it("finds every way a model writes money", () => {
    const text = "Total S$96.00, that's $16 each, or SGD 16.00, or 16 dollars.";
    expect(extractFigures(text)).toHaveLength(4);
  });

  it("finds nothing in prose with no figures", () => {
    expect(extractFigures("Meet at the court entrance ten minutes early.")).toEqual([]);
  });
});

describe("validateReceiptCopy", () => {
  it("accepts prose whose every figure was computed", () => {
    const copy = {
      summary: "Two hours of badminton for six. Total S$96.00, S$16.00 each.",
      inclusions: "Court hire S$84.00 and the WIBEZ booking fee of S$12.00.",
    };
    expect(validateReceiptCopy(copy, COMPUTED).valid).toBe(true);
  });

  it("accepts a differently formatted but identical figure", () => {
    const copy = { summary: "That's $16 each, or SGD 16.00 per person." };
    expect(validateReceiptCopy(copy, COMPUTED).valid).toBe(true);
  });

  it("rejects a figure the model invented", () => {
    const copy = { summary: "Total S$96.00, and a S$5.00 deposit is included." };
    const r = validateReceiptCopy(copy, COMPUTED);
    expect(r.valid).toBe(false);
    expect(r.invented).toContain("S$5.00");
  });

  it("rejects a plausible near-miss, not only a wild number", () => {
    const r = validateReceiptCopy({ summary: "S$96.50 in total." }, COMPUTED);
    expect(r.valid).toBe(false);
  });

  it("rejects a rounded figure that no line item actually equals", () => {
    const r = validateReceiptCopy({ summary: "About S$100 all in." }, COMPUTED);
    expect(r.valid).toBe(false);
    expect(r.invented).toContain("S$100");
  });

  it("accepts prose with no figures at all", () => {
    const copy = { instructions: "Meet at the court entrance ten minutes early." };
    expect(validateReceiptCopy(copy, COMPUTED).valid).toBe(true);
  });

  it("accepts an array of sections as well as a record", () => {
    expect(validateReceiptCopy(["Total S$96.00."], COMPUTED).valid).toBe(true);
  });

  it("reports every invented figure, not only the first", () => {
    const r = validateReceiptCopy(
      { a: "S$5.00 deposit", b: "S$7.50 surcharge" }, COMPUTED,
    );
    expect(r.invented).toHaveLength(2);
  });

  it("rejects everything when nothing was computed", () => {
    expect(validateReceiptCopy({ summary: "S$96.00" }, []).valid).toBe(false);
  });
});

describe("assertReceiptCopy", () => {
  it("stays silent on valid copy", () => {
    expect(() => assertReceiptCopy({ s: "S$16.00 each." }, COMPUTED)).not.toThrow();
  });

  it("throws InventedFigureError naming the figures", () => {
    try {
      assertReceiptCopy({ s: "A S$5.00 deposit applies." }, COMPUTED);
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(InventedFigureError);
      expect((e as InventedFigureError).invented).toEqual(["S$5.00"]);
    }
  });
});
