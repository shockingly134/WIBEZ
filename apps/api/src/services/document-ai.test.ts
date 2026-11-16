import { describe, expect, it } from "vitest";
import { parseDocumentAiReceipt, processDocumentAiReceipt } from "./document-ai";

describe("Google receipt suggestions", () => {
  it("preserves normalized money, quantities, source evidence and uncertainty", () => {
    const result = parseDocumentAiReceipt({ entities: [
      { type: "supplier_name", mentionText: "Cafe", confidence: 0.99 },
      { type: "receipt_date", mentionText: "15 Nov", normalizedValue: { dateValue: { year: 2026, month: 11, day: 15 } } },
      { type: "currency", mentionText: "SGD" },
      { type: "total_amount", mentionText: "$12.35", normalizedValue: { moneyValue: { units: "12", nanos: 350000000 } } },
      { type: "line_item", properties: [{ type: "line_item/description", mentionText: "Tea" }, { type: "line_item/quantity", mentionText: "2" }, { type: "line_item/amount", mentionText: "12.35", confidence: 0.7, pageAnchor: { pageRefs: [{ page: "0" }] }, normalizedValue: { moneyValue: { units: "12", nanos: 350000000 } } }] },
    ] });
    expect(result.total?.value).toBe(1235); expect(result.date?.value).toBe("2026-11-15");
    expect(result.items[0]).toMatchObject({ quantity: "2", amount_cents: 1235, evidence: { text: "12.35", page: 1, uncertain: true } });
    expect(result.adjustments).toEqual([]);
  });
  it("leaves ambiguous and subcent amounts for manual review", () => {
    const result = parseDocumentAiReceipt({ entities: [{ type: "total_amount", mentionText: "1,234" }, { type: "line_item", properties: [{ type: "line_item/amount", normalizedValue: { moneyValue: { units: "1", nanos: 1 } } }] }] });
    expect(result.total).toBeNull(); expect(result.items[0]?.amount_cents).toBeNull(); expect(result.warnings.join(" ")).toContain("manually");
  });
  it("reports a reconciliation warning instead of inventing charges", () => {
    const result = parseDocumentAiReceipt({ entities: [{ type: "total_amount", mentionText: "12.00" }, { type: "line_item", properties: [{ type: "line_item/amount", mentionText: "10.00" }] }] });
    expect(result.adjustments).toEqual([]); expect(result.warnings.join(" ")).toContain("do not match");
  });
  it("fails safely before requesting credentials for an unconfigured processor", async () => {
    const previous = process.env.GOOGLE_DOCUMENT_AI_PROCESSOR; delete process.env.GOOGLE_DOCUMENT_AI_PROCESSOR;
    try { await expect(processDocumentAiReceipt(Buffer.from("private receipt"), "image/png")).rejects.toThrow("processor unavailable"); }
    finally { if (previous !== undefined) process.env.GOOGLE_DOCUMENT_AI_PROCESSOR = previous; }
  });
});
