import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { checkLedgerDrift } from "../services/expenses";
import { cleanupUsers, get, makeUser, post } from "./helpers";

/**
 * The money splitter — CLAUDE.md rule "tests required for anything moving
 * money". The arithmetic is proved in `packages/core`; these prove the rows,
 * the authorisation, and the two places the ledger disagrees with the
 * membership list on purpose.
 */

let owner: string, a: string, b: string, c: string, d: string;
let stranger: string, admin: string;
let groupId: string;
const created: string[] = [];

beforeAll(async () => {
  owner = await makeUser(); a = await makeUser(); b = await makeUser();
  c = await makeUser(); d = await makeUser();
  stranger = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, a, b, c, d, stranger, admin);

  const g = await post(owner, "/groups", { name: "Money Group" });
  groupId = g.body.data.id;
  const token = g.body.data.invite.token;
  for (const u of [a, b, c, d]) await post(u, `/invites/${token}/accept`);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

const everyone = () => [owner, a, b, c, d];

async function addExpense(overrides: Record<string, unknown> = {}) {
  const r = await post(owner, `/groups/${groupId}/expenses`, {
    description: "Dinner",
    total_cents: 10_001,
    split: { mode: "equal", participants: everyone() },
    ...overrides,
  });
  return r;
}

const balancesFor = async (user: string) =>
  (await get(user, `/groups/${groupId}/balances`)).body.data;

/* ── allocation ───────────────────────────────────────────────────────────── */

describe("adding an expense", () => {
  it("allocates every cent of S$100.01 across five people", async () => {
    const r = await addExpense();
    expect(r.status).toBe(201);

    const shares = r.body.data.shares as { amount_cents: number }[];
    expect(shares).toHaveLength(5);
    expect(shares.reduce((n, s) => n + s.amount_cents, 0)).toBe(10_001);
    // Four at 2000 and one at 2001 — the leftover cent goes somewhere, exactly once.
    expect(shares.filter((s) => s.amount_cents === 2_001)).toHaveLength(1);
    expect(shares.filter((s) => s.amount_cents === 2_000)).toHaveLength(4);
  });

  it("uses shared reviewed receipt validation and retries legacy requests without duplicate expenses", async () => {
    const idempotency_key = randomUUID();
    const body = { description: "Reviewed legacy receipt", total_cents: 900, split: { mode: "exact", amounts: [{ user_id: owner, amount_cents: 900 }] }, category: "Food", idempotency_key,
      receipt_itemisation: { items: [{ label: "Meal", amount_cents: 1000, participants: [owner] }], adjustments: [{ label: "Discount", amount_cents: -100 }], total_cents: 900 } };
    const first = await post(owner, `/groups/${groupId}/expenses`, body);
    expect(first.status).toBe(201); expect(first.body.data.shares[0].amount_cents).toBe(900);
    const retry = await post(owner, `/groups/${groupId}/expenses`, body);
    expect(retry.status).toBe(201); expect(retry.body.data.id).toBe(first.body.data.id);
    const [details] = await sql`SELECT category FROM wallet_expense_details WHERE expense_id=${first.body.data.id}`;
    expect(details!.category).toBe("Food");
    const invalid = await post(owner, `/groups/${groupId}/expenses`, { ...body, idempotency_key: randomUUID(), receipt_itemisation: { ...body.receipt_itemisation, total_cents: 901 } });
    expect(invalid.status).toBe(400); expect(invalid.body.error.code).toBe("receipt_total_mismatch");
    const key = randomUUID();
    const correction = { description: "Reviewed correction", total_cents: 800, split: { mode: "exact", amounts: [{ user_id: owner, amount_cents: 800 }] }, idempotency_key: key };
    const revised = await post(owner, `/expenses/${first.body.data.id}/revise`, correction);
    expect(revised.status).toBe(201);
    const revisedRetry = await post(owner, `/expenses/${first.body.data.id}/revise`, correction);
    expect(revisedRetry.status).toBe(201); expect(revisedRetry.body.data.id).toBe(revised.body.data.id);
  });
  it("stores the shares so they sum to the total in the database too", async () => {
    const r = await addExpense({ total_cents: 7_777 });
    const [row] = await sql`
      SELECT COALESCE(SUM(amount_cents), 0)::int AS total
      FROM expense_shares WHERE expense_id = ${r.body.data.id}::uuid`;
    expect(row!.total).toBe(7_777);
  });

  it("defaults the payer to whoever recorded it", async () => {
    const r = await addExpense();
    expect(r.body.data.paid_by).toBe(owner);
  });

  it("lets a member record that somebody else paid", async () => {
    const r = await post(a, `/groups/${groupId}/expenses`, {
      description: "Sarah got the drinks", total_cents: 3_000, paid_by: b,
      split: { mode: "equal", participants: [a, b, c] },
    });
    expect(r.status).toBe(201);
    expect(r.body.data.paid_by).toBe(b);
  });

  it("refuses somebody who is not in the group", async () => {
    const r = await addExpense({
      split: { mode: "equal", participants: [owner, stranger] },
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("not_a_group_member");
  });

  it("refuses a stranger adding one at all", async () => {
    const r = await post(stranger, `/groups/${groupId}/expenses`, {
      description: "Cheeky", total_cents: 100,
      split: { mode: "equal", participants: [stranger] },
    });
    expect(r.status).toBe(403);
  });

  it("passes a split error through as the client's mistake", async () => {
    const r = await addExpense({
      total_cents: 1_000,
      split: { mode: "exact", amounts: [{ user_id: owner, amount_cents: 999 }] },
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("exact_does_not_sum");
  });

  it("refuses a negative total before it reaches the database", async () => {
    expect((await addExpense({ total_cents: -500 })).status).toBe(400);
  });

  it("rotates who takes the leftover cent between expenses", async () => {
    // A fresh group so the offset counter starts from a known place.
    const g = await post(owner, "/groups", { name: "Rotation" });
    const gid = g.body.data.id;
    const token = g.body.data.invite.token;
    for (const u of [a, b]) await post(u, `/invites/${token}/accept`);

    const takers = new Set<string>();
    for (let i = 0; i < 3; i += 1) {
      const r = await post(owner, `/groups/${gid}/expenses`, {
        description: `Round ${i}`, total_cents: 1_000,
        split: { mode: "equal", participants: [owner, a, b] },
      });
      const extra = (r.body.data.shares as { user_id: string; amount_cents: number }[])
        .find((s) => s.amount_cents === 334)!;
      takers.add(extra.user_id);
    }
    expect(takers.size).toBeGreaterThan(1);
  });
});

describe("the other split modes", () => {
  const modes: Array<[string, unknown, number[]]> = [
    ["percent", { mode: "percent", parts: [
      { user_id: "A", basis_points: 5_000 }, { user_id: "B", basis_points: 5_000 },
    ] }, [5_000, 5_000]],
    ["shares", { mode: "shares", weights: [
      { user_id: "A", weight: 3 }, { user_id: "B", weight: 1 },
    ] }, [7_500, 2_500]],
    ["adjustment", { mode: "adjustment", participants: ["A", "B"],
      adjustments: [{ user_id: "A", delta_cents: 1_000 }] }, [5_500, 4_500]],
  ];

  for (const [name, template, expected] of modes) {
    it(`splits by ${name}`, async () => {
      const input = JSON.parse(JSON.stringify(template).replaceAll('"A"', `"${a}"`).replaceAll('"B"', `"${b}"`));
      const r = await post(owner, `/groups/${groupId}/expenses`, {
        description: `By ${name}`, total_cents: 10_000, split: input,
      });
      expect(r.status).toBe(201);
      const shares = r.body.data.shares as { user_id: string; amount_cents: number }[];
      expect(shares.find((s) => s.user_id === a)!.amount_cents).toBe(expected[0]);
      expect(shares.find((s) => s.user_id === b)!.amount_cents).toBe(expected[1]);
    });
  }

  it("splits a receipt line by line", async () => {
    const r = await post(owner, `/groups/${groupId}/expenses`, {
      description: "Receipt", total_cents: 3_000,
      split: { mode: "itemised", items: [
        { label: "Two mains", amount_cents: 2_000, participants: [a, b] },
        { label: "One beer",  amount_cents: 1_000, participants: [a] },
      ] },
    });
    expect(r.status).toBe(201);
    const shares = r.body.data.shares as { user_id: string; amount_cents: number }[];
    expect(shares.find((s) => s.user_id === a)!.amount_cents).toBe(2_000);
    expect(shares.find((s) => s.user_id === b)!.amount_cents).toBe(1_000);
  });
});

/* ── correcting ───────────────────────────────────────────────────────────── */

describe("correcting an expense", () => {
  it("supersedes rather than edits", async () => {
    const original = (await addExpense({ total_cents: 5_000 })).body.data;
    const r = await post(owner, `/expenses/${original.id}/revise`, {
      description: "Dinner, corrected", total_cents: 12_000,
      split: { mode: "equal", participants: everyone() },
    });

    expect(r.status).toBe(201);
    expect(r.body.data.supersedes).toBe(original.id);
    expect(r.body.data.total_cents).toBe(12_000);

    const old = await get(owner, `/expenses/${original.id}`);
    expect(old.body.data.voided_at).not.toBeNull();
    // The original's shares survive, so anything settled against them still
    // reconciles — it is voided, not deleted.
    expect(old.body.data.shares).toHaveLength(5);
  });

  it("refuses to correct the same expense twice", async () => {
    const original = (await addExpense({ total_cents: 5_000 })).body.data;
    await post(owner, `/expenses/${original.id}/revise`, {
      description: "First", total_cents: 6_000,
      split: { mode: "equal", participants: everyone() },
    });
    const again = await post(owner, `/expenses/${original.id}/revise`, {
      description: "Second", total_cents: 7_000,
      split: { mode: "equal", participants: everyone() },
    });
    expect(again.status).toBe(409);
  });

  it("refuses somebody else's expense", async () => {
    const mine = (await post(a, `/groups/${groupId}/expenses`, {
      description: "A paid", total_cents: 2_000, split: { mode: "equal", participants: [a, b] },
    })).body.data;
    const r = await post(c, `/expenses/${mine.id}/void`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("not_your_expense");
  });

  it("refuses to void twice", async () => {
    const e = (await addExpense({ total_cents: 2_000 })).body.data;
    expect((await post(owner, `/expenses/${e.id}/void`)).status).toBe(200);
    expect((await post(owner, `/expenses/${e.id}/void`)).status).toBe(409);
  });
});

/* ── the sheet ────────────────────────────────────────────────────────────── */

describe("balances", () => {
  /** Its own group, so the sums are not moved by another test's expenses. */
  async function freshGroup() {
    const g = await post(owner, "/groups", { name: `Ledger ${Math.random()}` });
    const token = g.body.data.invite.token;
    for (const u of [a, b]) await post(u, `/invites/${token}/accept`);
    return g.body.data.id as string;
  }

  it("credits the payer and debits everyone else", async () => {
    const gid = await freshGroup();
    await post(owner, `/groups/${gid}/expenses`, {
      description: "Court", total_cents: 9_000,
      split: { mode: "equal", participants: [owner, a, b] },
    });

    const sheet = (await get(owner, `/groups/${gid}/balances`)).body.data;
    const net = (u: string) => sheet.balances.find((x: any) => x.user_id === u).net_cents;
    expect(net(owner)).toBe(6_000);
    expect(net(a)).toBe(-3_000);
    expect(net(b)).toBe(-3_000);
    expect(sheet.you).toBe(6_000);
  });

  it("always sums to zero", async () => {
    const gid = await freshGroup();
    await post(owner, `/groups/${gid}/expenses`, {
      description: "One", total_cents: 10_001, split: { mode: "equal", participants: [owner, a, b] },
    });
    await post(a, `/groups/${gid}/expenses`, {
      description: "Two", total_cents: 3_337, split: { mode: "equal", participants: [a, b] },
    });
    await post(b, `/groups/${gid}/settlements`, { to_user_id: owner, amount_cents: 1_234 });

    const sheet = (await get(owner, `/groups/${gid}/balances`)).body.data;
    expect(sheet.balances.reduce((n: number, x: any) => n + x.net_cents, 0)).toBe(0);
  });

  it("nets two debts between the same pair into one", async () => {
    const gid = await freshGroup();
    await post(owner, `/groups/${gid}/expenses`, {
      description: "Owner paid", total_cents: 10_000, split: { mode: "equal", participants: [owner, a] },
    });
    await post(a, `/groups/${gid}/expenses`, {
      description: "A paid", total_cents: 4_000, split: { mode: "equal", participants: [owner, a] },
    });

    const sheet = (await get(owner, `/groups/${gid}/balances`)).body.data;
    expect(sheet.transfers).toEqual([
      { from_user_id: a, to_user_id: owner, amount_cents: 3_000, pending_cents: 0, additional_cents: 3_000 },
    ]);
  });

  it("leaves a WIBEZ-collected expense out of the ledger entirely", async () => {
    const gid = await freshGroup();
    // Written directly: the route for this is the per-member collection rail.
    // Nobody in the group is out of pocket, so nobody owes anybody.
    await sql.begin(async (tx) => {
      const [e] = await tx`
        INSERT INTO expenses (group_id, collected_by, paid_by, created_by, description,
                              total_cents, split_mode)
        VALUES (${gid}::uuid, 'wibez', NULL, ${owner}, 'Each paid WIBEZ', 6000, 'equal')
        RETURNING id`;
      await tx`INSERT INTO expense_shares (expense_id, user_id, amount_cents)
               VALUES (${e!.id}, ${owner}, 3000), (${e!.id}, ${a}, 3000)`;
    });

    const sheet = (await get(owner, `/groups/${gid}/balances`)).body.data;
    expect(sheet.balances).toEqual([]);
    expect(sheet.transfers).toEqual([]);
  });

  it("uses fewer transfers once the group turns simplification on", async () => {
    const gid = await freshGroup();
    // owner paid for everyone; a paid for b. Pairwise: 2 debts to owner + 1 to a.
    await post(owner, `/groups/${gid}/expenses`, {
      description: "Owner", total_cents: 9_000, split: { mode: "equal", participants: [owner, a, b] },
    });
    await post(a, `/groups/${gid}/expenses`, {
      description: "A", total_cents: 3_000, split: { mode: "equal", participants: [b] },
    });

    const before = (await get(owner, `/groups/${gid}/balances`)).body.data;
    expect(before.simplified).toBe(false);

    await sql`UPDATE groups SET simplify_debts = TRUE WHERE id = ${gid}::uuid`;
    const after = (await get(owner, `/groups/${gid}/balances`)).body.data;

    expect(after.simplified).toBe(true);
    expect(after.transfers.length).toBeLessThan(before.transfers.length);
    // And it still settles everyone.
    const net = new Map<string, number>(after.balances.map((x: any) => [x.user_id, x.net_cents]));
    for (const t of after.transfers) {
      net.set(t.from_user_id, net.get(t.from_user_id)! + t.amount_cents);
      net.set(t.to_user_id, net.get(t.to_user_id)! - t.amount_cents);
    }
    expect([...net.values()].every((n) => n === 0)).toBe(true);
  });

  it("403s a stranger", async () => {
    expect((await get(stranger, `/groups/${groupId}/balances`)).status).toBe(403);
  });
});

/* ── leaving ──────────────────────────────────────────────────────────────── */

describe("a member who leaves still owes", () => {
  it("keeps them on the sheet, and lets them read and settle it", async () => {
    const g = await post(owner, "/groups", { name: "Leavers" });
    const gid = g.body.data.id;
    const token = g.body.data.invite.token;
    await post(a, `/invites/${token}/accept`);

    await post(owner, `/groups/${gid}/expenses`, {
      description: "Before they left", total_cents: 4_000,
      split: { mode: "equal", participants: [owner, a] },
    });

    await sql`UPDATE group_members SET left_at = NOW()
              WHERE group_id = ${gid}::uuid AND user_id = ${a}`;

    // requireMember would 403 here — which would mean leaving cancelled the debt.
    const sheet = await get(a, `/groups/${gid}/balances`);
    expect(sheet.status).toBe(200);
    expect(sheet.body.data.you).toBe(-2_000);
    expect(sheet.body.data.balances.find((x: any) => x.user_id === a).has_left).toBe(true);
    // Still sums to zero with a departed member on it.
    expect(sheet.body.data.balances.reduce((n: number, x: any) => n + x.net_cents, 0)).toBe(0);

    const settle = await post(a, `/groups/${gid}/settlements`, {
      to_user_id: owner, amount_cents: 2_000,
    });
    expect(settle.status).toBe(201);

    // But they cannot be put on a new bill for a night they were not part of.
    const added = await post(owner, `/groups/${gid}/expenses`, {
      description: "After", total_cents: 1_000,
      split: { mode: "equal", participants: [owner, a] },
    });
    expect(added.status).toBe(400);
    expect(added.body.error.code).toBe("not_a_group_member");
  });
});

/* ── settling ─────────────────────────────────────────────────────────────── */

describe("settling up", () => {
  async function owing() {
    const g = await post(owner, "/groups", { name: `Settle ${Math.random()}` });
    const gid = g.body.data.id;
    const token = g.body.data.invite.token;
    await post(a, `/invites/${token}/accept`);
    await post(owner, `/groups/${gid}/expenses`, {
      description: "Court", total_cents: 6_000,
      split: { mode: "equal", participants: [owner, a] },
    });
    return gid as string;
  }

  it("keeps claimed money pending until recipient confirmation", async () => {
    const gid = await owing();
    const r = await post(a, `/groups/${gid}/settlements`, { to_user_id: owner, amount_cents: 3_000 });
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe("claimed");
    expect(r.body.data.reference).toMatch(/^SPLIT-/);

    const sheet = (await get(a, `/groups/${gid}/balances`)).body.data;
    expect(sheet.you).toBe(-3_000);
    await post(owner, `/settlements/${r.body.data.id}/confirm`);
    expect((await get(a, `/groups/${gid}/balances`)).body.data.you).toBe(0);
  });

  it("puts the debt back when the payee disputes it", async () => {
    const gid = await owing();
    const s = (await post(a, `/groups/${gid}/settlements`, {
      to_user_id: owner, amount_cents: 3_000,
    })).body.data;

    const disputed = await post(owner, `/settlements/${s.id}/dispute`, { reason: "Nothing arrived" });
    expect(disputed.status).toBe(200);

    const sheet = (await get(a, `/groups/${gid}/balances`)).body.data;
    expect(sheet.you).toBe(-3_000);
  });

  it("only lets the payee confirm or dispute", async () => {
    const gid = await owing();
    const s = (await post(a, `/groups/${gid}/settlements`, {
      to_user_id: owner, amount_cents: 3_000,
    })).body.data;

    // The debtor confirming their own payment would be clearing a debt by
    // assertion, which is exactly what the payee's confirmation is for.
    const self = await post(a, `/settlements/${s.id}/confirm`);
    expect(self.status).toBe(403);
    expect(self.body.error.code).toBe("not_the_payee");

    expect((await post(owner, `/settlements/${s.id}/confirm`)).body.data.status).toBe("confirmed");
  });

  it("lets the payer take back an unconfirmed claim, but not a confirmed one", async () => {
    const gid = await owing();
    const s = (await post(a, `/groups/${gid}/settlements`, {
      to_user_id: owner, amount_cents: 3_000,
    })).body.data;

    expect((await post(owner, `/settlements/${s.id}/cancel`)).status).toBe(403);
    expect((await post(a, `/settlements/${s.id}/cancel`)).body.data.status).toBe("cancelled");

    // Cancelled money is not paid money.
    expect((await get(a, `/groups/${gid}/balances`)).body.data.you).toBe(-3_000);
  });

  it("treats a repeated tap as one settlement", async () => {
    const gid = await owing();
    const key = `idem-${Date.now()}-${Math.random()}`;
    const first = await post(a, `/groups/${gid}/settlements`, {
      to_user_id: owner, amount_cents: 3_000, idempotency_key: key,
    });
    const second = await post(a, `/groups/${gid}/settlements`, {
      to_user_id: owner, amount_cents: 3_000, idempotency_key: key,
    });

    expect(second.body.data.id).toBe(first.body.data.id);
    const rows = await sql`SELECT 1 FROM settlements WHERE group_id = ${gid}::uuid`;
    expect(rows).toHaveLength(1);
  });

  it("refuses paying yourself", async () => {
    const gid = await owing();
    const r = await post(a, `/groups/${gid}/settlements`, { to_user_id: a, amount_cents: 100 });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("cannot_pay_yourself");
  });

  it("refuses paying somebody outside the group's money", async () => {
    const gid = await owing();
    const r = await post(a, `/groups/${gid}/settlements`, { to_user_id: stranger, amount_cents: 100 });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("payee_not_in_group");
  });
});

/* ── the watchdog ─────────────────────────────────────────────────────────── */

describe("the ledger drift check", () => {
  it("stays quiet on a healthy ledger", async () => {
    await addExpense({ total_cents: 5_000 });
    expect(await checkLedgerDrift()).toEqual([]);
  });

  it("catches an unbalanced expense if the trigger is ever removed", async () => {
    // The whole value of this check is that it fires when a guarantee has been
    // taken away, so the test takes it away. Disabling the trigger is the only
    // way to reach the state it watches for.

    // Both triggers have to go: the one on `expenses` catches the bare insert
    // before the one on `expense_shares` ever sees a row.
    await sql`ALTER TABLE expenses       DISABLE TRIGGER expense_has_shares_guard`;
    await sql`ALTER TABLE expense_shares DISABLE TRIGGER expense_shares_sum_guard`;
    let brokenId: string | null = null;
    try {
      const [e] = await sql`
        INSERT INTO expenses (group_id, paid_by, created_by, description, total_cents, split_mode)
        VALUES (${groupId}::uuid, ${owner}, ${owner}, 'Broken', 9000, 'equal')
        RETURNING id`;
      brokenId = e!.id as string;
      await sql`INSERT INTO expense_shares (expense_id, user_id, amount_cents)
                VALUES (${brokenId}, ${a}::uuid, 1000)`;

      expect(await checkLedgerDrift()).toContain(brokenId);
    } finally {
      await sql`ALTER TABLE expenses       ENABLE TRIGGER expense_has_shares_guard`;
      await sql`ALTER TABLE expense_shares ENABLE TRIGGER expense_shares_sum_guard`;
      if (brokenId) await sql`DELETE FROM expenses WHERE id = ${brokenId}`;
    }

    expect(await checkLedgerDrift()).toEqual([]);
  });
});
