import { describe, expect, it } from "vitest";
import { convertToSgd } from "./wallet-plus";
import { foreignForSgd, formatForeignMinor, settlementRateLabel, SettlementCreateSchema } from "./settlement-fx";
const usd = { numerator: "13333", denominator: "10000", minor_digits: 2, currency: "USD" };
describe("settlement currency arithmetic", () => {
  it("suggests an exact integer foreign amount and independently previews its SGD value", () => {
    const minor = foreignForSgd(13334, usd);
    expect(minor).toBe(10001);
    expect(convertToSgd(minor, usd)).toBe(13334);
  });
  it("does not promise a full settlement when whole-yen rounding leaves a difference", () => {
    const jpy = { numerator: "9", denominator: "1000", minor_digits: 0 };
    expect(foreignForSgd(100, jpy)).toBe(111);
    expect(convertToSgd(111, jpy)).toBe(100);
    expect(convertToSgd(foreignForSgd(100, { numerator: "13", denominator: "100", minor_digits: 0 }), { numerator: "13", denominator: "100", minor_digits: 0 })).toBe(104);
  });
  it("formats ISO zero/two/three digits without float money formatting", () => {
    expect(formatForeignMinor(123, "JPY", 0)).toBe("JPY 123");
    expect(formatForeignMinor(123, "USD", 2)).toBe("USD 1.23");
    expect(formatForeignMinor(123, "KWD", 3)).toBe("KWD 0.123");
    expect(settlementRateLabel(usd)).toBe("1 USD = 1.3333 SGD");
  });
  it("rejects invalid and overflowing estimates", () => {
    expect(() => foreignForSgd(0, usd)).toThrow();
    expect(() => foreignForSgd(2147483647, { numerator: "1", denominator: "10000", minor_digits: 3 })).toThrow();
  });
  it("rejects foreign PayNow while preserving legacy SGD payments", () => {
    const base = { to_user_id: "10000000-0000-4000-8000-000000000001", amount_cents: 100 };
    expect(SettlementCreateSchema.parse(base).method).toBe("paynow");
    expect(SettlementCreateSchema.safeParse({ ...base, foreign: { currency: "USD", amount_minor: 100, rate_id: base.to_user_id, payment_date: "2026-10-22" } }).success).toBe(false);
  });
});
