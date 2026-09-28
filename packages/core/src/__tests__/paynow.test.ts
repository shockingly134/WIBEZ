import { describe, it, expect } from "vitest";
import {
  crc16, tlv, amountField, normaliseMobile, normaliseUen, normaliseReference,
  buildPayNowPayload, parseEmvQr, verifyPayNowPayload, paymentReference, SGD, SG,
  settlementReference,
  shareReference,
} from "../paynow";

describe("CRC-16/CCITT-FALSE", () => {
  it("matches the standard check vector", () => {
    // The published check value for this algorithm over "123456789".
    expect(crc16("123456789")).toBe("29B1");
  });

  it("is four uppercase hex characters, padded", () => {
    for (const s of ["", "a", "WIBEZ", "0".repeat(200)]) {
      expect(crc16(s)).toMatch(/^[0-9A-F]{4}$/);
    }
  });

  it("changes when any byte changes", () => {
    expect(crc16("WIBEZ-A1")).not.toBe(crc16("WIBEZ-A2"));
  });
});

describe("TLV encoding", () => {
  it("writes the length as two digits", () => {
    expect(tlv("00", "01")).toBe("000201");
    expect(tlv("59", "WIBEZ")).toBe("5905WIBEZ");
  });

  it("refuses a value longer than a two-digit length can describe", () => {
    expect(() => tlv("59", "x".repeat(100))).toThrow(/99/);
  });
});

describe("amounts", () => {
  it("renders integer cents as a plain decimal", () => {
    expect(amountField(9600)).toBe("96.00");
    expect(amountField(5)).toBe("0.05");
    expect(amountField(0)).toBe("0.00");
    expect(amountField(123456)).toBe("1234.56");
  });

  it("refuses anything that is not whole cents", () => {
    expect(() => amountField(12.5)).toThrow();
    expect(() => amountField(-100)).toThrow();
  });
});

describe("proxies", () => {
  it("accepts a Singapore mobile in the forms people actually type", () => {
    for (const raw of ["91234567", "+65 9123 4567", "6591234567", "+6591234567"]) {
      expect(normaliseMobile(raw)).toBe("+6591234567");
    }
  });

  it("refuses a number that is not a Singapore mobile", () => {
    for (const bad of ["12345678", "+441234567890", "9123456", "512345678"]) {
      expect(() => normaliseMobile(bad)).toThrow();
    }
  });

  it("accepts a UEN and upper-cases it", () => {
    expect(normaliseUen("202012345k")).toBe("202012345K");
    expect(normaliseUen("T08LL1234A")).toBe("T08LL1234A");
  });

  it("refuses something that is not a UEN", () => {
    for (const bad of ["1234", "202012345K-", "this is not a uen"]) {
      expect(() => normaliseUen(bad)).toThrow();
    }
  });
});

describe("references", () => {
  it("strips what bank apps mangle and caps the length", () => {
    expect(normaliseReference("wibez a1b2!")).toBe("WIBEZA1B2");
    expect(normaliseReference("x".repeat(50))).toHaveLength(25);
  });

  it("refuses an empty reference — reconciliation depends on it", () => {
    expect(() => normaliseReference("!!!")).toThrow();
  });

  it("derives a collision-proof reference from the request", () => {
    const a = paymentReference("6f722ea4-569a-4efa-bee4-c1d000179d28");
    const b = paymentReference("cdcbf1a9-20a8-4b1d-975f-f223b02ec224");
    expect(a).not.toBe(b);
    expect(a.startsWith("WIBEZ-A")).toBe(true);
    expect(a.length).toBeLessThanOrEqual(25);
  });

  it("distinguishes a deposit from an activity payment", () => {
    const id = "6f722ea4-569a-4efa-bee4-c1d000179d28";
    expect(paymentReference(id, "deposit")).not.toBe(paymentReference(id, "activity"));
  });
});

