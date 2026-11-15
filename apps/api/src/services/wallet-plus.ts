import { createHash } from "node:crypto";
import type postgres from "postgres";
import { convertToSgd, csvCell, decimalRatio, receiptSplit, reconciledReceiptSplit, splitExpense, WalletExpenseSchema, type WalletExpenseInput, type WalletFilters, type WalletRate, type WalletBudget, type WalletExpense } from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { requireGroupWritable } from "./groups";
import { requireExpenseWriteAccess, toExpenseError } from "./expenses";
import { enqueueExpenseNotifications } from "./notification-reminders";

export const hashWallet = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function splitPeople(input: WalletExpenseInput["split"]): string[] {
  if (input.mode === "equal" || input.mode === "adjustment") return [...input.participants];
  if (input.mode === "exact") return input.amounts.map((part) => part.user_id);
  if (input.mode === "percent") return input.parts.map((part) => part.user_id);
  if (input.mode === "shares") return input.weights.map((part) => part.user_id);
  return [...new Set(input.items.flatMap((part) => [...part.participants]))];
}
export async function checkWalletMembers(groupId: string, actor: Actor, people: readonly string[]) {
  await requireGroupWritable(groupId, actor);
  const rows = await sql`SELECT m.user_id FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=${groupId} AND m.left_at IS NULL AND u.deleted_at IS NULL AND m.user_id=ANY(${[...new Set(people)]}::uuid[])`;
  const found = new Set(rows.map((row) => row.user_id));
  if (people.some((id) => !found.has(id))) throw badRequest("not_a_group_member", "Every participant and payer must be an active group member");
}
export async function writeWalletExpense(tx: postgres.TransactionSql, actor: Actor, input: WalletExpenseInput, options: { defaultSpentAt?: boolean } = {}): Promise<{ id: string; replayed: boolean }> {
  const body = WalletExpenseSchema.parse(input);
  // Omitted legacy timestamps are server defaults, not a change in a retried request.
  const fingerprint = hashWallet(options.defaultSpentAt ? { ...body, spent_at: null } : body);
  const [currentActor] = await tx`SELECT id FROM users WHERE id=${actor.id} AND deleted_at IS NULL FOR SHARE`;
  if (!currentActor) throw forbidden("account_unavailable", "This account is unavailable");
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`${actor.id}:${body.idempotency_key}`},0))`;
  const [existing] = await tx`SELECT * FROM wallet_expense_keys WHERE user_id=${actor.id} AND key=${body.idempotency_key}`;
  if (existing) {
    if (existing.body_hash !== fingerprint) throw conflict("idempotency_conflict", "This draft was already saved with different details; create a new draft");
    return { id: existing.expense_id as string, replayed: true };
  }
  // Both legacy and wallet writes lock the same account, group and membership policy.
  const access = await requireExpenseWriteAccess(tx, body.group_id, actor.id, !!body.supersedes);
  const payer = body.paid_by ?? actor.id;
  const people = [...new Set([...splitPeople(body.split), payer])];
  const members = await tx`SELECT m.user_id FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=${body.group_id} AND m.user_id=ANY(${people}::uuid[]) AND m.left_at IS NULL AND u.deleted_at IS NULL FOR SHARE OF m,u`;
  if (members.length !== people.length) throw badRequest("not_a_group_member", "A selected participant has left this group");
  if (body.request_id) {
    const [plan] = await tx`SELECT 1 FROM activity_requests WHERE id=${body.request_id} AND group_id=${body.group_id}`;
    if (!plan) throw badRequest("request_not_in_group", "That plan belongs to another group");
  }
  if (body.receipt_id) {
    const [receipt] = await tx`SELECT 1 FROM wallet_receipts WHERE id=${body.receipt_id} AND user_id=${actor.id}
      AND (group_id IS NULL OR group_id=${body.group_id})`;
    if (!receipt) throw forbidden("receipt_private", "Use a receipt you uploaded for this group");
  }
  if (body.foreign) {
    const [rate] = await tx`SELECT * FROM wallet_fx_rates WHERE id=${body.foreign.rate_id}`;
    const day = new Date(body.spent_at).toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
    if (!rate || rate.currency !== body.foreign.currency || String(rate.requested_date) !== day) throw badRequest("rate_mismatch", "Get the published rate for this currency and expense date again");
    const expected = convertToSgd(body.foreign.amount_minor, rate as WalletRate);
    if (expected !== body.total_cents) throw badRequest("conversion_mismatch", "The SGD total must match the locked published conversion");
  }
  if (body.supersedes) {
    const [original] = await tx`SELECT * FROM expenses WHERE id=${body.supersedes} FOR UPDATE`;
    if (!original || original.group_id !== body.group_id) throw notFound("expense_not_found", "No expense in this group to correct");
    if (original.voided_at) throw conflict("expense_already_voided", "This expense has already been corrected or removed");
    if (original.collected_by !== "member") throw forbidden("managed_expense", "Only member-paid expenses can be corrected here");
    if (original.created_by !== actor.id && original.paid_by !== actor.id && !access.platformAdmin && access.role !== "owner" && access.role !== "admin") throw forbidden("not_your_expense", "Only its creator, payer or a group admin can correct this expense");
    await tx`SELECT set_config('app.expense_correction_reason',${body.correction_reason!},true)`;
    await tx`UPDATE expenses SET voided_at=now(),voided_by=${actor.id} WHERE id=${body.supersedes}`;
  }
  const [counter] = await tx`SELECT count(*)::int AS n FROM expenses WHERE group_id=${body.group_id}`;
  const allocation = splitExpense({ total_cents: body.total_cents, input: body.split, rounding_offset: Number(counter?.n ?? 0) });
  if (!allocation.ok) throw badRequest(allocation.error, allocation.detail);
  if (body.itemisation && body.receipt_itemisation) throw badRequest("receipt_itemisation", "Choose one itemisation format");
  if (body.itemisation || body.receipt_itemisation) {
    if (body.foreign) throw badRequest("itemised_currency", "Itemised receipt amounts must use SGD");
    let calculated: ReturnType<typeof receiptSplit>;
    try { calculated = body.receipt_itemisation ? reconciledReceiptSplit(body.receipt_itemisation) : receiptSplit(body.itemisation!.items, body.itemisation!.service_basis_points, body.itemisation!.gst_basis_points); }
    catch (error) { throw badRequest("receipt_total_mismatch", error instanceof Error ? error.message : "Review the receipt items and assignments"); }
    const expected = splitExpense({ total_cents: calculated.total_cents, input: calculated.split });
    if (!expected.ok || calculated.total_cents !== body.total_cents || expected.shares.length !== allocation.shares.length || expected.shares.some((share) => allocation.shares.find((actual) => actual.user_id === share.user_id)?.amount_cents !== share.amount_cents)) throw badRequest("receipt_total_mismatch", "The receipt items, tax and service charge must match the reviewed shares");
  }
  const [expense] = await tx`INSERT INTO expenses(group_id,request_id,collected_by,paid_by,created_by,description,total_cents,split_mode,split_input,rounding_offset,spent_at,supersedes)
    VALUES(${body.group_id},${body.request_id ?? null},'member',${payer},${actor.id},${body.description},${body.total_cents},${body.split.mode},${JSON.stringify({ ...body.split, ...(body.itemisation ? { itemisation: body.itemisation } : {}), ...(body.receipt_itemisation ? { receipt_itemisation: body.receipt_itemisation } : {}) })},${Number(counter?.n ?? 0)},${body.spent_at},${body.supersedes ?? null}) RETURNING id`;
  for (const share of allocation.shares) await tx`INSERT INTO expense_shares(expense_id,user_id,amount_cents,input_value) VALUES(${expense!.id},${share.user_id},${share.amount_cents},${share.input_value})`;
  await tx`INSERT INTO wallet_expense_details(expense_id,category,receipt_id,currency,original_minor,rate_id,correction_reason)
    VALUES(${expense!.id},${body.category},${body.receipt_id ?? null},${body.foreign?.currency ?? null},${body.foreign?.amount_minor ?? null},${body.foreign?.rate_id ?? null},${body.correction_reason ?? null})`;
  await tx`INSERT INTO wallet_expense_keys(user_id,key,body_hash,expense_id) VALUES(${actor.id},${body.idempotency_key},${fingerprint},${expense!.id})`;
  return { id: expense!.id as string, replayed: false };
}
export async function saveWalletExpense(actor: Actor, body: WalletExpenseInput, options: { defaultSpentAt?: boolean } = {}) {
  try {
    const result = await sql.begin((tx) => writeWalletExpense(tx, actor, body, options));
    if (!result.replayed) await enqueueExpenseNotifications(result.id).catch(() => console.error("Wallet expense notification could not be queued"));
    return result;
  }
  catch (error) { if (error instanceof Error && error.name === "ZodError") throw badRequest("invalid_body", error.message); throw toExpenseError(error); }
}

function walletScope(actor: Actor, filters: WalletFilters) {
  return sql`e.voided_at IS NULL AND (
      EXISTS(SELECT 1 FROM group_members m WHERE m.group_id=e.group_id AND m.user_id=${actor.id} AND m.left_at IS NULL)
      OR es.user_id IS NOT NULL OR e.paid_by=${actor.id})
      ${filters.q ? sql`AND e.description ILIKE ${`%${Array.from(filters.q, (character) => ["%", "_", String.fromCharCode(92)].includes(character) ? String.fromCharCode(92) + character : character).join("")}%`} ESCAPE ${String.fromCharCode(92)}` : sql``}
      ${filters.group_id ? sql`AND e.group_id=${filters.group_id}` : sql``}
      ${filters.category ? sql`AND coalesce(d.category,'Other')=${filters.category}` : sql``}
      ${filters.month ? sql`AND to_char(e.spent_at AT TIME ZONE 'Asia/Singapore','YYYY-MM')=${filters.month}` : sql``}`;
}

/** Metadata never expands visibility beyond membership or an existing ledger relationship. */
export async function walletExpenses(actor: Actor, filters: WalletFilters = {}): Promise<WalletExpense[]> {
  return await sql`SELECT e.id,e.group_id,e.request_id,g.name AS group_name,e.description,e.total_cents,
      coalesce(es.amount_cents,0)::int AS your_share_cents,e.spent_at,e.collected_by,CASE WHEN e.collected_by='wibez' THEN 'WIBEZ' ELSE u.display_name END AS paid_by_name,
      coalesce(d.category,'Other') AS category,d.currency,d.original_minor,r.rate_date,e.supersedes,
      CASE WHEN wr.user_id=${actor.id} THEN d.receipt_id ELSE NULL END AS receipt_id
    FROM expenses e JOIN groups g ON g.id=e.group_id LEFT JOIN users u ON u.id=e.paid_by
    LEFT JOIN expense_shares es ON es.expense_id=e.id AND es.user_id=${actor.id}
    LEFT JOIN wallet_expense_details d ON d.expense_id=e.id LEFT JOIN wallet_fx_rates r ON r.id=d.rate_id
    LEFT JOIN wallet_receipts wr ON wr.id=d.receipt_id
    WHERE ${walletScope(actor, filters)}
    ORDER BY e.spent_at DESC,e.id LIMIT 5000` as unknown as WalletExpense[];
}
/** Aggregates cover every matching expense even when the list/export is bounded. */
export async function walletSpending(actor: Actor, filters: WalletFilters = {}) {
  const [row] = await sql`WITH filtered AS (
    SELECT coalesce(es.amount_cents,0)::bigint AS cents,coalesce(d.category,'Other') AS category,
      to_char(e.spent_at AT TIME ZONE 'Asia/Singapore','YYYY-MM') AS month
    FROM expenses e LEFT JOIN expense_shares es ON es.expense_id=e.id AND es.user_id=${actor.id}
    LEFT JOIN wallet_expense_details d ON d.expense_id=e.id WHERE ${walletScope(actor, filters)}
  ) SELECT coalesce(sum(cents),0)::bigint AS total,count(*)::int AS count,
    coalesce((SELECT json_agg(c) FROM (SELECT category,sum(cents)::bigint AS amount_cents FROM filtered GROUP BY category ORDER BY sum(cents) DESC)c),'[]'::json) AS categories,
    coalesce((SELECT json_agg(m) FROM (SELECT month,sum(cents)::bigint AS amount_cents FROM filtered GROUP BY month ORDER BY month)m),'[]'::json) AS months FROM filtered`;
  return { personal_spent_cents: Number(row?.total ?? 0), expense_count: Number(row?.count ?? 0),
    categories: row?.categories as { category: string; amount_cents: number }[] ?? [],
    months: row?.months as { month: string; amount_cents: number }[] ?? [] };
}
export async function walletBudgets(actor: Actor): Promise<WalletBudget[]> {
  const rows = await sql`SELECT b.*,coalesce((SELECT sum(es.amount_cents)
    FROM expenses e LEFT JOIN expense_shares es ON es.expense_id=e.id AND es.user_id=b.user_id
    LEFT JOIN wallet_expense_details d ON d.expense_id=e.id
    WHERE e.voided_at IS NULL AND es.user_id IS NOT NULL
      AND (EXISTS(SELECT 1 FROM group_members m WHERE m.user_id=b.user_id AND m.group_id=e.group_id AND m.left_at IS NULL) OR es.user_id IS NOT NULL OR e.paid_by=b.user_id)
      AND (b.group_id IS NULL OR e.group_id=b.group_id) AND (b.request_id IS NULL OR e.request_id=b.request_id)
      AND (b.category IS NULL OR coalesce(d.category,'Other')=b.category)
      AND to_char(e.spent_at AT TIME ZONE 'Asia/Singapore','YYYY-MM')=b.month),0)::bigint AS spent_cents
    FROM wallet_budgets b WHERE b.user_id=${actor.id} ORDER BY b.month DESC,b.created_at DESC`;
  return rows.map((row) => ({ ...row, spent_cents: Number(row.spent_cents), warning: BigInt(row.spent_cents) * 100n >= BigInt(row.limit_cents) * BigInt(row.warning_percent) })) as WalletBudget[];
}
export async function getWalletRate(currency: string, day: string): Promise<WalletRate> {
  // ISO minor units are explicit. Adding a currency requires its correct unit.
  const units: Record<string, number> = { SGD: 2, USD: 2, EUR: 2, GBP: 2, AUD: 2, MYR: 2, CNY: 2, HKD: 2, INR: 2, THB: 2, IDR: 2, PHP: 2, JPY: 0, KRW: 0, VND: 0, KWD: 3, BHD: 3 };
  if (!(currency in units) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw badRequest("invalid_currency_date", "Choose a supported currency and YYYY-MM-DD date");
  const parsed = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day || day > new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" })) throw badRequest("invalid_rate_date", "Choose a valid date today or earlier");
  const [cached] = await sql`SELECT * FROM wallet_fx_rates WHERE currency=${currency} AND requested_date=${day}`;
  if (cached) return cached as WalletRate;
  let ratio = { numerator: "1", denominator: "1" }; let rateDate = day;
  if (currency !== "SGD") {
    let response: Response;
    try { response = await fetch(`https://api.frankfurter.dev/v2/rate/${currency}/SGD?date=${day}`, { signal: AbortSignal.timeout(8000) }); }
    catch { throw conflict("rate_unavailable", "Published exchange rates are unavailable; retry later"); }
    if (!response.ok) throw conflict("rate_unavailable", "No published rate is available for this date");
    const raw = await response.text();
    if (raw.length > 4096) throw conflict("rate_unavailable", "Unexpected exchange rate response");
    const result = JSON.parse(raw) as { date?: string; base?: string; quote?: string };
    const decimal = raw.match(/"rate"\s*:\s*(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s*[,}])/)?.[1];
    if (!decimal || result.base?.toUpperCase() !== currency || result.quote?.toUpperCase() !== "SGD" || !result.date || result.date > day) throw conflict("rate_unavailable", "The rate provider returned inconsistent data");
    ratio = decimalRatio(decimal); rateDate = result.date;
  }
  const [rate] = await sql`INSERT INTO wallet_fx_rates(currency,requested_date,rate_date,numerator,denominator,minor_digits,source)
    VALUES(${currency},${day},${rateDate},${ratio.numerator},${ratio.denominator},${units[currency]!},${currency === "SGD" ? "SGD face value" : "Frankfurter daily published reference"})
    ON CONFLICT(currency,requested_date) DO UPDATE SET currency=EXCLUDED.currency RETURNING *`;
  return rate as WalletRate;
}
export function exportWalletCsv(rows: WalletExpense[]) {
  return ["date,description,group,category,total_sgd,your_share_sgd,original_currency,original_minor_units,rate_date,expense_id",
    ...rows.map((row) => [new Date(row.spent_at).toISOString(), row.description, row.group_name, row.category,
      `${Math.floor(row.total_cents / 100)}.${String(row.total_cents % 100).padStart(2, "0")}`, `${Math.floor(row.your_share_cents / 100)}.${String(row.your_share_cents % 100).padStart(2, "0")}`,
      row.currency, row.original_minor, row.rate_date, row.id].map(csvCell).join(","))].join("\r\n");
}

