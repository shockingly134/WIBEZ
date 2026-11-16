/**
 * Anchor options — docs/PLANNING-ENGINE.md, "Anchor option".
 *
 * An anchor is an option that, judged on PUBLIC option attributes alone,
 * nobody should be gated out of: it is halal-ok and its price is at or
 * below a public price floor. When the option set contains one, an inclusive
 * plan exists unless some member's private ceiling is below the floor (or a
 * caller-supplied availability or soft factor rules them out).
 *
 * This reads only the options and the floor, never a member record, so
 * whether a round has an anchor is public and can be shown or acted on (for
 * example by suggesting a cheap halal-ok option) without leaking anything.
 */

import type { CandidateOption, OptionId } from "./types";

/** Ids, sorted, of the options that are halal-ok and priced at or below `priceFloorCents`. */
export function anchorOptions(
  options: readonly Pick<CandidateOption, "id" | "halalOk" | "pricePerHeadCents">[],
  priceFloorCents: number,
): OptionId[] {
  if (!Number.isInteger(priceFloorCents) || priceFloorCents < 0) {
    throw new RangeError("priceFloorCents must be a non-negative integer number of cents");
  }
  return options
    .filter((o) => o.halalOk && o.pricePerHeadCents <= priceFloorCents)
    .map((o) => o.id)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function hasAnchorOption(
  options: readonly Pick<CandidateOption, "id" | "halalOk" | "pricePerHeadCents">[],
  priceFloorCents: number,
): boolean {
  return anchorOptions(options, priceFloorCents).length > 0;
}
