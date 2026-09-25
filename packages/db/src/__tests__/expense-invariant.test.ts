import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import postgres from "postgres";

/**
 * The allocation invariant lives in Postgres (migration 0009), so these are the
 * only tests protecting it. A cent that fails to reach somebody's share is a
 * cent nobody is asked for and nobody notices, which is exactly the failure the
 * splitter exists to prevent — so like the status guard, these must never be
 * skipped.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is required. The expense invariant is enforced in Postgres, " +
      "so these tests cannot run without a database.",
  );
}

const sql = postgres(DATABASE_URL);

let payerId: string;
let aId: string;
let bId: string;
let groupId: string;

const stamp = Date.now();

beforeAll(async () => {
  const mk = async (name: string, role: "member" | "admin" = "member") => {
    const [u] = await sql`
      INSERT INTO users (firebase_uid, display_name, dob, role)
      VALUES (${`expense-${name}-${stamp}`}, ${name}, '1995-01-01', ${role})
      RETURNING id`;
    return u!.id as string;
  };
  payerId = await mk("Payer");
  aId = await mk("A");
  bId = await mk("B");

  const [g] = await sql`
    INSERT INTO groups (name, kind, created_by) VALUES ('Expense Group', 'invite', ${payerId})
    RETURNING id`;
  groupId = g!.id as string;

  for (const u of [payerId, aId, bId]) {
    await sql`INSERT INTO group_members (group_id, user_id, role)
              VALUES (${groupId}, ${u}, ${u === payerId ? "owner" : "member"})`;
  }
});

beforeEach(async () => {
  await sql`DELETE FROM expenses WHERE group_id = ${groupId}`;
});

afterAll(async () => {
  await sql`DELETE FROM settlements WHERE group_id = ${groupId}`;
  await sql`DELETE FROM expenses WHERE group_id = ${groupId}`;
  await sql`DELETE FROM group_members WHERE group_id = ${groupId}`;
  await sql`DELETE FROM groups WHERE id = ${groupId}`;
  await sql`DELETE FROM payout_proxies WHERE user_id IN (${payerId}, ${aId}, ${bId})`;
  await sql`DELETE FROM users WHERE id IN (${payerId}, ${aId}, ${bId})`;
  await sql.end();
});

/** Insert an expense and its shares the way the API will: one transaction. */
async function writeExpense(
  total: number,
  shares: ReadonlyArray<[string, number]>,
  opts: { collected_by?: "member" | "wibez" } = {},
) {
  return sql.begin(async (tx) => {
    const [e] = await tx`
      INSERT INTO expenses
        (group_id, collected_by, paid_by, created_by, description, total_cents, split_mode)
      VALUES (${groupId}, ${opts.collected_by ?? "member"},
              ${opts.collected_by === "wibez" ? null : payerId},
              ${payerId}, 'Dinner', ${total}, 'equal')
      RETURNING id`;
    const id = e!.id as string;
    for (const [user_id, amount_cents] of shares) {
      await tx`INSERT INTO expense_shares (expense_id, user_id, amount_cents)
               VALUES (${id}, ${user_id}, ${amount_cents})`;
    }
    return id;
  });
}

