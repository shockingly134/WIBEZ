/**
 * Cumulative leakage ledger for one group — pure.
 *
 * Keyed by (member, "halal") and (member, "budget"). Budget predicates are
 * defined relative to each round's option prices, which change from round to
 * round, so a per-price key would never accumulate. One budget entry per
 * member is charged, per release, the largest lift over every price
 * predicate of that round. See docs/PLANNING-ENGINE.md for exactly what the
 * sum does and does not guarantee.
 *
 * PRIVATE: the ledger names members and how close each came to being
 * identified. Store it server-side only.
 */

import type { MemberId } from "../types";
import { AttributionInputError } from "./errors";
import type { LeakLedger, LeakLedgerEntry, LedgerPredicate } from "./types";

export const EMPTY_LEDGER: LeakLedger = Object.freeze({});

export const LEDGER_PREDICATES: readonly LedgerPredicate[] = Object.freeze(["halal", "budget"]);

const ZERO: LeakLedgerEntry = Object.freeze({ halal: 0, budget: 0 });

export function ledgerEntry(ledger: LeakLedger, member: MemberId): LeakLedgerEntry {
  return Object.hasOwn(ledger, member) ? ledger[member]! : ZERO;
}

export function validateLedger(ledger: LeakLedger): void {
  for (const id of Object.keys(ledger)) {
    for (const p of LEDGER_PREDICATES) {
      const v = ledger[id]![p];
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) {
        throw new AttributionInputError("invalid_params", `ledger entry ${id}/${p} must be a finite non-negative number`);
      }
    }
  }
}

/** The ledger after a release whose per-member lifts are `delta`. Returns a new, frozen object. */
export function applyLedgerDelta(ledger: LeakLedger, delta: LeakLedger): LeakLedger {
  const out: Record<MemberId, LeakLedgerEntry> = {};
  const ids = [...new Set([...Object.keys(ledger), ...Object.keys(delta)])].sort();
  for (const id of ids) {
    const a = ledgerEntry(ledger, id);
    const b = ledgerEntry(delta, id);
    out[id] = Object.freeze({ halal: a.halal + b.halal, budget: a.budget + b.budget });
  }
  return Object.freeze(out);
}

/** True when adding `delta` keeps every (member, predicate) entry at or below `leakBudget`. */
export function ledgerAllows(ledger: LeakLedger, delta: LeakLedger, leakBudget: number): boolean {
  for (const id of Object.keys(delta)) {
    const a = ledgerEntry(ledger, id);
    const b = delta[id]!;
    if (b.halal > 0 && !(a.halal + b.halal <= leakBudget)) return false;
    if (b.budget > 0 && !(a.budget + b.budget <= leakBudget)) return false;
  }
  return true;
}
