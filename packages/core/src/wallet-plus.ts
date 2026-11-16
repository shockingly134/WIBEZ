import { z } from "zod";
import { MAX_EXPENSE_CENTS, splitExpense, type SplitInput, type SplitItem } from "./split";

export const WALLET_CATEGORIES = ["Food", "Transport", "Activities", "Shopping", "Travel", "Home", "Other"] as const;
const uuid = z.string().uuid();
const amount = z.number().int().positive().max(MAX_EXPENSE_CENTS);
export const WalletSplitSchema: z.ZodType<SplitInput> = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("equal"), participants: z.array(uuid).min(1).max(50) }),
  z.object({ mode: z.literal("exact"), amounts: z.array(z.object({ user_id: uuid, amount_cents: z.number().int().nonnegative() })).min(1).max(50) }),
  z.object({ mode: z.literal("percent"), parts: z.array(z.object({ user_id: uuid, basis_points: z.number().int().nonnegative() })).min(1).max(50) }),
  z.object({ mode: z.literal("shares"), weights: z.array(z.object({ user_id: uuid, weight: z.number().int().positive() })).min(1).max(50) }),
  z.object({ mode: z.literal("adjustment"), participants: z.array(uuid).min(1).max(50), adjustments: z.array(z.object({ user_id: uuid, delta_cents: z.number().int() })).max(50) }),
  z.object({ mode: z.literal("itemised"), items: z.array(z.object({ label: z.string().trim().min(1).max(80), amount_cents: amount, participants: z.array(uuid).min(1).max(50) })).min(1).max(100) }),
]);
export const WalletExpenseSchema = z.object({
  group_id: uuid, request_id: uuid.nullish(), paid_by: uuid.nullish(),
  description: z.string().trim().min(1).max(140), total_cents: amount,
  spent_at: z.string().datetime({ offset: true }), split: WalletSplitSchema,
  category: z.enum(WALLET_CATEGORIES).default("Other"),
  receipt_id: uuid.nullish(), supersedes: uuid.nullish(),
  correction_reason: z.string().trim().min(3).max(280).nullish(),
  idempotency_key: z.string().min(8).max(100),
  foreign: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), amount_minor: amount, rate_id: uuid }).nullish(),
  receipt_itemisation: z.object({ items: z.array(z.object({ label: z.string().trim().min(1).max(80), amount_cents: amount, participants: z.array(uuid).min(1).max(50) })).min(1).max(100), adjustments: z.array(z.object({ label: z.string().trim().min(1).max(80), amount_cents: z.number().int().min(-MAX_EXPENSE_CENTS).max(MAX_EXPENSE_CENTS) })).max(30), total_cents: amount }).nullish(),
  itemisation: z.object({ items: z.array(z.object({ label: z.string().trim().min(1).max(80), amount_cents: amount, participants: z.array(uuid).min(1).max(50) })).min(1).max(100), service_basis_points: z.number().int().min(0).max(10000), gst_basis_points: z.number().int().min(0).max(10000) }).nullish(),
}).superRefine((value, ctx) => {
  if (value.supersedes && !value.correction_reason) ctx.addIssue({ code: "custom", path: ["correction_reason"], message: "Explain why this expense is being corrected" });
});
export type WalletExpenseInput = z.input<typeof WalletExpenseSchema>;
export const WalletBudgetSchema = z.object({
  id: uuid.optional(), label: z.string().trim().min(1).max(80),
  group_id: uuid.nullish(), request_id: uuid.nullish(), category: z.enum(WALLET_CATEGORIES).nullish(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), limit_cents: amount,
  warning_percent: z.number().int().min(1).max(100).default(80),
});
export type WalletBudget = z.infer<typeof WalletBudgetSchema> & { id: string; spent_cents: number; warning: boolean };
export type WalletExpense = {
  collected_by: "member" | "wibez";
  id: string; group_id: string; request_id: string | null; group_name: string; description: string;
  total_cents: number; your_share_cents: number; spent_at: string; paid_by_name: string;
  category: string; currency: string | null; original_minor: number | null; rate_date: string | null;
  supersedes: string | null; receipt_id: string | null;
};
export type WalletRate = { id: string; currency: string; rate_date: string; numerator: string; denominator: string; minor_digits: number; source: string };
export type WalletTemplate = { id: string; group_id: string; label: string; split: SplitInput; category: string };
export type WalletRecurring = { id: string; label: string; cadence: "weekly" | "monthly"; next_at: string; paused: boolean; expense: WalletExpenseInput };
export type WalletDraft = { id: string; label: string; expense: WalletExpenseInput; created_at: string };
export type WalletOverview = {
  expenses: WalletExpense[]; personal_spent_cents: number; expense_count: number;
  categories: { category: string; amount_cents: number }[];
  months: { month: string; amount_cents: number }[];
  budgets: WalletBudget[]; templates: WalletTemplate[]; recurring: WalletRecurring[]; drafts: WalletDraft[];
};
export type WalletFilters = { q?: string; group_id?: string; category?: string; month?: string };
export type ReceiptEvidence = { text: string; confidence: number | null; page: number | null; uncertain: boolean };
export type ReceiptField<T> = { value: T; evidence: ReceiptEvidence };
export type ReceiptExtraction = {
  merchant: ReceiptField<string> | null; date: ReceiptField<string> | null; currency: ReceiptField<string> | null;
  total: ReceiptField<number> | null;
  items: { id: string; label: string; quantity: string | null; amount_cents: number | null; evidence: ReceiptEvidence }[];
  adjustments: { label: string; amount_cents: number | null; kind: "charge" | "discount"; evidence: ReceiptEvidence }[];
  warnings: string[];
};
export type ReceiptResult = { attached_expense_id: string | null; provider: "local" | "google_document_ai"; structured: ReceiptExtraction | null; id: string; group_id: string | null; mime_type: string; status: "queued" | "processing" | "ready" | "failed"; error: string | null; text: string | null; lines: { label: string; amount_cents: number }[]; created_at: string };
export type WalletRevision = { expense_id: string; supersedes: string | null; description: string; total_cents: number; voided_at: string | null; created_at: string; reason: string | null; actor_name: string };
export type ImportRow = { index: number; date: string; description: string; amount_cents: number; fingerprint: string; duplicate: boolean };
export type ImportPreview = { id: string; rows: ImportRow[]; warnings: string[] };
type Request = <T>(method: string, path: string, body?: unknown) => Promise<T>;
function query(filters: WalletFilters = {}) {
  const pairs = Object.entries(filters).filter(([, value]) => !!value).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value!)}`);
  return pairs.length ? `?${pairs.join("&")}` : "";
}
export function createWalletPlusClient(request: Request) {
  return {
    overview: (filters?: WalletFilters) => request<WalletOverview>("GET", `/wallet/overview${query(filters)}`),
    saveExpense: (body: WalletExpenseInput) => request<{ id: string; replayed: boolean }>("POST", "/wallet/expenses", body),
    revisionHistory: (id: string) => request<WalletRevision[]>("GET", `/wallet/expenses/${id}/history`),
    expenseDraft: (id: string) => request<WalletExpenseInput>("GET", `/wallet/expenses/${id}/draft`),
    saveBudget: (body: z.input<typeof WalletBudgetSchema>) => request<{ id: string }>("POST", "/wallet/budgets", body),
    deleteBudget: (id: string) => request<{ deleted: boolean }>("DELETE", `/wallet/budgets/${id}`),
    saveTemplate: (body: { id?: string; group_id: string; label: string; split: SplitInput; category: string }) => request<{ id: string }>("POST", "/wallet/templates", body),
    deleteTemplate: (id: string) => request<{ deleted: boolean }>("DELETE", `/wallet/templates/${id}`),
    saveRecurring: (body: { label: string; cadence: "weekly" | "monthly"; next_at: string; expense: WalletExpenseInput }) => request<{ id: string }>("POST", "/wallet/recurring", body),
    pauseRecurring: (id: string, paused: boolean) => request<{ id: string }>("PATCH", `/wallet/recurring/${id}`, { paused }),
    deleteDraft: (id: string) => request<{ deleted: boolean }>("DELETE", `/wallet/drafts/${id}`),
    previewImport: (body: { csv: string; group_id: string; participant_ids: string[] }) => request<ImportPreview>("POST", "/wallet/imports/preview", body),
    confirmImport: (id: string, indexes: number[]) => request<{ created: string[]; skipped: number }>("POST", `/wallet/imports/${id}/confirm`, { indexes }),
    uploadReceipt: (body: { base64: string; mime_type: "image/jpeg" | "image/png" | "application/pdf"; group_id?: string; cloud_processing_consent?: boolean }) => request<ReceiptResult>("POST", "/wallet/receipts", body),
    receipt: (id: string) => request<ReceiptResult>("GET", `/wallet/receipts/${id}`),
    receipts: () => request<ReceiptResult[]>("GET", "/wallet/receipts"),
    receiptImage: (id: string) => request<{ base64: string; mime_type: string }>("GET", `/wallet/receipts/${id}/image`),
    deleteReceipt: (id: string) => request<{ deleted: boolean }>("DELETE", `/wallet/receipts/${id}`),
    rate: (currency: string, date: string) => request<WalletRate>("GET", `/wallet/rates/${encodeURIComponent(currency)}?date=${encodeURIComponent(date)}`),
    exportCsv: (filters?: WalletFilters) => request<{ filename: string; csv: string }>("GET", `/wallet/export${query(filters)}`),
  };
}

/** Decimal input is parsed as digits, never as a floating point money value. */
export function decimalMinor(value: string, digits = 2): number {
  const text = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(text) || digits < 0 || digits > 3) throw new Error("Enter a positive amount using a decimal point");
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > digits) throw new Error(`Use at most ${digits} decimal places`);
  const result = BigInt(whole!) * 10n ** BigInt(digits) + BigInt(fraction.padEnd(digits, "0") || "0");
  if (result <= 0n || result > BigInt(MAX_EXPENSE_CENTS)) throw new Error("Amount is out of range");
  return Number(result);
}
export function decimalRatio(value: string): { numerator: string; denominator: string } {
  if (!/^\d{1,14}(?:\.\d{1,12})?(?:[eE][+-]?\d{1,2})?$/.test(value)) throw new Error("Unsupported exchange rate");
  const [coefficient, exponentText = "0"] = value.toLowerCase().split("e");
  const exponent = Number(exponentText);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > 12) throw new Error("Unsupported exchange rate");
  const [whole, fraction = ""] = coefficient!.split(".");
  let numerator = BigInt(`${whole}${fraction}`);
  if (numerator <= 0n) throw new Error("Exchange rate must be positive");
  const scale = fraction.length - exponent;
  if (scale < 0) numerator *= 10n ** BigInt(-scale);
  return { numerator: numerator.toString(), denominator: (10n ** BigInt(Math.max(0, scale))).toString() };
}
/** Round half up once, then lock the resulting SGD cents in the ledger. */
export function convertToSgd(minor: number, rate: Pick<WalletRate, "numerator" | "denominator" | "minor_digits">): number {
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new Error("Invalid foreign amount");
  const numerator = BigInt(minor) * BigInt(rate.numerator) * 100n;
  const denominator = BigInt(rate.denominator) * 10n ** BigInt(rate.minor_digits);
  if (denominator <= 0n || numerator <= 0n) throw new Error("Invalid exchange rate");
  const result = (numerator * 2n + denominator) / (denominator * 2n);
  if (result <= 0n || result > BigInt(MAX_EXPENSE_CENTS)) throw new Error("Converted amount is out of range");
  return Number(result);
}
/** Shared items are apportioned by the existing cent-conserving splitter. */
export function receiptSplit(items: readonly SplitItem[], serviceBasisPoints = 0, gstBasisPoints = 0): { total_cents: number; split: SplitInput } {
  for (const value of [serviceBasisPoints, gstBasisPoints]) if (!Number.isInteger(value) || value < 0 || value > 10000) throw new Error("Invalid tax or service percentage");
  const subtotal = items.reduce((sum, item) => sum + item.amount_cents, 0);
  if (!Number.isSafeInteger(subtotal) || subtotal <= 0) throw new Error("Add receipt items first");
  const service = Number((BigInt(subtotal) * BigInt(serviceBasisPoints) + 5000n) / 10000n);
  const gst = Number((BigInt(subtotal + service) * BigInt(gstBasisPoints) + 5000n) / 10000n);
  const base = splitExpense({ total_cents: subtotal, input: { mode: "itemised", items } });
  if (!base.ok) throw new Error(base.detail);
  const total = subtotal + service + gst;
  if (total > MAX_EXPENSE_CENTS) throw new Error("Amount is out of range");
  // Proportional charges use BigInt so even an int4-sized bill stays exact.
  const shares = base.shares.map((share) => {
    const n = BigInt(total) * BigInt(share.amount_cents);
    return { user_id: share.user_id, amount_cents: Number(n / BigInt(subtotal)), remainder: n % BigInt(subtotal) };
  });
  let remainder = total - shares.reduce((sum, share) => sum + share.amount_cents, 0);
  const ordered = [...shares].sort((a, b) => a.remainder === b.remainder ? a.user_id.localeCompare(b.user_id) : a.remainder > b.remainder ? -1 : 1);
  for (const share of ordered) { if (remainder <= 0) break; share.amount_cents++; remainder--; }
  return { total_cents: total, split: { mode: "exact", amounts: shares.map(({ user_id, amount_cents }) => ({ user_id, amount_cents })) } };
}
/** Reviewed signed bill adjustments are apportioned with largest remainders, once. */
export function reconciledReceiptSplit(input: { items: readonly SplitItem[]; adjustments: readonly { label: string; amount_cents: number }[]; total_cents: number }): { total_cents: number; split: SplitInput } {
  const { items, adjustments, total_cents } = input;
  if (!items.length || items.length > 100 || adjustments.length > 30) throw new Error("Add and assign every receipt item");
  for (const item of items) if (!Number.isSafeInteger(item.amount_cents) || item.amount_cents <= 0 || !item.participants.length) throw new Error("Add and assign every receipt item");
  for (const adjustment of adjustments) if (!Number.isSafeInteger(adjustment.amount_cents) || Math.abs(adjustment.amount_cents) > MAX_EXPENSE_CENTS) throw new Error("Invalid receipt adjustment");
  const subtotal = items.reduce((sum, item) => sum + item.amount_cents, 0);
  if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(total_cents) || total_cents <= 0 || total_cents > MAX_EXPENSE_CENTS || subtotal + adjustments.reduce((sum, item) => sum + item.amount_cents, 0) !== total_cents) throw new Error("Receipt items and adjustments must reconcile to the reviewed total");
  const base = splitExpense({ total_cents: subtotal, input: { mode: "itemised", items } });
  if (!base.ok) throw new Error(base.detail);
  const shares = base.shares.map((share) => { const n = BigInt(total_cents) * BigInt(share.amount_cents); return { user_id: share.user_id, amount_cents: Number(n / BigInt(subtotal)), remainder: n % BigInt(subtotal) }; });
  let remaining = total_cents - shares.reduce((sum, share) => sum + share.amount_cents, 0);
  for (const share of [...shares].sort((a, b) => a.remainder === b.remainder ? a.user_id.localeCompare(b.user_id) : a.remainder > b.remainder ? -1 : 1)) { if (remaining-- <= 0) break; share.amount_cents++; }
  return { total_cents, split: { mode: "exact", amounts: shares.map(({ user_id, amount_cents }) => ({ user_id, amount_cents })) } };
}
export function csvCell(value: unknown): string {
  // Spreadsheet formula injection matters even for an expense description.
  const raw = String(value ?? "");
  const safe = ["=", "+", "@", "-"].includes(raw.trimStart()[0] ?? "") ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
/** RFC4180 fields, bounded by the route. No evaluation or separator guessing. */
export function parseExpenseCsv(csv: string): { date: string; description: string; amount_cents: number }[] {
  const records: string[][] = []; let record: string[] = []; let field = ""; let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i]!;
    if (ch === '"') { if (quoted && csv[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (ch === "," && !quoted) { record.push(field); field = ""; }
    else if ((ch === "\n" || ch === "\r") && !quoted) { if (ch === "\r" && csv[i + 1] === "\n") i++; record.push(field); if (record.some((v) => v.trim())) records.push(record); field = ""; record = []; }
    else field += ch;
  }
  if (quoted) throw new Error("CSV has an unfinished quoted field");
  record.push(field); if (record.some((v) => v.trim())) records.push(record);
  const header = records.shift()?.map((v) => v.trim().toLowerCase().replace(/^\uFEFF/, "")) ?? [];
  const date = header.indexOf("date"), description = header.indexOf("description"), amount = header.indexOf("amount");
  if ([date, description, amount].some((index) => index < 0)) throw new Error("CSV needs date, description, amount columns; amount is SGD");
  if (records.length > 200) throw new Error("Import at most 200 expenses at a time");
  return records.map((row, index) => {
    const dateText = row[date]?.trim() ?? ""; const label = row[description]?.trim() ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) || new Date(`${dateText}T00:00:00Z`).toISOString().slice(0, 10) !== dateText) throw new Error(`Row ${index + 2}: use a real YYYY-MM-DD date`);
    if (!label || label.length > 140) throw new Error(`Row ${index + 2}: description must be 1–140 characters`);
    return { date: dateText, description: label, amount_cents: decimalMinor(row[amount]?.trim() ?? "") };
  });
}
