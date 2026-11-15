import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { WALLET_CATEGORIES, WalletBudgetSchema, WalletExpenseSchema, WalletSplitSchema, parseExpenseCsv, splitExpense, type ImportRow, type WalletExpenseInput, type WalletFilters } from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { requireGroupWritable } from "../services/groups";
import { requireSplitParticipant } from "../services/expenses";
import { enqueueExpenseNotifications } from "../services/notification-reminders";
import { checkWalletMembers, exportWalletCsv, getWalletRate, hashWallet, saveWalletExpense, splitPeople, validateWalletReceipt, walletBudgets, walletExpenses, walletSpending, writeWalletExpense } from "../services/wallet-plus";

export const walletPlusRoutes = new Hono();
walletPlusRoutes.use("/wallet/*", requireAuth);
walletPlusRoutes.use("/wallet/*", bodyLimit({ maxSize: 7_100_000, onError: (c) => c.json({ error: { code: "body_too_large", message: "Receipt must be smaller than 5 MB" } }, 413) }));
const uuid = z.string().uuid();
const validId = (value: string) => { const result = uuid.safeParse(value); if (!result.success) throw badRequest("invalid_id", "Use a valid item identifier"); return result.data; };
async function parse<T extends z.ZodTypeAny>(c: { req: { json: () => Promise<unknown> } }, schema: T): Promise<z.infer<T>> {
  const result = schema.safeParse(await c.req.json().catch(() => null));
  if (!result.success) throw badRequest("invalid_body", result.error.issues.map((issue) => issue.message).join("; "));
  return result.data;
}
const Filters = z.object({ q: z.string().max(140).optional(), group_id: uuid.optional(), category: z.enum(WALLET_CATEGORIES).optional(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() });
function filters(c: { req: { query: () => Record<string, string> } }): WalletFilters {
  const result = Filters.safeParse(c.req.query());
  if (!result.success) throw badRequest("invalid_filter", "Check the category, group or month filter");
  return result.data;
}
walletPlusRoutes.get("/wallet/overview", async (c) => {
  const actor = c.get("actor"); const selected = filters(c);
  const [expenses, budgets, templates, recurring, drafts, spending] = await Promise.all([
    walletExpenses(actor, selected), walletBudgets(actor),
    sql`SELECT id,group_id,label,split,category FROM wallet_split_templates WHERE user_id=${actor.id} ORDER BY created_at DESC LIMIT 100`,
    sql`SELECT id,label,cadence,next_at,paused,expense FROM wallet_recurring WHERE user_id=${actor.id} ORDER BY next_at LIMIT 100`,
    sql`SELECT id,label,expense,created_at FROM wallet_drafts WHERE user_id=${actor.id} ORDER BY created_at DESC LIMIT 100`,
    walletSpending(actor, selected),
  ]);
  return ok(c, { expenses, budgets, templates, recurring, drafts, ...spending });
});
walletPlusRoutes.post("/wallet/expenses", async (c) => ok(c, await saveWalletExpense(c.get("actor"), await parse(c, WalletExpenseSchema)), 201));
walletPlusRoutes.get("/wallet/expenses/:id/draft", async (c) => {
  const [expense] = await sql`SELECT e.*,d.category,d.receipt_id,wr.user_id AS receipt_owner FROM expenses e LEFT JOIN wallet_expense_details d ON d.expense_id=e.id LEFT JOIN wallet_receipts wr ON wr.id=d.receipt_id WHERE e.id=${validId(c.req.param("id"))}`;
  if (!expense) throw notFound("expense_not_found", "No such expense");
  await requireSplitParticipant(expense.group_id as string, c.get("actor"));
  return ok(c, { group_id: expense.group_id, request_id: expense.request_id, description: expense.description, total_cents: expense.total_cents,
    spent_at: expense.spent_at, split: expense.split_input, paid_by: expense.paid_by, category: expense.category ?? "Other", supersedes: expense.id,
    receipt_id: expense.receipt_owner === c.get("actor").id ? expense.receipt_id : null, itemisation: (expense.split_input as { itemisation?: unknown }).itemisation ?? null, receipt_itemisation: (expense.split_input as { receipt_itemisation?: unknown }).receipt_itemisation ?? null, idempotency_key: crypto.randomUUID() });
});
walletPlusRoutes.get("/wallet/expenses/:id/history", async (c) => {
  const id = validId(c.req.param("id"));
  const [expense] = await sql`SELECT group_id FROM expenses WHERE id=${id}`;
  if (!expense) throw notFound("expense_not_found", "No such expense");
  await requireSplitParticipant(expense.group_id as string, c.get("actor"));
  const rows = await sql`WITH RECURSIVE ancestors AS (
    SELECT id,supersedes FROM expenses WHERE id=${id}
    UNION ALL SELECT e.id,e.supersedes FROM expenses e JOIN ancestors a ON a.supersedes=e.id
  ), chain AS (
    SELECT e.* FROM expenses e WHERE e.id=(SELECT id FROM ancestors WHERE supersedes IS NULL LIMIT 1)
    UNION ALL SELECT e.* FROM expenses e JOIN chain p ON e.supersedes=p.id
  ) SELECT e.id AS expense_id,e.supersedes,e.description,e.total_cents,e.voided_at,e.created_at,
    coalesce(d.correction_reason,(SELECT reason FROM wallet_correction_history h WHERE h.expense_id=e.id ORDER BY h.created_at DESC LIMIT 1)) AS reason,u.display_name AS actor_name
    FROM chain e LEFT JOIN wallet_expense_details d ON d.expense_id=e.id LEFT JOIN users u ON u.id=e.created_by ORDER BY e.created_at`;
  return ok(c, rows);
});
walletPlusRoutes.post("/wallet/budgets", async (c) => {
  const actor = c.get("actor"), body = await parse(c, WalletBudgetSchema);
  if (body.request_id && !body.group_id) throw badRequest("group_required", "Select the plan's group");
  if (body.group_id) await requireGroupWritable(body.group_id, actor);
  if (body.request_id) {
    const [plan] = await sql`SELECT id FROM activity_requests WHERE id=${body.request_id} AND group_id=${body.group_id!}`;
    if (!plan) throw badRequest("request_not_in_group", "That plan belongs to another group");
  }
  const [row] = body.id ? await sql`UPDATE wallet_budgets SET label=${body.label},group_id=${body.group_id ?? null},request_id=${body.request_id ?? null},category=${body.category ?? null},month=${body.month},limit_cents=${body.limit_cents},warning_percent=${body.warning_percent} WHERE id=${body.id} AND user_id=${actor.id} RETURNING id`
    : await sql`INSERT INTO wallet_budgets(user_id,label,group_id,request_id,category,month,limit_cents,warning_percent) VALUES(${actor.id},${body.label},${body.group_id ?? null},${body.request_id ?? null},${body.category ?? null},${body.month},${body.limit_cents},${body.warning_percent}) RETURNING id`;
  if (!row) throw notFound("budget_not_found", "No such budget");
  return ok(c, row, 201);
});
for (const [path, table] of [["budgets", "wallet_budgets"], ["templates", "wallet_split_templates"], ["drafts", "wallet_drafts"]] as const) {
  walletPlusRoutes.delete(`/wallet/${path}/:id`, async (c) => {
    const rows = await sql`DELETE FROM ${sql(table)} WHERE id=${validId(c.req.param("id"))} AND user_id=${c.get("actor").id} RETURNING id`;
    if (!rows.length) throw notFound("not_found", "No such item");
    return ok(c, { deleted: true });
  });
}
walletPlusRoutes.post("/wallet/templates", async (c) => {
  const actor = c.get("actor");
  const body = await parse(c, z.object({ id: uuid.optional(), group_id: uuid, label: z.string().trim().min(1).max(80), split: WalletSplitSchema, category: z.enum(WALLET_CATEGORIES) }));
  await checkWalletMembers(body.group_id, actor, splitPeople(body.split));
  const [row] = body.id ? await sql`UPDATE wallet_split_templates SET label=${body.label},split=${JSON.stringify(body.split)},category=${body.category} WHERE id=${body.id} AND user_id=${actor.id} AND group_id=${body.group_id} RETURNING id`
    : await sql`INSERT INTO wallet_split_templates(user_id,group_id,label,split,category) VALUES(${actor.id},${body.group_id},${body.label},${JSON.stringify(body.split)},${body.category}) RETURNING id`;
  if (!row) throw notFound("template_not_found", "No such split template");
  return ok(c, row, 201);
});
walletPlusRoutes.post("/wallet/recurring", async (c) => {
  const actor = c.get("actor");
  const body = await parse(c, z.object({ label: z.string().trim().min(1).max(80), cadence: z.enum(["weekly", "monthly"]), next_at: z.string().datetime({ offset: true }), expense: WalletExpenseSchema }));
  if (new Date(body.next_at).getTime() < Date.now() - 60_000) throw badRequest("invalid_next_date", "Choose the first future reminder");
  if (body.expense.supersedes || body.expense.foreign || body.expense.receipt_id) throw badRequest("recurring_draft_only", "Recurring drafts use a fresh SGD amount and no previous receipt or correction");
  await requireGroupWritable(body.expense.group_id, actor);
  const allocation = splitExpense({ total_cents: body.expense.total_cents, input: body.expense.split });
  if (!allocation.ok) throw badRequest(allocation.error, allocation.detail);
  const [count] = await sql`SELECT count(*)::int AS n FROM wallet_recurring WHERE user_id=${actor.id}`;
  if (Number(count?.n) >= 100) throw conflict("recurring_limit", "Use at most 100 recurring reminders");
  const anchorDay = new Date(new Date(body.next_at).getTime() + 8 * 3600_000).getUTCDate();
  const [row] = await sql`INSERT INTO wallet_recurring(user_id,label,cadence,next_at,expense) VALUES(${actor.id},${body.label},${body.cadence},${body.next_at},${JSON.stringify({ ...body.expense, _recurrence_day: anchorDay })}) RETURNING id`;
  return ok(c, row, 201);
});
walletPlusRoutes.patch("/wallet/recurring/:id", async (c) => {
  const { paused } = await parse(c, z.object({ paused: z.boolean() }));
  const [row] = await sql`UPDATE wallet_recurring SET paused=${paused} WHERE id=${validId(c.req.param("id"))} AND user_id=${c.get("actor").id} RETURNING id`;
  if (!row) throw notFound("recurring_not_found", "No such reminder");
  return ok(c, row);
});
walletPlusRoutes.post("/wallet/imports/preview", async (c) => {
  const actor = c.get("actor");
  const body = await parse(c, z.object({ csv: z.string().min(1).max(200_000), group_id: uuid, participant_ids: z.array(uuid).min(1).max(50) }));
  if (new Set(body.participant_ids).size !== body.participant_ids.length) throw badRequest("duplicate_participant", "Select each participant once");
  await checkWalletMembers(body.group_id, actor, body.participant_ids);
  let parsed;
  try { parsed = parseExpenseCsv(body.csv); } catch (error) { throw badRequest("invalid_csv", error instanceof Error ? error.message : "Check CSV fields"); }
  const fingerprints = parsed.map((row) => hashWallet([body.group_id, row.date, row.description.toLowerCase(), row.amount_cents]));
  const imported = await sql`SELECT fingerprint FROM wallet_import_rows WHERE user_id=${actor.id} AND group_id=${body.group_id} AND fingerprint=ANY(${fingerprints}::text[])`;
  const known = new Set(imported.map((row) => row.fingerprint));
  const rows: ImportRow[] = parsed.map((row, index) => { const fingerprint = fingerprints[index]!; const duplicate = known.has(fingerprint); known.add(fingerprint); return { ...row, index, fingerprint, duplicate }; });
  const [saved] = await sql`INSERT INTO wallet_imports(user_id,group_id,participant_ids,rows) VALUES(${actor.id},${body.group_id},${JSON.stringify(body.participant_ids)},${JSON.stringify(rows)}) RETURNING id`;
  return ok(c, { id: saved!.id, rows, warnings: ["Import records expenses you paid, split equally with the selected members. Only selected nonduplicate rows are saved.", "Amounts are SGD. This does not connect to your bank or move money."] });
});
walletPlusRoutes.post("/wallet/imports/:id/confirm", async (c) => {
  const actor = c.get("actor"), id = validId(c.req.param("id"));
  const { indexes } = await parse(c, z.object({ indexes: z.array(z.number().int().min(0).max(199)).min(1).max(200) }));
  if (new Set(indexes).size !== indexes.length) throw badRequest("duplicate_rows", "Choose each row once");
  const result = await sql.begin(async (tx) => {
    const [preview] = await tx`SELECT * FROM wallet_imports WHERE id=${id} AND user_id=${actor.id} AND expires_at>now() FOR UPDATE`;
    if (!preview) throw notFound("import_not_found", "Import preview expired; upload it again");
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`import:${actor.id}:${preview.group_id}`},0))`;
    const rows = preview.rows as ImportRow[]; const created: string[] = []; let skipped = 0;
    for (const index of indexes) {
      const row = rows.find((candidate) => candidate.index === index);
      if (!row) throw badRequest("invalid_import_row", "A selected row is not in this import");
      const [duplicate] = await tx`SELECT 1 FROM wallet_import_rows WHERE user_id=${actor.id} AND group_id=${preview.group_id} AND fingerprint=${row.fingerprint}`;
      if (duplicate || row.duplicate) { skipped++; continue; }
      const saved = await writeWalletExpense(tx, actor, { group_id: preview.group_id as string, description: row.description, total_cents: row.amount_cents, spent_at: `${row.date}T12:00:00+08:00`, split: { mode: "equal", participants: preview.participant_ids as string[] }, category: "Other", idempotency_key: `import:${row.fingerprint}` });
      await tx`INSERT INTO wallet_import_rows(user_id,group_id,fingerprint,expense_id) VALUES(${actor.id},${preview.group_id},${row.fingerprint},${saved.id}) ON CONFLICT DO NOTHING`;
      created.push(saved.id);
    }
    return { created, skipped };
  });
  for (const expenseId of result.created) await enqueueExpenseNotifications(expenseId).catch(() => console.error("Imported expense notification could not be queued"));
  return ok(c, result, 201);
});
walletPlusRoutes.get("/wallet/rates/:currency", async (c) => ok(c, await getWalletRate(c.req.param("currency").toUpperCase(), c.req.query("date") ?? "")));
walletPlusRoutes.get("/wallet/export", async (c) => ok(c, { filename: `wibez-expenses-${new Date().toISOString().slice(0, 10)}.csv`, csv: exportWalletCsv(await walletExpenses(c.get("actor"), filters(c))) }));

const receiptFields = sql`id,group_id,mime_type,status,error,ocr_text AS text,ocr_lines AS lines,provider,structured,created_at`;
// The caller already owns the receipt; only disclose an associated ledger entry they can read.
async function withReceiptExpenses(rows: Record<string, unknown>[], actorId: string) {
  if (!rows.length) return [];
  const attached = await sql`SELECT DISTINCT ON(d.receipt_id) d.receipt_id,e.id FROM wallet_expense_details d JOIN expenses e ON e.id=d.expense_id WHERE d.receipt_id=ANY(${rows.map((row) => row.id as string)}::uuid[]) AND e.voided_at IS NULL AND (
    e.paid_by=${actorId} OR EXISTS(SELECT 1 FROM expense_shares s WHERE s.expense_id=e.id AND s.user_id=${actorId})
    OR EXISTS(SELECT 1 FROM group_members m WHERE m.group_id=e.group_id AND m.user_id=${actorId} AND m.left_at IS NULL)) ORDER BY d.receipt_id,e.created_at DESC`;
  const ids = new Map(attached.map((row) => [row.receipt_id, row.id]));
  return rows.map((row) => ({ ...row, attached_expense_id: ids.get(row.id) ?? null }));
}
walletPlusRoutes.get("/wallet/receipts", async (c) => {
  c.header("Cache-Control", "private, no-store");
  const rows = await sql`SELECT ${receiptFields} FROM wallet_receipts WHERE user_id=${c.get("actor").id} ORDER BY created_at DESC LIMIT 50`;
  return ok(c, await withReceiptExpenses(rows, c.get("actor").id));
});
walletPlusRoutes.post("/wallet/receipts", async (c) => {
  const actor = c.get("actor");
  const body = await parse(c, z.object({ base64: z.string().max(7_000_000), mime_type: z.enum(["image/jpeg", "image/png", "application/pdf"]), group_id: uuid.optional(), cloud_processing_consent: z.boolean().optional() }));
  if (body.group_id) await requireGroupWritable(body.group_id, actor);
  if (body.mime_type === "application/pdf" && body.cloud_processing_consent !== true) throw badRequest("cloud_consent_required", "PDF scanning requires consent to Google Document AI processing. You can enter the receipt manually instead.");
  const image = validateWalletReceipt(body.base64, body.mime_type);
  const row = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`receipt-upload:${actor.id}`},0))`;
    const [user] = await tx`SELECT id FROM users WHERE id=${actor.id} AND deleted_at IS NULL FOR SHARE`;
    if (!user) throw forbidden("account_unavailable", "This account is unavailable");
    const [count] = await tx`SELECT count(*)::int AS n FROM wallet_receipts WHERE user_id=${actor.id}`;
    if (Number(count?.n) >= 50) throw conflict("receipt_storage_limit", "Keep at most 50 private receipts; remove old images to free storage");
    const [usage] = await tx`INSERT INTO wallet_receipt_usage(user_id,day,uploads) VALUES(${actor.id},(now() AT TIME ZONE 'Asia/Singapore')::date,1)
      ON CONFLICT(user_id,day) DO UPDATE SET uploads=wallet_receipt_usage.uploads+1 WHERE wallet_receipt_usage.uploads<20 RETURNING uploads`;
    if (!usage) throw conflict("receipt_daily_limit", "You can scan 20 receipts per Singapore day. Removing images does not reset this limit.");
    const [saved] = await tx`INSERT INTO wallet_receipts(user_id,group_id,mime_type,image_bytes,provider,cloud_consented_at) VALUES(${actor.id},${body.group_id ?? null},${body.mime_type},${image},${body.cloud_processing_consent === true ? "google_document_ai" : "local"},${body.cloud_processing_consent === true ? new Date().toISOString() : null}) RETURNING ${receiptFields}`;
    return saved;
  });
  return ok(c, { ...row, attached_expense_id: null }, 201);
});
walletPlusRoutes.get("/wallet/receipts/:id", async (c) => {
  const [row] = await sql`SELECT ${receiptFields} FROM wallet_receipts WHERE id=${validId(c.req.param("id"))} AND user_id=${c.get("actor").id}`;
  if (!row) throw notFound("receipt_not_found", "No such private receipt");
  c.header("Cache-Control", "private, no-store");
  return ok(c, (await withReceiptExpenses([row], c.get("actor").id))[0]);
});
walletPlusRoutes.get("/wallet/receipts/:id/image", async (c) => {
  const [row] = await sql`SELECT mime_type,image_bytes FROM wallet_receipts WHERE id=${validId(c.req.param("id"))} AND user_id=${c.get("actor").id}`;
  if (!row) throw notFound("receipt_not_found", "No such private receipt");
  c.header("Cache-Control", "private, no-store");
  return ok(c, { mime_type: row.mime_type, base64: (row.image_bytes as Buffer).toString("base64") });
});
walletPlusRoutes.delete("/wallet/receipts/:id", async (c) => {
  const rows = await sql`DELETE FROM wallet_receipts WHERE id=${validId(c.req.param("id"))} AND user_id=${c.get("actor").id} RETURNING id`;
  if (!rows.length) throw notFound("receipt_not_found", "No such private receipt");
  return ok(c, { deleted: true });
});
