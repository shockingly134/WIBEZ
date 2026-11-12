import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, del, get, makeUser, post } from "./helpers";
import { budgetWarnings, dueRecurringDrafts, nextRecurringDate, receiptLines } from "../services/wallet-jobs";

let owner: string, friend: string, stranger: string, group: string;
const users: string[] = [];
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Singapore" });
beforeAll(async () => {
  owner = await makeUser(); friend = await makeUser(); stranger = await makeUser(); users.push(owner, friend, stranger);
  const created = await post(owner, "/groups", { name: "Wallet integration test" }); group = created.body.data.id;
  await post(friend, `/invites/${created.body.data.invite.token}/accept`);
});
afterAll(async () => { await cleanupUsers(users); await sql.end(); });
const draft = (extra: Record<string, unknown> = {}) => ({ group_id: group, description: "Dinner", total_cents: 10001, split: { mode: "equal", participants: [owner, friend] }, category: "Food", spent_at: `${today}T12:00:00+08:00`, idempotency_key: randomUUID(), ...extra });
describe("wallet ledger safeguards", () => {
  it("requires authentication and current group membership", async () => {
    expect((await get(null, "/wallet/overview")).status).toBe(401);
    expect((await post(stranger, "/wallet/expenses", draft())).status).toBe(403);
    expect((await post(owner, "/wallet/expenses", draft({ split: { mode: "equal", participants: [owner, stranger] } }))).status).toBe(400);
  });
  it("conserves shares, replays the same tap, rejects changed payloads", async () => {
    const body = draft(); const first = await post(owner, "/wallet/expenses", body);
    expect(first.status).toBe(201);
    const id = first.body.data.id;
    const repeat = await post(owner, "/wallet/expenses", body);
    expect(repeat.body.data).toEqual({ id, replayed: true });
    expect((await post(owner, "/wallet/expenses", { ...body, description: "Different" })).status).toBe(409);
    const [sum] = await sql`SELECT sum(amount_cents)::int AS amount FROM expense_shares WHERE expense_id=${id}`;
    expect(sum!.amount).toBe(10001);
  });
  it("validates receipt tax math and retains reviewed itemisation", async () => {
    const itemisation = { items: [{ label: "Shared dinner", amount_cents: 10000, participants: [owner, friend] }], service_basis_points: 1000, gst_basis_points: 900 };
    const input = draft({ total_cents: 11990, split: { mode: "exact", amounts: [{ user_id: owner, amount_cents: 5995 }, { user_id: friend, amount_cents: 5995 }] }, itemisation });
    const result = await post(owner, "/wallet/expenses", input); expect(result.status).toBe(201);
    const editable = await get(owner, `/wallet/expenses/${result.body.data.id}/draft`); expect(editable.body.data.itemisation).toEqual(itemisation);
    expect((await post(owner, "/wallet/expenses", { ...input, idempotency_key: randomUUID(), total_cents: 11991, split: { mode: "exact", amounts: [{ user_id: owner, amount_cents: 5996 }, { user_id: friend, amount_cents: 5995 }] } })).status).toBe(400);
  });
  it("keeps confirmed settlements through a reasoned immutable correction", async () => {
    const original = await post(owner, "/wallet/expenses", draft({ total_cents: 2000 })); const id = original.body.data.id;
    const settlement = await post(friend, `/groups/${group}/settlements`, { to_user_id: owner, amount_cents: 1000, method: "cash", idempotency_key: randomUUID() });
    await post(owner, `/settlements/${settlement.body.data.id}/confirm`);
    expect((await post(friend, "/wallet/expenses", draft({ supersedes: id, correction_reason: "Fix amount", total_cents: 3000 }))).status).toBe(403);
    expect((await post(owner, "/wallet/expenses", draft({ supersedes: id, total_cents: 3000 }))).status).toBe(400);
    const corrected = await post(owner, "/wallet/expenses", draft({ supersedes: id, correction_reason: "Receipt total was incorrect", total_cents: 3000 }));
    expect(corrected.status).toBe(201);
    const [payment] = await sql`SELECT status,amount_cents FROM settlements WHERE id=${settlement.body.data.id}`;
    expect(payment).toMatchObject({ status: "confirmed", amount_cents: 1000 });
    const history = await get(owner, `/wallet/expenses/${corrected.body.data.id}/history`);
    expect(history.body.data).toHaveLength(2); expect(history.body.data[1].reason).toBe("Receipt total was incorrect");
    expect((await get(stranger, `/wallet/expenses/${id}/history`)).status).toBe(403);
  });
  it("locks dated FX and refuses client invented SGD amounts", async () => {
    const rate = await get(owner, `/wallet/rates/SGD?date=${today}`); expect(rate.status).toBe(200);
    expect((await post(owner, "/wallet/expenses", draft({ total_cents: 999, foreign: { currency: "SGD", amount_minor: 1000, rate_id: rate.body.data.id } }))).status).toBe(400);
  });
  it("calculates personal and category budget warnings from actual shares", async () => {
    const saved = await post(owner, "/wallet/budgets", { label: "Food limit", category: "Food", month: today.slice(0, 7), limit_cents: 100, warning_percent: 80 });
    expect(saved.status).toBe(201);
    const overview = await get(owner, "/wallet/overview?category=Food");
    expect(overview.status).toBe(200);
    expect(overview.body.data.budgets.find((budget: { id: string }) => budget.id === saved.body.data.id)).toMatchObject({ warning: true });
    expect((await get(stranger, "/wallet/overview")).body.data.expenses).toEqual([]);
    await budgetWarnings(owner); await budgetWarnings(owner);
    const [warnings] = await sql`SELECT count(*)::int AS n FROM notifications WHERE user_id=${owner} AND dedupe_key LIKE ${`budget:${saved.body.data.id}:%`}`;
    expect(warnings!.n).toBe(1);
  });
  it("creates one recurring review draft and never automatic ledger entries", async () => {
    const next = new Date(Date.now() + 86400_000).toISOString();
    const recurring = await post(owner, "/wallet/recurring", { label: "Weekly dinner", cadence: "weekly", next_at: next, expense: draft() });
    expect(recurring.status).toBe(201);
    await sql`UPDATE wallet_recurring SET next_at=${new Date(Date.now() - 1000).toISOString()} WHERE id=${recurring.body.data.id}`;
    const [before] = await sql`SELECT count(*)::int AS n FROM expenses WHERE group_id=${group}`;
    await dueRecurringDrafts(owner); await dueRecurringDrafts(owner);
    const [after] = await sql`SELECT count(*)::int AS n FROM expenses WHERE group_id=${group}`;
    expect(after!.n).toBe(before!.n);
    const drafts = await sql`SELECT * FROM wallet_drafts WHERE recurring_id=${recurring.body.data.id}`;
    expect(drafts).toHaveLength(1);
  });
});
describe("reviewed imports and private receipts", () => {
  it("deduplicates imports across previews and repeated confirmations", async () => {
    const csv = `date,description,amount\n${today},Unique taxi ${randomUUID()},18.01`;
    const body = { csv, group_id: group, participant_ids: [owner, friend] };
    const a = await post(owner, "/wallet/imports/preview", body), b = await post(owner, "/wallet/imports/preview", body);
    expect(a.status).toBe(200);
    const saved = await post(owner, `/wallet/imports/${a.body.data.id}/confirm`, { indexes: [0] }); expect(saved.body.data.created).toHaveLength(1);
    const repeated = await post(owner, `/wallet/imports/${b.body.data.id}/confirm`, { indexes: [0] }); expect(repeated.body.data).toEqual({ created: [], skipped: 1 });
    expect((await post(stranger, `/wallet/imports/${a.body.data.id}/confirm`, { indexes: [0] })).status).toBe(404);
  });
  it("keeps receipt image bytes visible only to their uploader", async () => {
    const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1cAAAAASUVORK5CYII=";
    const uploaded = await post(owner, "/wallet/receipts", { base64, mime_type: "image/png", group_id: group }); expect(uploaded.status).toBe(201);
    const id = uploaded.body.data.id;
    expect((await get(stranger, "/wallet/receipts")).body.data).toEqual([]);
    expect((await get(owner, "/wallet/receipts")).body.data.some((receipt: { id: string }) => receipt.id === id)).toBe(true);
    expect((await get(friend, `/wallet/receipts/${id}/image`)).status).toBe(404);
    const image = await get(owner, `/wallet/receipts/${id}/image`); expect(image.body.data.base64).toBe(base64);
    expect((await post(owner, "/wallet/receipts", { base64: Buffer.from("<svg onload='evil'/>").toString("base64"), mime_type: "image/png" })).status).toBe(400);
  });
  it("enforces a durable daily quota across concurrent uploads and deletion", async () => {
    const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1cAAAAASUVORK5CYII=";
    await sql`UPDATE wallet_receipt_usage SET uploads=19 WHERE user_id=${owner} AND day=(now() AT TIME ZONE 'Asia/Singapore')::date`;
    const results = await Promise.all([post(owner, "/wallet/receipts", { base64, mime_type: "image/png" }), post(owner, "/wallet/receipts", { base64, mime_type: "image/png" })]);
    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    const created = results.find((result) => result.status === 201)!;
    await del(owner, `/wallet/receipts/${created.body.data.id}`);
    const retry = await post(owner, "/wallet/receipts", { base64, mime_type: "image/png" }); expect(retry.status).toBe(409); expect(retry.body.error.code).toBe("receipt_daily_limit");
  });
  it("treats search wildcard characters as literal text", async () => {
    await post(owner, "/wallet/expenses", draft({ description: "100% great taxi", total_cents: 100 }));
    const filtered = await get(owner, "/wallet/overview?q=%25"); expect(filtered.status).toBe(200); expect(filtered.body.data.expenses).toHaveLength(1); expect(filtered.body.data.categories[0].amount_cents).toBe(50);
  });
  it("exports matching data with formula-safe descriptions", async () => {
    await post(owner, "/wallet/expenses", draft({ description: "=HYPERLINK(bad)", total_cents: 100 }));
    const exported = await get(owner, "/wallet/export"); expect(exported.status).toBe(200); expect(exported.body.data.csv).toContain("'=HYPERLINK");
  });
  it("reads OCR lines as suggestions and handles Singapore month-end reminders", () => {
    expect(receiptLines("Dinner 12.50\nGST 1.13\nTOTAL 13.63")).toEqual([{ label: "Dinner", amount_cents: 1250 }]);
    expect(nextRecurringDate(new Date("2026-01-31T10:00:00+08:00"), "monthly").toISOString()).toBe("2026-02-28T02:00:00.000Z");
    expect(nextRecurringDate(new Date("2026-02-28T10:00:00+08:00"), "monthly", 31).toISOString()).toBe("2026-03-31T02:00:00.000Z");
  });
});
