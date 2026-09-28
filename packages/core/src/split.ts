/**
 * Expense splitting and the group ledger — the money splitter's arithmetic.
 *
 * Pure. No DB access, no clock access, no I/O — every input is an argument, the
 * same contract `priority.ts` and `wibez.ts` keep. The mobile composer calls
 * `splitExpense` to render its live preview and the API calls the same function
 * to write the shares, so the number a member sees before they tap and the
 * number stored afterwards cannot disagree.
 *
 * Every value here is integer cents. Not one float touches money: percentages
 * are basis points and the apportionment is done with integer multiplication
 * and floor division, because `0.1 + 0.2` is where a splitter quietly loses a
 * cent and nobody can explain which one.
 *
 * The invariant this file exists to hold: **the shares always sum to exactly
 * the total.** Never `total ± n`. Postgres enforces the same thing on the way
 * in (migration 0009), so a bug here is caught rather than banked.
 */

/** int4 ceiling — the same guard `admin.ts` uses on quote totals. */
export const MAX_EXPENSE_CENTS = 2_147_483_647;

/** A group large enough to break this is a group, not a night out. */
export const MAX_PARTICIPANTS = 50;

/** Percentages are integers out of 10000. 12.5% is 1250, never 12.5. */
export const BASIS_POINTS_TOTAL = 10_000;

/**
 * Bounds `total × weight` under `Number.MAX_SAFE_INTEGER`. With the int4
 * ceiling above, 2.1e9 × 1e6 ≈ 2.1e15, comfortably inside 9.0e15.
 */
export const MAX_WEIGHT = 1_000_000;

export type UserId = string;

export type SplitMode =
  | "equal" | "exact" | "percent" | "shares" | "adjustment" | "itemised";

export type SplitItem = {
  label: string;
  amount_cents: number;
  participants: readonly UserId[];
};

export type SplitInput =
  | { mode: "equal"; participants: readonly UserId[] }
  | { mode: "exact"; amounts: ReadonlyArray<{ user_id: UserId; amount_cents: number }> }
  | { mode: "percent"; parts: ReadonlyArray<{ user_id: UserId; basis_points: number }> }
  | { mode: "shares"; weights: ReadonlyArray<{ user_id: UserId; weight: number }> }
  | {
      mode: "adjustment";
      participants: readonly UserId[];
      adjustments: ReadonlyArray<{ user_id: UserId; delta_cents: number }>;
    }
  | { mode: "itemised"; items: readonly SplitItem[] };

export type SplitRequest = {
  total_cents: number;
  input: SplitInput;
  /**
   * Rotates the tie-break, and nothing else.
   *
   * Someone has to take the leftover cent, and over many expenses it should not
   * always be the same person. A pure function cannot be fair over time on its
   * own — hashing the expense id would give pseudo-randomness, not fairness, and
   * the same member can still take it five times running. So the rotation is an
   * input: pass a per-group counter for real fairness, or 0 for plain
   * determinism. The caller stores the value it used, which makes any later
   * re-derivation byte-identical.
   */
  rounding_offset?: number;
};

export type Share = {
  user_id: UserId;
  amount_cents: number;
  /** The cents, basis points or weight this member was given. Null when the
   *  mode has no per-member input (itemised). */
  input_value: number | null;
};

export type SplitErrorCode =
  | "empty_participants"
  | "duplicate_participant"
  | "unknown_participant"
  | "too_many_participants"
  | "total_not_positive"
  | "exact_does_not_sum"
  | "percent_not_10000"
  | "weights_not_positive"
  | "adjustments_exceed_total"
  | "items_do_not_sum"
  | "amount_out_of_range";

export class SplitError extends Error {
  constructor(readonly code: SplitErrorCode, message: string) {
    super(message);
    this.name = "SplitError";
  }
}

export type SplitResult =
  | { ok: true; shares: readonly Share[] }
  | { ok: false; error: SplitErrorCode; detail: string };

/* ── helpers ──────────────────────────────────────────────────────────────── */

const isInt = (n: unknown): n is number => Number.isInteger(n);

function assertTotal(total: number): void {
  if (!isInt(total)) {
    throw new SplitError("total_not_positive", "A total has to be whole cents");
  }
  if (total <= 0) {
    throw new SplitError(
      "total_not_positive",
      "A total has to be more than nothing — a refund is its own expense, reversed",
    );
  }
  if (total > MAX_EXPENSE_CENTS) {
    throw new SplitError("amount_out_of_range", "That total is larger than we can store");
  }
}

