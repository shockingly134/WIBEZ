/**
 * Input validation for a planning round. Throws PlanningInputError on the
 * first problem found; returns nothing on success.
 */

import { PlanningInputError } from "./errors";
import { SOFT_FACTORS, type PlanRoundInput } from "./types";

const VOTES = new Set(["in", "maybe", "out"]);

/** Own-property lookup, so ids like "constructor" never resolve to Object.prototype. */
export function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;
}

function finite(value: number, what: string): void {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new PlanningInputError("non_finite_number", `${what} must be a finite number`);
  }
}

function cents(value: number, what: string): void {
  finite(value, what);
  if (value < 0) throw new PlanningInputError("negative_cents", `${what} must not be negative`);
  if (!Number.isInteger(value)) throw new PlanningInputError("non_integer", `${what} must be integer cents`);
}

function minutes(value: number, what: string): void {
  finite(value, what);
  if (value < 0) throw new PlanningInputError("out_of_range", `${what} must not be negative`);
  if (!Number.isInteger(value)) throw new PlanningInputError("non_integer", `${what} must be integer minutes`);
}

/** Every key of a per-option table must be a known option, and every inner key a known member. */
function knownIds(
  table: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined,
  name: string,
  optionIds: ReadonlySet<string>,
  memberIds: ReadonlySet<string>,
  check: (value: unknown, what: string) => void,
): void {
  if (table === undefined) return;
  for (const optionId of Object.keys(table)) {
    if (!optionIds.has(optionId)) {
      throw new PlanningInputError("unknown_option_id", `${name} names unknown option "${optionId}"`);
    }
    const row = table[optionId]!;
    for (const memberId of Object.keys(row)) {
      if (!memberIds.has(memberId)) {
        throw new PlanningInputError("unknown_member_id", `${name}["${optionId}"] names unknown member "${memberId}"`);
      }
      check(row[memberId], `${name}["${optionId}"]["${memberId}"]`);
    }
  }
}

export function validatePlanRound(input: PlanRoundInput): void {
  if (input.members.length < 2) {
    throw new PlanningInputError("too_few_members", "a planning round needs at least 2 members");
  }
  if (input.options.length === 0) {
    throw new PlanningInputError("no_options", "a planning round needs at least 1 option");
  }

  const memberIds = new Set<string>();
  for (const m of input.members) {
    if (memberIds.has(m.id)) throw new PlanningInputError("duplicate_member_id", `duplicate member id "${m.id}"`);
    memberIds.add(m.id);

    const c = m.constraints;
    finite(m.debt, `debt of ${m.id}`);
    if (m.debt < 0) throw new PlanningInputError("out_of_range", `debt of ${m.id} must not be negative`);
    finite(m.consecutiveExclusions, `consecutiveExclusions of ${m.id}`);
    if (m.consecutiveExclusions < 0 || !Number.isInteger(m.consecutiveExclusions)) {
      throw new PlanningInputError("out_of_range", `consecutiveExclusions of ${m.id} must be a non-negative integer`);
    }
    minutes(c.travelComfortMin, `travelComfortMin of ${m.id}`);
    if (c.budgetLimitCents !== null) cents(c.budgetLimitCents, `budgetLimitCents of ${m.id}`);
    if (c.budgetComfortCents !== null) cents(c.budgetComfortCents, `budgetComfortCents of ${m.id}`);
    if (
      c.budgetLimitCents !== null &&
      c.budgetComfortCents !== null &&
      c.budgetComfortCents > c.budgetLimitCents
    ) {
      throw new PlanningInputError("comfort_above_limit", `budget comfort of ${m.id} is above their limit`);
    }
    if (c.priorityFactor !== null && !SOFT_FACTORS.includes(c.priorityFactor)) {
      throw new PlanningInputError("out_of_range", `priorityFactor of ${m.id} is not a soft factor`);
    }
  }

  const optionIds = new Set<string>();
  for (const o of input.options) {
    if (optionIds.has(o.id)) throw new PlanningInputError("duplicate_option_id", `duplicate option id "${o.id}"`);
    optionIds.add(o.id);
    cents(o.pricePerHeadCents, `pricePerHeadCents of ${o.id}`);
  }

  knownIds(input.votes, "votes", optionIds, memberIds, (v, what) => {
    if (typeof v !== "string" || !VOTES.has(v)) {
      throw new PlanningInputError("out_of_range", `${what} must be "in", "maybe" or "out"`);
    }
  });
  knownIds(input.travelMin, "travelMin", optionIds, memberIds, (v, what) => minutes(v as number, what));
  knownIds(input.available, "available", optionIds, memberIds, (v, what) => {
    if (typeof v !== "boolean") throw new PlanningInputError("out_of_range", `${what} must be a boolean`);
  });
  knownIds(input.workload, "workload", optionIds, memberIds, (v, what) => {
    finite(v as number, what);
    if ((v as number) < 0 || (v as number) > 1) {
      throw new PlanningInputError("out_of_range", `${what} must be in [0, 1]`);
    }
  });

  for (const optionId of optionIds) {
    for (const memberId of memberIds) {
      if (own(own(input.travelMin, optionId), memberId) === undefined) {
        throw new PlanningInputError("missing_travel", `travelMin["${optionId}"]["${memberId}"] is missing`);
      }
    }
  }
}