describe("the allocation invariant", () => {
  it("commits an expense whose shares sum exactly", async () => {
    const id = await writeExpense(9_000, [[payerId, 3_000], [aId, 3_000], [bId, 3_000]]);
    const [row] = await sql`
      SELECT COALESCE(SUM(amount_cents), 0)::int AS total
      FROM expense_shares WHERE expense_id = ${id}`;
    expect(row!.total).toBe(9_000);
  });

  it("rejects shares that come up short", async () => {
    await expect(
      writeExpense(9_000, [[payerId, 3_000], [aId, 3_000], [bId, 2_999]]),
    ).rejects.toThrow(/sum to 8999 cents but the expense is 9000/);
  });

  it("rejects shares that come to more than the expense", async () => {
    await expect(
      writeExpense(9_000, [[payerId, 3_000], [aId, 3_000], [bId, 3_001]]),
    ).rejects.toThrow(/sum to 9001 cents but the expense is 9000/);
  });

  it("rejects an expense with no shares at all", async () => {
    // The share trigger never fires for this one — nothing touches
    // expense_shares. The second trigger, on expenses, is what catches it.
    await expect(writeExpense(9_000, [])).rejects.toThrow(/sum to 0 cents/);
  });

  it("raises P0010 so the API can map it rather than 500", async () => {
    const err = await writeExpense(100, [[aId, 99]]).catch((e) => e);
    expect(err.code).toBe("P0010");
  });

  it("rejects a later UPDATE that unbalances the shares", async () => {
    const id = await writeExpense(9_000, [[payerId, 3_000], [aId, 3_000], [bId, 3_000]]);
    await expect(
      sql`UPDATE expense_shares SET amount_cents = 1 WHERE expense_id = ${id} AND user_id = ${aId}`,
    ).rejects.toThrow(/sum to/);
  });

  it("rejects deleting one person's share and leaving the rest", async () => {
    const id = await writeExpense(9_000, [[payerId, 3_000], [aId, 3_000], [bId, 3_000]]);
    await expect(
      sql`DELETE FROM expense_shares WHERE expense_id = ${id} AND user_id = ${bId}`,
    ).rejects.toThrow(/sum to/);
  });

  it("allows a reallocation that keeps the total, in one transaction", async () => {
    const id = await writeExpense(9_000, [[payerId, 3_000], [aId, 3_000], [bId, 3_000]]);
    // Deferred, so the books are allowed to be momentarily unbalanced inside the
    // transaction — they just cannot be at COMMIT.
    await sql.begin(async (tx) => {
      await tx`UPDATE expense_shares SET amount_cents = 4_000
               WHERE expense_id = ${id} AND user_id = ${aId}`;
      await tx`UPDATE expense_shares SET amount_cents = 2_000
               WHERE expense_id = ${id} AND user_id = ${bId}`;
    });
    const [row] = await sql`
      SELECT COALESCE(SUM(amount_cents), 0)::int AS total
      FROM expense_shares WHERE expense_id = ${id}`;
    expect(row!.total).toBe(9_000);
  });

  it("lets the whole expense be deleted, shares and all", async () => {
    const id = await writeExpense(9_000, [[payerId, 4_500], [aId, 4_500]]);
    await sql`DELETE FROM expenses WHERE id = ${id}`;
    const rows = await sql`SELECT 1 FROM expense_shares WHERE expense_id = ${id}`;
    expect(rows).toHaveLength(0);
  });

  it("refuses a zero or negative total before the trigger even runs", async () => {
    await expect(writeExpense(0, [[aId, 0]])).rejects.toThrow(/expenses_total_positive/);
    await expect(writeExpense(-100, [[aId, -100]])).rejects.toThrow(/expenses_total_positive/);
  });

  it("refuses a negative share", async () => {
    await expect(
      writeExpense(100, [[aId, 200], [bId, -100]]),
    ).rejects.toThrow(/expense_shares_non_negative/);
  });
});

describe("who paid", () => {
  it("requires a payer when a member collected", async () => {
    await expect(sql`
      INSERT INTO expenses (group_id, collected_by, paid_by, created_by, description,
                            total_cents, split_mode)
      VALUES (${groupId}, 'member', NULL, ${payerId}, 'Nobody paid', 100, 'equal')
    `).rejects.toThrow(/expenses_payer_matches_collector/);
  });

  it("refuses a payer when WIBEZ collected — nobody in the group is out of pocket", async () => {
    await expect(sql`
      INSERT INTO expenses (group_id, collected_by, paid_by, created_by, description,
                            total_cents, split_mode)
      VALUES (${groupId}, 'wibez', ${payerId}, ${payerId}, 'Both', 100, 'equal')
    `).rejects.toThrow(/expenses_payer_matches_collector/);
  });

  it("accepts a WIBEZ-collected expense with no payer", async () => {
    const id = await writeExpense(600, [[aId, 300], [bId, 300]], { collected_by: "wibez" });
    const [row] = await sql`SELECT paid_by, collected_by FROM expenses WHERE id = ${id}`;
    expect(row!.paid_by).toBeNull();
    expect(row!.collected_by).toBe("wibez");
  });
});

