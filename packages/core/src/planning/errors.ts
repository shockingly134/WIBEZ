/**
 * Typed input errors. The solver refuses bad input instead of guessing, so a
 * caller bug surfaces as a named code rather than a quietly wrong plan.
 */

export type PlanningInputErrorCode =
  | "too_few_members"
  | "no_options"
  | "duplicate_member_id"
  | "duplicate_option_id"
  | "negative_cents"
  | "non_integer"
  | "non_finite_number"
  | "out_of_range"
  | "comfort_above_limit"
  | "unknown_member_id"
  | "unknown_option_id"
  | "missing_travel";

export class PlanningInputError extends Error {
  readonly code: PlanningInputErrorCode;

  constructor(code: PlanningInputErrorCode, message: string) {
    super(message);
    this.name = "PlanningInputError";
    this.code = code;
  }
}