describe("the payload", () => {
  const base = {
    proxy: { kind: "uen", value: "202012345K" } as const,
    amount_cents: 9600,
    reference: "WIBEZ-A1B2C3D4",
    merchant_name: "WIBEZ",
  };

  it("passes its own checksum", () => {
    expect(verifyPayNowPayload(buildPayNowPayload(base))).toBe(true);
  });

  it("fails the checksum if a single character is altered", () => {
    // The whole point of the CRC: a misread QR must not look like a valid one.
    const payload = buildPayNowPayload(base);
    const tampered = payload.replace("5405", "5406");
    expect(verifyPayNowPayload(tampered)).toBe(false);
  });

  it("carries the fields a bank app reads", () => {
    const f = parseEmvQr(buildPayNowPayload(base));
    expect(f["00"]).toBe("01");
    expect(f["53"]).toBe(SGD);
    expect(f["58"]).toBe(SG);
    expect(f["54"]).toBe("96.00");
    expect(f["59"]).toBe("WIBEZ");
  });

  it("marks itself dynamic, one code per transaction", () => {
    // A static code would make the reference meaningless for reconciliation.
    expect(parseEmvQr(buildPayNowPayload(base))["01"]).toBe("12");
  });

  it("nests the PayNow identifier and proxy under tag 26", () => {
    const merchant = parseEmvQr(buildPayNowPayload(base))["26"]!;
    const inner = parseEmvQr(merchant);
    expect(inner["00"]).toBe("SG.PAYNOW");
    expect(inner["01"]).toBe("2");
    expect(inner["02"]).toBe("202012345K");
  });

  it("uses proxy type 0 for a mobile number", () => {
    const merchant = parseEmvQr(buildPayNowPayload({
      ...base, proxy: { kind: "mobile", value: "91234567" },
    }))["26"]!;
    const inner = parseEmvQr(merchant);
    expect(inner["01"]).toBe("0");
    expect(inner["02"]).toBe("+6591234567");
  });

  it("fixes the amount by default", () => {
    // An editable amount invites the payer to type something else, and turns
    // reconciliation into guesswork.
    const inner = parseEmvQr(parseEmvQr(buildPayNowPayload(base))["26"]!);
    expect(inner["03"]).toBe("0");
  });

  it("carries an expiry when the quote has one", () => {
    const inner = parseEmvQr(parseEmvQr(buildPayNowPayload({
      ...base, expires_at: new Date("2026-09-20T00:00:00Z"),
    }))["26"]!);
    expect(inner["04"]).toBe("20260920");
  });

  it("puts the reference where a bank app will show it", () => {
    const additional = parseEmvQr(buildPayNowPayload(base))["62"]!;
    expect(parseEmvQr(additional)["01"]).toBe("WIBEZ-A1B2C3D4");
  });

  it("truncates a long merchant name rather than producing an invalid field", () => {
    const f = parseEmvQr(buildPayNowPayload({ ...base, merchant_name: "W".repeat(60) }));
    expect(f["59"]!.length).toBeLessThanOrEqual(25);
    expect(verifyPayNowPayload(buildPayNowPayload({ ...base, merchant_name: "W".repeat(60) })))
      .toBe(true);
  });

  it("is deterministic for the same request", () => {
    expect(buildPayNowPayload(base)).toBe(buildPayNowPayload(base));
  });

  it("refuses to build for an invalid proxy rather than emitting a dead QR", () => {
    expect(() => buildPayNowPayload({ ...base, proxy: { kind: "uen", value: "nope" } }))
      .toThrow();
  });
});

describe("references", () => {
  const REQUEST = "a87c4c23-5630-44fc-9f12-0b5e1d7a4e91";
  const SETTLEMENT = "3f9a11bc-7d02-4e55-8a31-c40b9e6d2f77";
  const PAYMENT = "9c2e04af-11d8-4b76-a0e3-5d81f6b7c209";

  it("keeps money WIBEZ receives and money it never sees apart", () => {
    // The admin reconciles WIBEZ- references against a bank statement. A peer
    // transfer WIBEZ did not receive must never wear one.
    expect(paymentReference(REQUEST)).toBe("WIBEZ-AA87C4C23");
    expect(settlementReference(SETTLEMENT)).toBe("SPLIT-3F9A11BC");
    expect(shareReference(PAYMENT)).toBe("WIBEZ-S9C2E04AF");
  });

  it("gives each member's share its own reference", () => {
    // payments.reference is uniquely indexed, so two members paying the same
    // request must not derive the same string. paymentReference would.
    const a = shareReference("11111111-0000-0000-0000-000000000000");
    const b = shareReference("22222222-0000-0000-0000-000000000000");
    expect(a).not.toBe(b);
    expect(paymentReference(REQUEST)).toBe(paymentReference(REQUEST));
  });

  it("stays short enough for a bank app to show all of it", () => {
    expect(settlementReference(SETTLEMENT).length).toBeLessThanOrEqual(25);
    expect(shareReference(PAYMENT).length).toBeLessThanOrEqual(25);
  });
});
