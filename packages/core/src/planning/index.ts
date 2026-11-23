/**
 * WIBEZ planning engine, phase 1 — docs/PLANNING-ENGINE.md.
 *
 * A pure solver: hard gates and floored soft factors per (member, option),
 * explicit-vote Fun, debt-weighted Fit over every member, and a size-scaled
 * compromise cost that picks include or majority. Not wired to any route yet.
 */

export * from "./types";
export * from "./params";
export * from "./errors";
export * from "./cells";
export * from "./aggregate";
export { validatePlanRound } from "./validate";
export {
  decidePlan,
  decideFromCells,
  decideFromOptionTraces,
  scoreOption,
  cellInputFor,
  type CellLookup,
} from "./decide";
export * from "./attribution";
export { anchorOptions, hasAnchorOption } from "./anchor";

export * from "./from-suggestions";
