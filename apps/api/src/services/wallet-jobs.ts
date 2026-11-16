import { processDocumentAiReceipt } from "./document-ai";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decimalMinor, type WalletExpenseInput } from "@wibez/core";
import { sql } from "../db";
import { walletBudgets } from "./wallet-plus";
import { enqueueNotification } from "./notification-delivery";

/** OCR only suggests editable lines. It never writes money or assigns people. */
export function receiptLines(text: string): { label: string; amount_cents: number }[] {
  const lines: { label: string; amount_cents: number }[] = [];
  for (const raw of text.split(/\r?\n/).slice(0, 300)) {
    const match = raw.trim().match(/^(.{1,80}?)\s+(?:S?\$\s*)?(\d{1,7}\.\d{2})\s*$/);
    if (!match || /\b(total|subtotal|sub total|gst|tax|service|change|cash|visa|mastercard|balance|rounding)\b/i.test(match[1]!)) continue;
    try { lines.push({ label: match[1]!.trim(), amount_cents: decimalMinor(match[2]!) }); } catch { /* Uncertain OCR numbers remain in the raw text for review. */ }
    if (lines.length === 100) break;
  }
  return lines;
}
export function nextRecurringDate(from: Date, cadence: "weekly" | "monthly", anchorDay?: number): Date {
  if (cadence === "weekly") return new Date(from.getTime() + 7 * 86400_000);
  // Singapore has no DST. Preserve local time and clamp end-of-month dates.
  const result = new Date(from.getTime() + 8 * 3600_000); const day = anchorDay ?? result.getUTCDate();
  result.setUTCDate(1); result.setUTCMonth(result.getUTCMonth() + 1);
  const last = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, last)); return new Date(result.getTime() - 8 * 3600_000);
}
async function scanOneReceipt() {
  const receipt = await sql.begin(async (tx) => {
    const [row] = await tx`SELECT r.id,r.image_bytes,r.user_id,r.provider,r.mime_type,r.cloud_consented_at FROM wallet_receipts r JOIN users u ON u.id=r.user_id
      WHERE u.deleted_at IS NULL AND (r.status='queued' OR (r.status='processing' AND r.started_at<now()-interval '5 minutes' AND r.attempts<3))
      ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED`;
    if (row) await tx`UPDATE wallet_receipts SET status='processing',started_at=now(),attempts=attempts+1,error=NULL WHERE id=${row.id}`;
    return row;
  });
  if (!receipt) return;
  let worker: { recognize: (image: Buffer) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  try {
    if (receipt.provider === "google_document_ai") {
      if (!receipt.cloud_consented_at) throw new Error("Cloud processing consent missing");
      const result = await processDocumentAiReceipt(receipt.image_bytes as Buffer, receipt.mime_type as string);
      const saved = await sql`UPDATE wallet_receipts SET status='ready',ocr_text=${result.text},ocr_lines=${JSON.stringify(result.structured.items.filter((item) => item.amount_cents != null).map((item) => ({ label: item.label, amount_cents: item.amount_cents })))},structured=${JSON.stringify(result.structured)} WHERE id=${receipt.id} AND status='processing' RETURNING id`;
      if (saved.length) await enqueueNotification({ userId: receipt.user_id as string, category: "expense", title: "Receipt ready to review", body: "Check the suggested items, prices and participants before saving.", dedupeKey: `receipt:${receipt.id}`, data: { url: `/wallet/compose?receipt=${receipt.id}` } });
      return;
    }
    const { createWorker } = await import("tesseract.js");
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { expired = true; reject(new Error("OCR timed out")); }, 90_000); });
    const cachePath = process.env.OCR_CACHE_DIR || join(tmpdir(), "wibez-ocr");
    await Promise.race([mkdir(cachePath, { recursive: true, mode: 0o700 }), timeout]);
    const creation = createWorker("eng", 1, { cachePath, logger: () => undefined });
    void creation.then((created) => { if (expired) void created.terminate().catch(() => undefined); }).catch(() => undefined);
    worker = await Promise.race([creation, timeout]);
    const scanned = await Promise.race([
      worker.recognize(receipt.image_bytes as Buffer),
      timeout,
    ]);
    const text = scanned.data.text.slice(0, 30_000);
    const saved = await sql`UPDATE wallet_receipts SET status='ready',ocr_text=${text},ocr_lines=${JSON.stringify(receiptLines(text))} WHERE id=${receipt.id} AND status='processing' RETURNING id`;
    if (saved.length) await enqueueNotification({ userId: receipt.user_id as string, category: "expense", title: "Receipt ready to review", body: "Check the suggested items, prices and participants before saving.", dedupeKey: `receipt:${receipt.id}`, data: { url: `/wallet/compose?receipt=${receipt.id}` } });
  } catch {
    await sql`UPDATE wallet_receipts SET status='failed',error='Receipt could not be read. Enter or correct the items manually.' WHERE id=${receipt.id} AND status='processing'`;
  } finally { if (timer) clearTimeout(timer); await worker?.terminate().catch(() => undefined); }
}
export async function dueRecurringDrafts(userId?: string) {
  await sql.begin(async (tx) => {
    const rows = await tx`SELECT r.* FROM wallet_recurring r JOIN users u ON u.id=r.user_id WHERE r.next_at<=now() AND r.paused=false AND u.deleted_at IS NULL ${userId ? tx`AND r.user_id=${userId}` : tx``} ORDER BY r.next_at LIMIT 20 FOR UPDATE OF r SKIP LOCKED`;
    for (const row of rows) {
      const expense = row.expense as WalletExpenseInput;
      const [member] = await tx`SELECT 1 FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=${row.user_id} AND m.group_id=${expense.group_id} AND m.left_at IS NULL AND g.archived_at IS NULL`;
      if (!member) { await tx`UPDATE wallet_recurring SET paused=true WHERE id=${row.id}`; continue; }
      const draft = { ...expense, spent_at: new Date(row.next_at as string).toISOString(), idempotency_key: randomUUID() };
      await tx`INSERT INTO wallet_drafts(user_id,recurring_id,occurrence_at,label,expense) VALUES(${row.user_id},${row.id},${new Date(row.next_at as string).toISOString()},${row.label},${JSON.stringify(draft)}) ON CONFLICT(recurring_id,occurrence_at) DO NOTHING`;
      const anchor = Number((row.expense as { _recurrence_day?: number })._recurrence_day) || undefined;
      let next = nextRecurringDate(new Date(row.next_at as string), row.cadence as "weekly" | "monthly", anchor);
      // One catch-up draft per reminder, never a cascade of historical bills.
      while (next.getTime() <= Date.now()) next = nextRecurringDate(next, row.cadence as "weekly" | "monthly", anchor);
      await tx`UPDATE wallet_recurring SET next_at=${next.toISOString()} WHERE id=${row.id}`;
    }
  });
  const drafts = await sql`SELECT d.id,d.user_id,d.label FROM wallet_drafts d WHERE d.recurring_id IS NOT NULL ${userId ? sql`AND d.user_id=${userId}` : sql``}
    AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.user_id=d.user_id AND n.dedupe_key='recurring:'||d.id::text)
    ORDER BY d.created_at LIMIT 100`;
  for (const row of drafts) await enqueueNotification({ userId: row.user_id as string, category: "expense", title: "Expense reminder", body: `${row.label}: review the draft before it enters your ledger.`, dedupeKey: `recurring:${row.id}`, data: { url: `/wallet/compose?draft=${row.id}` } });
}
export async function budgetWarnings(userId?: string) {
  const currentMonth = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" }).slice(0, 7);
  const users = await sql`SELECT DISTINCT u.id,u.firebase_uid,u.role,u.display_name FROM wallet_budgets b JOIN users u ON u.id=b.user_id WHERE b.month=to_char(now() AT TIME ZONE 'Asia/Singapore','YYYY-MM') AND u.deleted_at IS NULL ${userId ? sql`AND u.id=${userId}` : sql``} LIMIT 500`;
  for (const user of users) {
    const budgets = await walletBudgets(user as { id: string; firebase_uid: string; role: "member" | "admin"; display_name: string });
    for (const budget of budgets) if (budget.month === currentMonth && budget.warning) {
      const over = budget.spent_cents >= budget.limit_cents;
      await enqueueNotification({ userId: user.id as string, category: "expense", title: over ? "Budget reached" : "Budget heads-up", body: `${budget.label} has ${over ? "reached its limit" : `reached your ${budget.warning_percent}% warning`}.`, groupId: budget.group_id ?? undefined, requestId: budget.request_id ?? undefined, dedupeKey: `budget:${budget.id}:${over ? "limit" : budget.warning_percent}`, data: { url: "/wallet/tools" } });
    }
  }
}
/** Called by the separate worker, with PostgreSQL locks for multi-instance safety. */
export async function processWalletJobs() {
  await dueRecurringDrafts();
  await budgetWarnings();
  await scanOneReceipt();
  await sql`DELETE FROM wallet_imports WHERE expires_at<now()`;
  await sql`DELETE FROM wallet_receipts WHERE user_id IN(SELECT id FROM users WHERE deleted_at IS NOT NULL)`;
  await sql`DELETE FROM wallet_receipt_usage WHERE day<(now() AT TIME ZONE 'Asia/Singapore')::date-30`;
  await sql`UPDATE wallet_receipts SET status='failed',error='Receipt processing interrupted; upload again.' WHERE status='processing' AND attempts>=3 AND started_at<now()-interval '5 minutes'`;
}
