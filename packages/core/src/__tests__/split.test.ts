import { describe, it, expect } from "vitest";
import {
  BASIS_POINTS_TOTAL,
  MAX_EXPENSE_CENTS,
  MAX_PARTICIPANTS,
  MAX_WEIGHT,
  largestRemainder,
  netBalances,
  pairwiseDebts,
  simplifyDebts,
  splitExpense,
  type Balance,
  type LedgerEntry,
  type Share,
  type SplitInput,
  type UserId,
} from "../split";

/**
 * Property-style tests over generated inputs.
 *
 * A hand-rolled seeded generator rather than a property-testing dependency: the
 * repo has none, and fifteen lines of LCG buys the same thing here — a few
 * thousand cases per property, reproducible from the seed when one fails.
 */
function rng(seed: number) {
  let state = seed >>> 0;
  return {
    /** [0, max) */
    int(max: number) {
      state = (state * 1_664_525 + 1_013_904_223) >>> 0;
      return state % max;
    },
    between(lo: number, hi: number) {
      return lo + this.int(hi - lo + 1);
    },
  };
}

/** Stable, sortable, and unique — user ids are uuids in the real thing. */
const user = (i: number): UserId => `u${String(i).padStart(3, "0")}`;
const users = (n: number) => Array.from({ length: n }, (_, i) => user(i));