function assertDistinct(keys: readonly string[]): void {
  if (keys.length === 0) {
    throw new SplitError("empty_participants", "Nobody is on this expense");
  }
  if (keys.length > MAX_PARTICIPANTS) {
    throw new SplitError(
      "too_many_participants",
      `At most ${MAX_PARTICIPANTS} people can be on one expense`,
    );
  }
  if (new Set(keys).size !== keys.length) {
    throw new SplitError("duplicate_participant", "Somebody is listed twice");
  }
}

/* ── the apportionment ────────────────────────────────────────────────────── */

/**
 * Largest-remainder (Hamilton) apportionment.
 *
 * Integer arithmetic only. Every entry gets its floor share, and the leftover
 * cents go to the largest remainders — so the output sums to exactly `total` by
 * construction rather than by a correction step afterwards.
 *
 * Exported separately because it is the primitive every mode reduces to, and a
 * bug in it is a bug in all six.
 */
export function largestRemainder(
  total_cents: number,
  weights: readonly { key: string; weight: number }[],
  rounding_offset = 0,
): ReadonlyArray<{ key: string; amount_cents: number }> {
  assertTotal(total_cents);
  assertDistinct(weights.map((w) => w.key));

  let sumWeights = 0;
  let maxWeight = 0;
  for (const { weight } of weights) {
    if (!isInt(weight) || weight < 0) {
      throw new SplitError("weights_not_positive", "Every share has to be a whole number, zero or more");
    }
    if (weight > MAX_WEIGHT) {
      throw new SplitError("amount_out_of_range", `A share cannot be larger than ${MAX_WEIGHT}`);
    }
    sumWeights += weight;
    if (weight > maxWeight) maxWeight = weight;
  }
  if (sumWeights <= 0) {
    throw new SplitError("weights_not_positive", "The shares add up to nothing");
  }

  /**
   * Load-bearing. An int4 total times an unbounded weight passes 2^53, and past
   * that the arithmetic below returns wrong cents silently rather than failing.
   */
  if (total_cents * maxWeight > Number.MAX_SAFE_INTEGER) {
    throw new SplitError("amount_out_of_range", "That split is too large to compute exactly");
  }

  const n = weights.length;

  // Lexicographic rank of each key, rotated. Keys are unique, so
  // (remainder, rotatedRank) is a total order: the result is fully
  // deterministic and does not depend on the order the caller passed them in.
  const ranked = [...weights].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const offset = ((Math.trunc(rounding_offset) % n) + n) % n;
  const rotatedRank = new Map<string, number>();
  ranked.forEach((w, i) => rotatedRank.set(w.key, (i + offset) % n));

  const rows = weights.map(({ key, weight }) => {
    const base = Math.floor((total_cents * weight) / sumWeights);
    return { key, base, remainder: total_cents * weight - base * sumWeights };
  });

  let leftover = total_cents;
  for (const r of rows) leftover -= r.base;

  const order = [...rows].sort((a, b) =>
    b.remainder - a.remainder || rotatedRank.get(a.key)! - rotatedRank.get(b.key)!,
  );
  for (let i = 0; i < leftover; i += 1) order[i]!.base += 1;

  // Returned in ascending key order so the output is stable whatever order the
  // caller built the input in.
  return rows
    .map((r) => ({ key: r.key, amount_cents: r.base }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/* ── the modes ────────────────────────────────────────────────────────────── */

function byWeight(
  total: number,
  entries: ReadonlyArray<{ user_id: UserId; weight: number; input_value: number | null }>,
  offset: number,
): Share[] {
  const allocated = largestRemainder(
    total,
    entries.map((e) => ({ key: e.user_id, weight: e.weight })),
    offset,
  );
  const inputs = new Map(entries.map((e) => [e.user_id, e.input_value]));
  return allocated.map((a) => ({
    user_id: a.key,
    amount_cents: a.amount_cents,
    input_value: inputs.get(a.key) ?? null,
  }));
}

function splitEqual(total: number, participants: readonly UserId[], offset: number): Share[] {
  assertDistinct(participants);
  return byWeight(
    total,
    participants.map((user_id) => ({ user_id, weight: 1, input_value: null })),
    offset,
  );
}

function splitExact(
  total: number,
  amounts: ReadonlyArray<{ user_id: UserId; amount_cents: number }>,
): Share[] {
  assertDistinct(amounts.map((a) => a.user_id));

  let sum = 0;
  for (const a of amounts) {
    if (!isInt(a.amount_cents) || a.amount_cents < 0) {
      throw new SplitError("exact_does_not_sum", "Every amount has to be whole cents, zero or more");
    }
    sum += a.amount_cents;
  }
  if (sum !== total) {
    throw new SplitError(
      "exact_does_not_sum",
      `Those amounts come to ${sum} cents but the expense is ${total}`,
    );
  }

  return amounts
    .map((a) => ({ user_id: a.user_id, amount_cents: a.amount_cents, input_value: a.amount_cents }))
    .sort((x, y) => (x.user_id < y.user_id ? -1 : x.user_id > y.user_id ? 1 : 0));
}

function splitPercent(
  total: number,
  parts: ReadonlyArray<{ user_id: UserId; basis_points: number }>,
  offset: number,
): Share[] {
  assertDistinct(parts.map((p) => p.user_id));

  let sum = 0;
  for (const p of parts) {
    if (!isInt(p.basis_points) || p.basis_points < 0) {
      throw new SplitError("percent_not_10000", "Percentages are whole basis points, zero or more");
    }
    sum += p.basis_points;
  }
  if (sum !== BASIS_POINTS_TOTAL) {
    throw new SplitError(
      "percent_not_10000",
      `Those percentages come to ${sum / 100}%, not 100%`,
    );
  }

  return byWeight(
    total,
    parts.map((p) => ({ user_id: p.user_id, weight: p.basis_points, input_value: p.basis_points })),
    offset,
  );
}

function splitShares(
  total: number,
  weights: ReadonlyArray<{ user_id: UserId; weight: number }>,
  offset: number,
): Share[] {
  return byWeight(
    total,
    weights.map((w) => ({ user_id: w.user_id, weight: w.weight, input_value: w.weight })),
    offset,
  );
}

/**
 * Equal, then a per-person adjustment on top — "everyone the same, except Ray
 * had the lobster".
 *
 * A negative resulting share is an error, never a clamp. Clamping would balance
 * the books by quietly moving somebody else's money, and the whole point of
 * this file is that it cannot do that.
 */
function splitAdjustment(
  total: number,
  participants: readonly UserId[],
  adjustments: ReadonlyArray<{ user_id: UserId; delta_cents: number }>,
  offset: number,
): Share[] {
  assertDistinct(participants);
  // No adjustments at all is a legal adjustment split — it is an equal one.
  // Only the duplicate check applies, and only when somebody is listed.
  if (adjustments.length > 0) assertDistinct(adjustments.map((a) => a.user_id));

  const known = new Set(participants);
  let sumDeltas = 0;
  for (const a of adjustments) {
    if (!known.has(a.user_id)) {
      throw new SplitError("unknown_participant", "An adjustment names somebody who is not on this expense");
    }
    if (!isInt(a.delta_cents)) {
      throw new SplitError("adjustments_exceed_total", "An adjustment has to be whole cents");
    }
    sumDeltas += a.delta_cents;
  }

  const residual = total - sumDeltas;
  if (residual < 0) {
    throw new SplitError(
      "adjustments_exceed_total",
      "Those adjustments come to more than the expense itself",
    );
  }

  const deltas = new Map(adjustments.map((a) => [a.user_id, a.delta_cents]));
  const base = residual === 0
    ? participants.map((user_id) => ({ key: user_id, amount_cents: 0 }))
    : largestRemainder(residual, participants.map((user_id) => ({ key: user_id, weight: 1 })), offset);

  return base.map((b) => {
    const delta = deltas.get(b.key) ?? 0;
    const amount = b.amount_cents + delta;
    if (amount < 0) {
      throw new SplitError(
        "adjustments_exceed_total",
        "That adjustment would leave somebody owing less than nothing",
      );
    }
    return { user_id: b.key, amount_cents: amount, input_value: deltas.has(b.key) ? delta : null };
  });
}

/**
 * Line by line, each item split only between the people who had it.
 *
 * Every item is apportioned on its own and each one sums exactly, so the whole
 * expense sums exactly. The offset walks per item so the leftover cent on a
 * six-item receipt does not land on the same person six times.
 */
function splitItemised(total: number, items: readonly SplitItem[], offset: number): Share[] {
  if (items.length === 0) {
    throw new SplitError("empty_participants", "This expense has no items");
  }

  let sum = 0;
  for (const item of items) {
    if (!isInt(item.amount_cents) || item.amount_cents <= 0) {
      throw new SplitError("items_do_not_sum", "Every item has to cost whole cents, more than nothing");
    }
    sum += item.amount_cents;
  }
  if (sum !== total) {
    throw new SplitError(
      "items_do_not_sum",
      `Those items come to ${sum} cents but the expense is ${total}`,
    );
  }

  const everyone = new Set<UserId>();
  for (const item of items) for (const p of item.participants) everyone.add(p);
  if (everyone.size > MAX_PARTICIPANTS) {
    throw new SplitError(
      "too_many_participants",
      `At most ${MAX_PARTICIPANTS} people can be on one expense`,
    );
  }

  const running = new Map<UserId, number>();
  items.forEach((item, index) => {
    assertDistinct(item.participants);
    const allocated = largestRemainder(
      item.amount_cents,
      item.participants.map((key) => ({ key, weight: 1 })),
      offset + index,
    );
    for (const a of allocated) {
      running.set(a.key, (running.get(a.key) ?? 0) + a.amount_cents);
    }
  });

  return [...running.entries()]
    .map(([user_id, amount_cents]) => ({ user_id, amount_cents, input_value: null }))
    .sort((a, b) => (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0));
}

/**
 * Split an expense. Returns a result rather than throwing so a route can map
 * the code straight onto an API error and a client can show it inline.
 */
export function splitExpense(req: SplitRequest): SplitResult {
  const offset = req.rounding_offset ?? 0;
  try {
    assertTotal(req.total_cents);
    const total = req.total_cents;
    const input = req.input;

    const shares =
      input.mode === "equal"      ? splitEqual(total, input.participants, offset)
      : input.mode === "exact"    ? splitExact(total, input.amounts)
      : input.mode === "percent"  ? splitPercent(total, input.parts, offset)
      : input.mode === "shares"   ? splitShares(total, input.weights, offset)
      : input.mode === "adjustment"
        ? splitAdjustment(total, input.participants, input.adjustments, offset)
        : splitItemised(total, input.items, offset);

    return { ok: true, shares };
  } catch (err) {
    if (err instanceof SplitError) return { ok: false, error: err.code, detail: err.message };
    throw err;
  }
}

/* ── the ledger ───────────────────────────────────────────────────────────── */

export type LedgerEntry =
  | { kind: "expense"; expense_id: string; paid_by: UserId; shares: readonly Share[] }
  | {
      kind: "settlement";
      settlement_id: string;
      from_user_id: UserId;
      to_user_id: UserId;
      amount_cents: number;
    };

/** Positive means the group owes them. Sums to zero over any list of entries. */
export type Balance = { user_id: UserId; net_cents: number };

export type Transfer = { from_user_id: UserId; to_user_id: UserId; amount_cents: number };

/**
 * What each person is up or down across the whole group.
 *
 * Zero-sum by construction, not by assertion: an expense credits its payer
 * exactly what it debits the participants, and a settlement is a single row
 * moving one amount between two people. That is why the API never needs a
 * whole-group constraint on every write — the property falls out of the shape
 * of the data.
 *
 * Note what is absent: the group's membership list. Balances are computed from
 * ledger rows alone, so somebody who has left the group still appears, still
 * owes, and the column still sums to zero.
 */
export function netBalances(entries: readonly LedgerEntry[]): readonly Balance[] {
  const net = new Map<UserId, number>();
  const bump = (user: UserId, cents: number) => net.set(user, (net.get(user) ?? 0) + cents);

  for (const entry of entries) {
    if (entry.kind === "expense") {
      for (const share of entry.shares) {
        bump(entry.paid_by, share.amount_cents);
        bump(share.user_id, -share.amount_cents);
      }
    } else {
      // Paying someone reduces what you owe them, by exactly what it reduces
      // what they are owed.
      bump(entry.from_user_id, entry.amount_cents);
      bump(entry.to_user_id, -entry.amount_cents);
    }
  }

  return [...net.entries()]
    .map(([user_id, net_cents]) => ({ user_id, net_cents }))
    .sort((a, b) => (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0));
}

const pairKey = (a: UserId, b: UserId) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/**
 * Who owes whom, without simplification: the raw net between each pair of
 * people who actually transacted.
 *
 * This is the honest default. It can ask for more transfers than
 * `simplifyDebts`, but every debt in it is one the two people can recognise —
 * it came from a specific expense they were both on.
 */
export function pairwiseDebts(entries: readonly LedgerEntry[]): readonly Transfer[] {
  const pairs = new Map<string, { a: UserId; b: UserId; net: number }>();

  /** `net` is always measured from `a` to `b`, where `a < b`. */
  const bump = (from: UserId, to: UserId, cents: number) => {
    if (from === to || cents === 0) return;
    const key = pairKey(from, to);
    const [a, b] = from < to ? [from, to] : [to, from];
    const row = pairs.get(key) ?? { a, b, net: 0 };
    row.net += from === a ? cents : -cents;
    pairs.set(key, row);
  };

  for (const entry of entries) {
    if (entry.kind === "expense") {
      for (const share of entry.shares) bump(share.user_id, entry.paid_by, share.amount_cents);
    } else {
      bump(entry.to_user_id, entry.from_user_id, entry.amount_cents);
    }
  }

  return [...pairs.values()]
    .filter((p) => p.net !== 0)
    .map((p) =>
      p.net > 0
        ? { from_user_id: p.a, to_user_id: p.b, amount_cents: p.net }
        : { from_user_id: p.b, to_user_id: p.a, amount_cents: -p.net },
    )
    .sort((x, y) =>
      x.from_user_id < y.from_user_id ? -1 :
      x.from_user_id > y.from_user_id ? 1 :
      x.to_user_id < y.to_user_id ? -1 : x.to_user_id > y.to_user_id ? 1 : 0,
    );
}

/**
 * Fewer transfers for the same balances.
 *
 * Greedy creditor/debtor matching: at most `n − 1` transfers, which is what
 * Splitwise ships. It is **not** the minimum — minimising the number of
 * transfers is NP-hard (set partitioning) — so do not claim minimality in the
 * UI, claim "fewer".
 *
 * Display-only. These transfers are never stored: the next expense invalidates
 * them, and a materialised one becomes a ghost debt nobody can trace back to
 * anything that happened.
 *
 * `forbidden_pairs` matters more than it looks. Simplification invents debts
 * between people who never transacted, so without it the algorithm will happily
 * route your debt through somebody you blocked — and, once peer PayNow QRs
 * exist, show you their phone number. A debtor with no permitted creditor is
 * left unsettled rather than forced.
 */
export function simplifyDebts(
  balances: readonly Balance[],
  opts: { forbidden_pairs?: readonly (readonly [UserId, UserId])[] } = {},
): readonly Transfer[] {
  const forbidden = new Set((opts.forbidden_pairs ?? []).map(([a, b]) => pairKey(a, b)));

  // Ties broken by user id so the output is deterministic rather than dependent
  // on the order the balances arrived in.
  const byMagnitude = (a: Balance, b: Balance) =>
    Math.abs(b.net_cents) - Math.abs(a.net_cents) ||
    (a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0);

  const debtors = balances.filter((b) => b.net_cents < 0)
    .map((b) => ({ ...b })).sort(byMagnitude);
  const creditors = balances.filter((b) => b.net_cents > 0)
    .map((b) => ({ ...b })).sort(byMagnitude);

  const transfers: Transfer[] = [];

  for (const debtor of debtors) {
    while (debtor.net_cents < 0) {
      const creditor = creditors.find(
        (c) => c.net_cents > 0 && !forbidden.has(pairKey(debtor.user_id, c.user_id)),
      );
      // Everyone they are allowed to pay is already square. Their debt stays on
      // the sheet rather than being routed through somebody they blocked.
      if (!creditor) break;

      const amount = Math.min(-debtor.net_cents, creditor.net_cents);
      transfers.push({
        from_user_id: debtor.user_id,
        to_user_id: creditor.user_id,
        amount_cents: amount,
      });
      debtor.net_cents += amount;
      creditor.net_cents -= amount;
    }
  }

  return transfers;
}
