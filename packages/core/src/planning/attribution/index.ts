/**
 * Attribution gate — docs/PLANNING-ENGINE.md, "Attribution gate".
 *
 * Decides how much of a solver decision may be shown to the group without
 * letting any one member move their odds on another member's halal
 * requirement or budget ceiling by more than liftMax. Not wired to any route.
 */

export * from "./types";
export { AttributionInputError, type AttributionInputErrorCode } from "./errors";
export { budgetTierPrior, defaultRoundPriors, noConstraintPriors } from "./priors";
export {
  actualType,
  constraintsForType,
  distinctPricesDesc,
  representativeLimit,
  tierOfLimit,
  worldInput,
} from "./tiers";
export { viewKey, viewPayload, type DecisionHeadline } from "./views";
export { applyLedgerDelta, EMPTY_LEDGER, ledgerAllows, ledgerEntry, LEDGER_PREDICATES } from "./ledger";
export {
  chooseRelease,
  claimedPosteriors,
  directedLift,
  observerPosteriors,
  pivotalMembers,
  type ClaimedPosterior,
  type GateOptions,
} from "./gate";