const shuffle = (xs: readonly string[], r: ReturnType<typeof rng>) => {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = r.int(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

const unwrap = (result: ReturnType<typeof splitExpense>): readonly Share[] => {
  if (!result.ok) throw new Error(`expected a split, got ${result.error}: ${result.detail}`);
  return result.shares;
};

const sum = (shares: readonly Share[]) => shares.reduce((n, s) => n + s.amount_cents, 0);

/** One generated input per mode, over the same participants and total. */
function generate(mode: SplitInput["mode"], total: number, people: readonly UserId[], r: ReturnType<typeof rng>): SplitInput {
  switch (mode) {
    case "equal":
      return { mode, participants: people };

    case "exact": {
      // Random amounts that sum to exactly the total, by construction.
      const amounts = people.map(() => 0);
      let left = total;
      for (let i = 0; i < people.length - 1; i += 1) {
        const take = r.int(Math.floor(left / 2) + 1);
        amounts[i] = take;
        left -= take;
      }
      amounts[people.length - 1] = left;
      return { mode, amounts: people.map((user_id, i) => ({ user_id, amount_cents: amounts[i]! })) };
    }

    case "percent": {
      const parts = people.map(() => 0);
      let left = BASIS_POINTS_TOTAL;
      for (let i = 0; i < people.length - 1; i += 1) {
        const take = r.int(Math.floor(left / 2) + 1);
        parts[i] = take;
        left -= take;
      }
      parts[people.length - 1] = left;
      return { mode, parts: people.map((user_id, i) => ({ user_id, basis_points: parts[i]! })) };
    }

    case "shares":
      return { mode, weights: people.map((user_id) => ({ user_id, weight: r.between(1, 9) })) };

    case "adjustment": {
      // Keep the deltas well under the total so the residual stays positive and
      // no share can go negative — those are their own tests.
      const budget = Math.floor(total / (people.length * 4));
      return {
        mode,
        participants: people,
        adjustments: people
          .filter(() => r.int(2) === 0)
          .map((user_id) => ({ user_id, delta_cents: r.int(budget + 1) })),
      };
    }

    case "itemised": {
      const count = r.between(1, 4);
      const amounts = Array.from({ length: count }, () => 0);
      let left = total;
      for (let i = 0; i < count - 1; i += 1) {
        const take = r.between(1, Math.max(1, left - (count - i - 1)));
        amounts[i] = take;
        left -= take;
      }
      amounts[count - 1] = left;
      return {
        mode,
        items: amounts.map((amount_cents, i) => ({
          label: `item ${i}`,
          amount_cents,
          // At least one person on every item.
          participants: people.filter((_, j) => j === 0 || r.int(2) === 0),
        })),
      };
    }
  }
}

const MODES = ["equal", "exact", "percent", "shares", "adjustment", "itemised"] as const;

/* ── 1. allocation: the whole point of the file ───────────────────────────── */

describe("every mode allocates exactly the total", () => {
  for (const mode of MODES) {
    it(`${mode} — shares sum to the total, over 400 generated cases`, () => {
      const r = rng(0xbeef + mode.length);
      for (let i = 0; i < 400; i += 1) {
        const total = r.between(1, 5_000_00);
        const people = users(r.between(1, 8));
        const shares = unwrap(splitExpense({
          total_cents: total,
          input: generate(mode, total, people, r),
          rounding_offset: r.int(7),
        }));
        expect(sum(shares)).toBe(total);
      }
    });
  }

  it("splits one cent between five people without losing or inventing one", () => {
    const shares = unwrap(splitExpense({ total_cents: 1, input: { mode: "equal", participants: users(5) } }));
    expect(sum(shares)).toBe(1);
    expect(shares.filter((s) => s.amount_cents === 1)).toHaveLength(1);
    expect(shares.filter((s) => s.amount_cents === 0)).toHaveLength(4);
  });

  it("gives the leftover cents of S$100.01 over 5 to exactly one person", () => {
    const shares = unwrap(splitExpense({ total_cents: 10_001, input: { mode: "equal", participants: users(5) } }));
    expect(sum(shares)).toBe(10_001);
    expect(shares.filter((s) => s.amount_cents === 2_001)).toHaveLength(1);
    expect(shares.filter((s) => s.amount_cents === 2_000)).toHaveLength(4);
  });
});

/* ── 2. non-negativity ───────────────────────────────────────────────────── */

describe("nobody is ever allocated a negative share", () => {
  for (const mode of MODES) {
    it(`${mode} — every share is zero or more`, () => {
      const r = rng(0x1234 + mode.length);
      for (let i = 0; i < 200; i += 1) {
        const total = r.between(1, 100_000);
        const people = users(r.between(1, 6));
        for (const share of unwrap(splitExpense({
          total_cents: total,
          input: generate(mode, total, people, r),
        }))) {
          expect(share.amount_cents).toBeGreaterThanOrEqual(0);
        }
      }
    });
  }

  it("errors rather than clamping when an adjustment would go below zero", () => {
    // 1000 over three is ~333 each; a −900 adjustment cannot be absorbed.
    const r = splitExpense({
      total_cents: 1_000,
      input: {
        mode: "adjustment",
        participants: users(3),
        adjustments: [{ user_id: user(0), delta_cents: -900 }],
      },
    });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe("adjustments_exceed_total");
  });
});

/* ── 3-5. determinism, order independence, idempotence ───────────────────── */

describe("the result does not depend on how it was asked for", () => {
  it("is unchanged when the participants are shuffled", () => {
    const r = rng(0x5150);
    for (let i = 0; i < 200; i += 1) {
      const total = r.between(1, 500_000);
      const people = users(r.between(2, 8));
      const straight = unwrap(splitExpense({
        total_cents: total, input: { mode: "equal", participants: people }, rounding_offset: 3,
      }));
      const shuffled = unwrap(splitExpense({
        total_cents: total, input: { mode: "equal", participants: shuffle(people, r) }, rounding_offset: 3,
      }));
      expect(shuffled).toEqual(straight);
    }
  });

  it("returns a byte-identical result for a repeated call", () => {
    const input = { total_cents: 12_345, input: { mode: "shares" as const,
      weights: [3, 1, 4, 1].map((weight, i) => ({ user_id: user(i), weight })) }, rounding_offset: 2 };
    expect(unwrap(splitExpense(input))).toEqual(unwrap(splitExpense(input)));
  });

  it("reproduces itself when fed back as exact amounts", () => {
    const r = rng(0x7777);
    for (let i = 0; i < 200; i += 1) {
      const total = r.between(1, 200_000);
      const people = users(r.between(1, 7));
      const first = unwrap(splitExpense({
        total_cents: total, input: generate("percent", total, people, r), rounding_offset: r.int(5),
      }));
      const again = unwrap(splitExpense({
        total_cents: total,
        input: { mode: "exact", amounts: first.map((s) => ({ user_id: s.user_id, amount_cents: s.amount_cents })) },
      }));
      expect(again.map((s) => [s.user_id, s.amount_cents]))
        .toEqual(first.map((s) => [s.user_id, s.amount_cents]));
    }
  });
});

/* ── 6. the leftover cent moves ──────────────────────────────────────────── */

describe("the rounding offset rotates who takes the extra cent", () => {
  it("spreads the leftover within one of even over a full rotation", () => {
    const people = users(5);
    const taken = new Map(people.map((p) => [p, 0]));

    // 10001 over 5 leaves exactly one extra cent each time.
    for (let offset = 0; offset < 5; offset += 1) {
      const shares = unwrap(splitExpense({
        total_cents: 10_001, input: { mode: "equal", participants: people }, rounding_offset: offset,
      }));
      const extra = shares.find((s) => s.amount_cents === 2_001)!;
      taken.set(extra.user_id, taken.get(extra.user_id)! + 1);
    }

    const counts = [...taken.values()];
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });

  it("does not change anything when the split is even", () => {
    const a = unwrap(splitExpense({ total_cents: 10_000, input: { mode: "equal", participants: users(5) }, rounding_offset: 0 }));
    const b = unwrap(splitExpense({ total_cents: 10_000, input: { mode: "equal", participants: users(5) }, rounding_offset: 3 }));
    expect(b).toEqual(a);
  });
});

/* ── 7-9. the ledger ─────────────────────────────────────────────────────── */

function ledger(r: ReturnType<typeof rng>, people: readonly UserId[]): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  for (let i = 0; i < r.between(1, 6); i += 1) {
    const total = r.between(1, 50_000);
    const on = people.filter((_, j) => j === 0 || r.int(2) === 0);
    entries.push({
      kind: "expense",
      expense_id: `e${i}`,
      paid_by: people[r.int(people.length)]!,
      shares: unwrap(splitExpense({ total_cents: total, input: { mode: "equal", participants: on } })),
    });
  }
  for (let i = 0; i < r.int(4); i += 1) {
    const from = people[r.int(people.length)]!;
    const to = people.filter((p) => p !== from)[r.int(Math.max(1, people.length - 1))] ?? people[0]!;
    if (from === to) continue;
    entries.push({
      kind: "settlement", settlement_id: `s${i}`,
      from_user_id: from, to_user_id: to, amount_cents: r.between(1, 20_000),
    });
  }
  return entries;
}

describe("balances", () => {
  it("always sum to zero", () => {
    const r = rng(0xabc);
    for (let i = 0; i < 300; i += 1) {
      const balances = netBalances(ledger(r, users(r.between(2, 7))));
      expect(balances.reduce((n, b) => n + b.net_cents, 0)).toBe(0);
    }
  });

  it("credits the payer and debits the participants", () => {
    const shares = unwrap(splitExpense({ total_cents: 9_000, input: { mode: "equal", participants: users(3) } }));
    const balances = netBalances([{ kind: "expense", expense_id: "e", paid_by: user(0), shares }]);
    expect(balances).toEqual([
      { user_id: user(0), net_cents: 6_000 },
      { user_id: user(1), net_cents: -3_000 },
      { user_id: user(2), net_cents: -3_000 },
    ]);
  });

  it("is cleared by settling", () => {
    const shares = unwrap(splitExpense({ total_cents: 9_000, input: { mode: "equal", participants: users(3) } }));
    const balances = netBalances([
      { kind: "expense", expense_id: "e", paid_by: user(0), shares },
      { kind: "settlement", settlement_id: "s1", from_user_id: user(1), to_user_id: user(0), amount_cents: 3_000 },
      { kind: "settlement", settlement_id: "s2", from_user_id: user(2), to_user_id: user(0), amount_cents: 3_000 },
    ]);
    expect(balances.every((b) => b.net_cents === 0)).toBe(true);
  });

  it("keeps a departed member on the sheet — the ledger is not the member list", () => {
    const shares = unwrap(splitExpense({ total_cents: 6_000, input: { mode: "equal", participants: users(2) } }));
    const balances = netBalances([{ kind: "expense", expense_id: "e", paid_by: user(0), shares }]);
    expect(balances.map((b) => b.user_id)).toEqual([user(0), user(1)]);
  });
});

const apply = (balances: readonly Balance[], transfers: readonly { from_user_id: UserId; to_user_id: UserId; amount_cents: number }[]) => {
  const net = new Map(balances.map((b) => [b.user_id, b.net_cents]));
  for (const t of transfers) {
    net.set(t.from_user_id, (net.get(t.from_user_id) ?? 0) + t.amount_cents);
    net.set(t.to_user_id, (net.get(t.to_user_id) ?? 0) - t.amount_cents);
  }
  return [...net.values()];
};

describe("simplifying debts", () => {
  it("settles everyone in at most n-1 transfers", () => {
    const r = rng(0xfeed);
    for (let i = 0; i < 300; i += 1) {
      const people = users(r.between(2, 8));
      const balances = netBalances(ledger(r, people));
      const transfers = simplifyDebts(balances);

      expect(apply(balances, transfers).every((n) => n === 0)).toBe(true);
      expect(transfers.length).toBeLessThanOrEqual(balances.length - 1);
      expect(transfers.every((t) => t.amount_cents > 0)).toBe(true);
      expect(transfers.every((t) => t.from_user_id !== t.to_user_id)).toBe(true);
    }
  });

  it("settles the same balances as the pairwise view", () => {
    const r = rng(0x2468);
    for (let i = 0; i < 200; i += 1) {
      const entries = ledger(r, users(r.between(2, 6)));
      const balances = netBalances(entries);
      expect(apply(balances, pairwiseDebts(entries)).every((n) => n === 0)).toBe(true);
      expect(apply(balances, simplifyDebts(balances)).every((n) => n === 0)).toBe(true);
    }
  });

  it("never routes a debt through a forbidden pair", () => {
    const balances: Balance[] = [
      { user_id: user(0), net_cents: -5_000 },
      { user_id: user(1), net_cents: 3_000 },
      { user_id: user(2), net_cents: 2_000 },
    ];
    const transfers = simplifyDebts(balances, { forbidden_pairs: [[user(0), user(1)]] });
    expect(transfers.some((t) => t.from_user_id === user(0) && t.to_user_id === user(1))).toBe(false);
    // u0 can only reach u2, so 2000 settles and 3000 of their debt stays put.
    expect(transfers).toEqual([{ from_user_id: user(0), to_user_id: user(2), amount_cents: 2_000 }]);
  });

  it("returns nothing when everyone is already square", () => {
    expect(simplifyDebts([{ user_id: user(0), net_cents: 0 }])).toEqual([]);
  });
});

describe("the pairwise view", () => {
  it("nets two debts in opposite directions into one", () => {
    const entries: LedgerEntry[] = [
      { kind: "expense", expense_id: "a", paid_by: user(0),
        shares: [{ user_id: user(1), amount_cents: 5_000, input_value: null }] },
      { kind: "expense", expense_id: "b", paid_by: user(1),
        shares: [{ user_id: user(0), amount_cents: 2_000, input_value: null }] },
    ];
    expect(pairwiseDebts(entries)).toEqual([
      { from_user_id: user(1), to_user_id: user(0), amount_cents: 3_000 },
    ]);
  });

  it("drops a pair that has squared up", () => {
    expect(pairwiseDebts([
      { kind: "expense", expense_id: "a", paid_by: user(0),
        shares: [{ user_id: user(1), amount_cents: 5_000, input_value: null }] },
      { kind: "settlement", settlement_id: "s", from_user_id: user(1), to_user_id: user(0), amount_cents: 5_000 },
    ])).toEqual([]);
  });
});

/* ── 10. the quote bridge ────────────────────────────────────────────────── */

describe("splitting a quote", () => {
  /** `admin.ts` rounds per-head UP so the group never collects less than the
   *  bill. Multiplying that back would collect more, so a split divides the
   *  total. This is the test that stops somebody 'simplifying' it later. */
  it("divides total_cents, never multiplies per_head_cents back", () => {
    const r = rng(0x9001);
    for (let i = 0; i < 300; i += 1) {
      const headcount = r.between(2, 12);
      const total = r.between(headcount, 500_000);
      const perHead = Math.ceil(total / headcount);

      const shares = unwrap(splitExpense({
        total_cents: total, input: { mode: "equal", participants: users(headcount) },
      }));

      expect(sum(shares)).toBe(total);
      expect(perHead * headcount).toBeGreaterThanOrEqual(total);
      for (const share of shares) expect(share.amount_cents).toBeLessThanOrEqual(perHead);
    }
  });
});

/* ── 11-12. refusals ─────────────────────────────────────────────────────── */

describe("refusals", () => {
  const refuses = (input: SplitInput, total: number, code: string) => {
    const r = splitExpense({ total_cents: total, input });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe(code);
  };

  it("refuses an expense with nobody on it", () => {
    refuses({ mode: "equal", participants: [] }, 1_000, "empty_participants");
  });

  it("refuses the same person twice", () => {
    refuses({ mode: "equal", participants: [user(0), user(0)] }, 1_000, "duplicate_participant");
  });

  it("refuses more people than a night out has", () => {
    refuses({ mode: "equal", participants: users(MAX_PARTICIPANTS + 1) }, 1_000, "too_many_participants");
  });

  it("refuses a zero or negative total", () => {
    refuses({ mode: "equal", participants: users(2) }, 0, "total_not_positive");
    refuses({ mode: "equal", participants: users(2) }, -500, "total_not_positive");
  });

  it("refuses fractional cents", () => {
    refuses({ mode: "equal", participants: users(2) }, 10.5, "total_not_positive");
  });

  it("refuses a total larger than the column", () => {
    refuses({ mode: "equal", participants: users(2) }, MAX_EXPENSE_CENTS + 1, "amount_out_of_range");
  });

  it("refuses exact amounts that do not add up", () => {
    refuses({ mode: "exact", amounts: [
      { user_id: user(0), amount_cents: 400 }, { user_id: user(1), amount_cents: 500 },
    ] }, 1_000, "exact_does_not_sum");
  });

  it("refuses percentages that are not exactly 100", () => {
    refuses({ mode: "percent", parts: [
      { user_id: user(0), basis_points: 5_000 }, { user_id: user(1), basis_points: 4_999 },
    ] }, 1_000, "percent_not_10000");
  });

  it("refuses weights that add up to nothing", () => {
    refuses({ mode: "shares", weights: [
      { user_id: user(0), weight: 0 }, { user_id: user(1), weight: 0 },
    ] }, 1_000, "weights_not_positive");
  });

  it("refuses a negative weight", () => {
    refuses({ mode: "shares", weights: [
      { user_id: user(0), weight: -1 }, { user_id: user(1), weight: 3 },
    ] }, 1_000, "weights_not_positive");
  });

  it("refuses an adjustment for somebody not on the expense", () => {
    refuses({ mode: "adjustment", participants: users(2),
      adjustments: [{ user_id: user(9), delta_cents: 100 }] }, 1_000, "unknown_participant");
  });

  it("refuses adjustments larger than the expense", () => {
    refuses({ mode: "adjustment", participants: users(2),
      adjustments: [{ user_id: user(0), delta_cents: 1_500 }] }, 1_000, "adjustments_exceed_total");
  });

  it("refuses items that do not add up to the expense", () => {
    refuses({ mode: "itemised", items: [
      { label: "beer", amount_cents: 400, participants: users(2) },
    ] }, 1_000, "items_do_not_sum");
  });

  it("refuses an arithmetic that would exceed exact integer range", () => {
    expect(() => largestRemainder(MAX_EXPENSE_CENTS, [
      { key: user(0), weight: MAX_WEIGHT + 1 }, { key: user(1), weight: 1 },
    ])).toThrowError(/larger than/);
  });
});

/* ── the primitive, on its own ───────────────────────────────────────────── */

describe("largestRemainder", () => {
  it("gives everyone their floor share plus the leftover by remainder", () => {
    // 100 over weights 1:1:1 → 34/33/33, and the 34 goes by the tie-break.
    const out = largestRemainder(100, [
      { key: "b", weight: 1 }, { key: "a", weight: 1 }, { key: "c", weight: 1 },
    ]);
    expect(out.reduce((n, o) => n + o.amount_cents, 0)).toBe(100);
    expect(out.map((o) => o.key)).toEqual(["a", "b", "c"]);
    expect(out.filter((o) => o.amount_cents === 34)).toHaveLength(1);
  });

  it("gives a zero weight nothing, and still sums", () => {
    const out = largestRemainder(999, [
      { key: "a", weight: 0 }, { key: "b", weight: 2 }, { key: "c", weight: 1 },
    ]);
    expect(out.find((o) => o.key === "a")!.amount_cents).toBe(0);
    expect(out.reduce((n, o) => n + o.amount_cents, 0)).toBe(999);
  });
});
