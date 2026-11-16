import { createSign } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { ReceiptEvidence, ReceiptExtraction, ReceiptField } from "@wibez/core";

// Only a configured Google endpoint is contacted. Neither documents nor credentials are logged.
type Entity = { type?: string; mentionText?: string; confidence?: number; pageAnchor?: { pageRefs?: { page?: string }[] }; normalizedValue?: { text?: string; moneyValue?: { units?: string; nanos?: number; currencyCode?: string }; dateValue?: { year?: number; month?: number; day?: number } }; properties?: Entity[] };
type Document = { text?: string; entities?: Entity[] };
function evidence(entity: Entity): ReceiptEvidence {
  const confidence = typeof entity.confidence === "number" && Number.isFinite(entity.confidence) ? entity.confidence : null;
  const page = entity.pageAnchor?.pageRefs?.[0]?.page;
  return { text: (entity.mentionText ?? "").slice(0, 500), confidence, page: page != null && /^\d+$/.test(page) ? Number(page) + 1 : null, uncertain: confidence == null || confidence < 0.9 };
}
function money(entity?: Entity): number | null {
  if (!entity) return null;
  const value = entity.normalizedValue?.moneyValue;
  if (value) {
    try {
      const nanos = BigInt(value.nanos ?? 0); const units = BigInt(value.units ?? "0");
      // Cents cannot represent fractions smaller than one cent. Leave these for manual review.
      if (nanos % 10_000_000n !== 0n) return null;
      const cents = units * 100n + nanos / 10_000_000n;
      return cents >= 0n && cents <= 2_000_000_000n ? Number(cents) : null;
    } catch { return null; }
  }
  const text = (entity.normalizedValue?.text ?? entity.mentionText ?? "").trim();
  const match = text.match(/^(?:[A-Z]{3}\s*|[S$€£¥]\s*\$?)?(\d{1,7})(?:\.(\d{1,2}))?$/);
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
}
export function parseDocumentAiReceipt(document: Document): ReceiptExtraction {
  const entities = (document.entities ?? []).slice(0, 500);
  const find = (...names: string[]) => entities.find((entity) => names.includes(entity.type ?? ""));
  const textField = (entity?: Entity): ReceiptField<string> | null => { const value = (entity?.normalizedValue?.text ?? entity?.mentionText ?? "").slice(0, 200); return entity && value ? { value, evidence: evidence(entity) } : null; };
  const total = find("total_amount"); const totalValue = money(total);
  const date = find("receipt_date", "expense_date");
  const normalizedDate = date?.normalizedValue?.dateValue;
  const dateField = textField(date);
  if (dateField && normalizedDate?.year && normalizedDate.month && normalizedDate.day) dateField.value = `${normalizedDate.year}-${String(normalizedDate.month).padStart(2, "0")}-${String(normalizedDate.day).padStart(2, "0")}`;
  const items = entities.filter((entity) => entity.type === "line_item").slice(0, 100).map((entity, index) => {
    const property = (suffix: string) => entity.properties?.find((p) => p.type?.split("/").pop() === suffix);
    return { id: `line-${index + 1}`, label: (property("description")?.mentionText ?? entity.mentionText ?? "Unclear item").slice(0, 80), quantity: property("quantity")?.mentionText?.slice(0, 30) ?? null, amount_cents: money(property("amount")), evidence: evidence(property("amount") ?? entity) };
  });
  const adjustments = entities.filter((entity) => ["total_tax_amount", "tip_amount", "service_charge", "discount_amount"].includes(entity.type ?? "")).map((entity) => ({ label: entity.type!.replaceAll("_", " "), amount_cents: money(entity), kind: entity.type === "discount_amount" ? "discount" as const : "charge" as const, evidence: evidence(entity) }));
  const warnings = ["Review every extracted field and assign every item before saving. Charges and discounts are suggestions, never defaults."];
  if (!items.length || items.some((item) => item.amount_cents == null) || totalValue == null) warnings.push("Some amounts are missing or unreadable. Complete the receipt manually.");
  if (items.length && totalValue != null && items.every((item) => item.amount_cents != null) && adjustments.every((item) => item.amount_cents != null) && items.reduce((sum, item) => sum + item.amount_cents!, 0) + adjustments.reduce((sum, item) => sum + (item.kind === "discount" ? -1 : 1) * item.amount_cents!, 0) !== totalValue) warnings.push("Items and adjustments do not match the printed total. Reconcile the difference before saving.");
  return { merchant: textField(find("supplier_name")), date: dateField, currency: textField(find("currency")), total: total && totalValue != null ? { value: totalValue, evidence: evidence(total) } : null, items, adjustments, warnings };
}
async function accessToken(): Promise<string> {
  // Dedicated credentials avoid reusing Firebase credentials or accepting a client token.
  const raw = process.env.GOOGLE_DOCUMENT_AI_CREDENTIALS_JSON ?? (process.env.GOOGLE_APPLICATION_CREDENTIALS ? await readFile(process.env.GOOGLE_APPLICATION_CREDENTIALS, "utf8") : "");
  const credentials = JSON.parse(raw) as { client_email?: string; private_key?: string };
  if (!credentials.client_email || !credentials.private_key) throw new Error("Document AI credentials unavailable");
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ iss: credentials.client_email, scope: "https://www.googleapis.com/auth/cloud-platform", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 300 })}`;
  const signer = createSign("RSA-SHA256"); signer.update(body); signer.end();
  const assertion = `${body}.${signer.sign(credentials.private_key, "base64url")}`;
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  if (!response.ok) throw new Error("Document AI authentication failed");
  const token = await response.json() as { access_token?: string };
  if (!token.access_token) throw new Error("Document AI authentication failed");
  return token.access_token;
}
export async function processDocumentAiReceipt(bytes: Buffer, mimeType: string): Promise<{ text: string; structured: ReceiptExtraction }> {
  const processor = process.env.GOOGLE_DOCUMENT_AI_PROCESSOR;
  const match = processor?.match(/^projects\/[a-zA-Z0-9-]+\/locations\/([a-z0-9-]+)\/processors\/[a-zA-Z0-9-]+(?:\/processorVersions\/[a-zA-Z0-9._-]+)?$/);
  if (!processor || !match) throw new Error("Document AI processor unavailable");
  const token = await accessToken();
  const response = await fetch(`https://${match[1]}-documentai.googleapis.com/v1/${processor}:process`, { method: "POST", signal: AbortSignal.timeout(75_000), headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ rawDocument: { content: bytes.toString("base64"), mimeType }, skipHumanReview: true }) });
  if (!response.ok) throw new Error("Document AI processing failed");
  const result = await response.json() as { document?: Document };
  if (!result.document) throw new Error("Document AI returned no document");
  return { text: (result.document.text ?? "").slice(0, 30_000), structured: parseDocumentAiReceipt(result.document) };
}
