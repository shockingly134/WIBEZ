/**
 * Stored planning limits -> the solver's input. Pure: no clock, no I/O.
 *
 * `has_car` and `home_station` are not solver inputs. They are for whoever
 * computes the door-to-door `travelMin` the solver takes per (option, member),
 * so they are deliberately absent from `PlanningConstraints`.
 */
import { PlanningInputError } from "./planning/errors";
import { SOFT_FACTORS, type PlanningConstraints, type SoftFactor } from "./planning/types";
import { DEFAULT_PLANNING_CONSTRAINT_VALUES, type PlanningConstraintsValues } from "./schemas/planning-constraints";

export * from "./schemas/planning-constraints";
export * from "./schemas/waitlist";

/** The columns the solver reads, as a row from member_planning_constraints has them. */
export type StoredPlanningConstraints = Pick<PlanningConstraintsValues,
  "halal_required" | "budget_limit_cents" | "budget_comfort_cents"
  | "travel_comfort_min" | "weekday_late_ok"> & { priority_factor: string | null };

/**
 * A member with no row is planned with the defaults, the same values a new row
 * gets: no halal gate, no budget gate, 30 comfortable minutes, weekday late ok.
 *
 * A row the table's CHECKs would have refused throws a PlanningInputError
 * rather than being guessed at, like the solver's own validation.
 */
export function planningConstraintsFromRow(row: StoredPlanningConstraints | null | undefined): PlanningConstraints {
  const r = row ?? DEFAULT_PLANNING_CONSTRAINT_VALUES;
  const factor = r.priority_factor;
  if (factor !== null && !(SOFT_FACTORS as readonly string[]).includes(factor)) {
    throw new PlanningInputError("out_of_range", `priority_factor "${factor}" is not a soft factor`);
  }
  return {
    halalRequired: r.halal_required,
    budgetLimitCents: r.budget_limit_cents,
    budgetComfortCents: r.budget_comfort_cents,
    travelComfortMin: r.travel_comfort_min,
    weekdayLateOk: r.weekday_late_ok,
    priorityFactor: factor as SoftFactor | null,
  };
}
