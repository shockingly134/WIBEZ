/** Typed errors for the attribution gate, in the same style as PlanningInputError. */

export type AttributionInputErrorCode =
  | "missing_prior"
  | "invalid_prior"
  /** The member's real type has prior probability 0, so the prior cannot describe this round. */
  | "prior_excludes_actual"
  /** The decision passed in is not what the solver produces for this input. */
  | "decision_mismatch"
  | "invalid_params";

export class AttributionInputError extends Error {
  readonly code: AttributionInputErrorCode;

  constructor(code: AttributionInputErrorCode, message: string) {
    super(message);
    this.name = "AttributionInputError";
    this.code = code;
  }
}