/** Inspect dimensions before a decoder sees untrusted data; no SVG/PDF/URLs. */
export function validateWalletImage(base64: string, mime: string): Buffer {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length > 7_000_000) throw badRequest("invalid_receipt", "Choose a PNG or JPEG smaller than 5 MB");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length < 24 || bytes.length > 5_242_880) throw badRequest("invalid_receipt", "Choose a PNG or JPEG smaller than 5 MB");
  let width = 0, height = 0;
  if (mime === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.toString("ascii", 12, 16) === "IHDR") { width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20); }
  else if (mime === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216) {
    for (let offset = 2; offset + 9 < bytes.length;) {
      if (bytes[offset] !== 255) break;
      const marker = bytes[offset + 1]!;
      if (marker === 216 || marker === 217) { offset += 2; continue; }
      const size = bytes.readUInt16BE(offset + 2);
      if (size < 2 || offset + 2 + size > bytes.length) break;
      if ([192, 193, 194].includes(marker)) { height = bytes.readUInt16BE(offset + 5); width = bytes.readUInt16BE(offset + 7); break; }
      offset += size + 2;
    }
  }
  if (width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > 20_000_000) throw badRequest("invalid_receipt", "Use a PNG or JPEG up to 20 megapixels and 8192 pixels per side");
  return bytes;
}

/** PDF bytes stay private; the cloud parser handles decoding under provider limits. */
export function validateWalletReceipt(base64: string, mime: string): Buffer {
  if (mime !== "application/pdf") return validateWalletImage(base64, mime);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length > 7_000_000) throw badRequest("invalid_receipt", "Choose a PDF smaller than 5 MB");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length < 24 || bytes.length > 5_242_880 || bytes.toString("ascii", 0, 5) !== "%PDF-" || !bytes.subarray(-2048).includes(Buffer.from("%%EOF"))) throw badRequest("invalid_receipt", "Choose a valid PDF smaller than 5 MB");
  return bytes;
}
