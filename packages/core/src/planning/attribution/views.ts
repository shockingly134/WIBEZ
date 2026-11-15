/**
 * Release views: deterministic functions of the solver's decision.
 *
 * Each view has a canonical string key (used to compare what two worlds would
 * show) and a group-safe payload. Payloads hold option ids and the mode word
 * only.
 */

import type { OptionId, PlanMode } from "../types";
import type { ReleasedPayload, ReleaseViewName } from "./types";

/** The part of a decision a view can depend on. */
export interface DecisionHeadline {
  mode: PlanMode;
  chosen: OptionId | null;
  shortlist: readonly OptionId[];
}

const sortedIds = (ids: readonly OptionId[]): OptionId[] =>
  [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** JSON keys: unambiguous for any option id, including ids containing separators. */
export function viewKey(view: ReleaseViewName, d: DecisionHeadline): string {
  switch (view) {
    case "full":
      return JSON.stringify([d.mode, d.chosen, d.shortlist]);
    case "chosen_and_shortlist":
      return JSON.stringify([d.chosen, d.shortlist]);
    case "chosen_only":
      return JSON.stringify([d.chosen]);
    case "shortlist_set":
      return JSON.stringify(sortedIds(d.shortlist));
    case "none":
      return "";
  }
}

export function viewPayload(view: ReleaseViewName, d: DecisionHeadline): ReleasedPayload {
  switch (view) {
    case "full":
      return { view, mode: d.mode, chosen: d.chosen, shortlist: [...d.shortlist] };
    case "chosen_and_shortlist":
      return { view, chosen: d.chosen, shortlist: [...d.shortlist] };
    case "chosen_only":
      return { view, chosen: d.chosen };
    case "shortlist_set":
      return { view, options: sortedIds(d.shortlist) };
    case "none":
      return { view };
  }
}
