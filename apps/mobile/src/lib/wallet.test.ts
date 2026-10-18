import { describe, expect, it } from "vitest";
import {
  buildPayNowPayload,
  parseEmvQr,
  verifyPayNowPayload,
} from "../../../../packages/core/src/paynow";
import { walletAmountCents, walletTotals } from "./wallet";

describe("wallet display calculations", () => {
  it("keeps debts to different groups separate from money owed to you", () => {
    expect(
      walletTotals([{ you: 1250 }, { you: -800 }, { you: -100 }, { you: 0 }]),
    ).toEqual({ owed: 1250, owing: 900 });
    expect(walletTotals([])).toEqual({ owed: 0, owing: 0 });
  });
  it("converts decimal input exactly into cents", () => {
    expect(walletAmountCents("10.29")).toBe(1029);
    expect(walletAmountCents(".50")).toBe(50);
    expect(walletAmountCents("12.")).toBe(1200);
    expect(walletAmountCents(" 0.01 ")).toBe(1);
  });
  it("encodes the exact requested amount in a valid PayNow QR", () => {
    const payload = buildPayNowPayload({
      proxy: { kind: "mobile", value: "+6581234567" },
      amount_cents: walletAmountCents("10.29")!,
      reference: "WIBEZ",
      merchant_name: "Test Member",
    });
    expect(parseEmvQr(payload)["54"]).toBe("10.29");
    expect(verifyPayNowPayload(payload)).toBe(true);
  });
  it("rejects negative, zero, fractional-cent, infinite and oversized amounts", () => {
    for (const input of [
      "",
      "0",
      "-1",
      "1.001",
      "1e3",
      "NaN",
      "Infinity",
      "1000000",
      "1,000",
      ".",
    ])
      expect(walletAmountCents(input)).toBeNull();
  });
});