describe("immutability", () => {
  it("rejects editing the total", async () => {
    const id = await writeExpense(9_000, [[payerId, 4_500], [aId, 4_500]]);
    await expect(
      sql`UPDATE expenses SET total_cents = 12_000 WHERE id = ${id}`,
    ).rejects.toThrow(/Expenses are immutable/);
  });

  it("rejects changing who paid", async () => {
    const id = await writeExpense(9_000, [[payerId, 4_500], [aId, 4_500]]);
    await expect(
      sql`UPDATE expenses SET paid_by = ${aId} WHERE id = ${id}`,
    ).rejects.toThrow(/Expenses are immutable/);
  });

  it("raises P0011 so the API can map it", async () => {
    const id = await writeExpense(100, [[aId, 100]]);
    const err = await sql`UPDATE expenses SET split_mode = 'exact' WHERE id = ${id}`
      .catch((e) => e);
    expect(err.code).toBe("P0011");
  });

  it("allows voiding, which is how a correction happens", async () => {
    const id = await writeExpense(9_000, [[payerId, 4_500], [aId, 4_500]]);
    await sql`UPDATE expenses SET voided_at = NOW(), voided_by = ${payerId} WHERE id = ${id}`;
    const [row] = await sql`SELECT voided_at FROM expenses WHERE id = ${id}`;
    expect(row!.voided_at).not.toBeNull();
  });

  it("allows a revision to point at what it replaces", async () => {
    const original = await writeExpense(9_000, [[payerId, 4_500], [aId, 4_500]]);
    const revision = await sql.begin(async (tx) => {
      const [e] = await tx`
        INSERT INTO expenses (group_id, paid_by, created_by, description, total_cents,
                              split_mode, supersedes)
        VALUES (${groupId}, ${payerId}, ${payerId}, 'Dinner', 12000, 'equal', ${original})
        RETURNING id`;
      const id = e!.id as string;
      await tx`INSERT INTO expense_shares (expense_id, user_id, amount_cents)
               VALUES (${id}, ${payerId}, 6000), (${id}, ${aId}, 6000)`;
      await tx`UPDATE expenses SET voided_at = NOW() WHERE id = ${original}`;
      return id;
    });

    const [row] = await sql`SELECT supersedes FROM expenses WHERE id = ${revision}`;
    expect(row!.supersedes).toBe(original);
  });
});

describe("settlements", () => {
  it("refuses paying yourself", async () => {
    await expect(sql`
      INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents)
      VALUES (${groupId}, ${aId}, ${aId}, 100)
    `).rejects.toThrow(/settlements_distinct_party/);
  });

  it("refuses a zero or negative amount", async () => {
    await expect(sql`
      INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents)
      VALUES (${groupId}, ${aId}, ${bId}, 0)
    `).rejects.toThrow(/settlements_positive/);
  });

  it("collapses a repeated claim onto one row", async () => {
    const key = `idem-${stamp}`;
    await sql`INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents,
                                       idempotency_key)
              VALUES (${groupId}, ${aId}, ${bId}, 1200, ${key})`;
    await expect(sql`
      INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents,
                               idempotency_key)
      VALUES (${groupId}, ${aId}, ${bId}, 1200, ${key})
    `).rejects.toThrow(/settlements_idempotency_key/);
    await sql`DELETE FROM settlements WHERE group_id = ${groupId}`;
  });
});
