import { SUGGESTION_TEXT_MAX } from "@wibez/core";

/**
 * The local option pool. A run over-fetches once (up to SUGGESTION_MAX_OPTIONS
 * checked options); the card shows three in the server's ranked order and
 * holds the rest on the device. "Show more" reveals the next three from that
 * pool with no new search and no model call.
 */
export const POOL_PAGE = 3;

export type PoolView<T> = {
  /** The options on screen, in ranked order. */
  shown: T[];
  /** How many ranked options are still held back. */
  held: number;
  /** How many the next Show more would add (0 when the pool is used up). */
  nextPage: number;
};

/** `pages` is how many times Show more has been pressed. */
export function poolView<T>(ranked: readonly T[], pages: number): PoolView<T> {
  const count = Math.min(ranked.length, POOL_PAGE * (1 + Math.max(0, pages)));
  const held = ranked.length - count;
  return { shown: ranked.slice(0, count), held, nextPage: Math.min(POOL_PAGE, held) };
}

type Votes = { up: number; down: number; mine?: unknown };

/**
 * The pool is used up when every option is on screen and the group turned
 * each one down (more "Not for me" than "Good idea"). Only then is a second,
 * sharper search worth its cost; before that, Show more comes first.
 */
export function poolExhausted(ranked: readonly { id: string }[], votes: Record<string, Votes | undefined>, pages: number): boolean {
  if (ranked.length === 0 || poolView(ranked, pages).held > 0) return false;
  return ranked.every((o) => { const v = votes[o.id]; return !!v && v.down > v.up; });
}

const DRAFT_END = " Try something different.";

/**
 * The sharper search, drafted by code (no model) from the public fields of the
 * options the group passed on: activity and area, never names, votes or
 * prices. The organiser can edit it before refining. Fits SUGGESTION_TEXT_MAX.
 */
export function refineDraft(passed: readonly { activity_type: string; area: string | null }[], max = SUGGESTION_TEXT_MAX): string {
  const phrases = [...new Set(passed.map((o) => (o.area ? `${o.activity_type} in ${o.area}` : o.activity_type).trim()).filter(Boolean))];
  const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  for (let n = phrases.length; n > 0; n--) {
    const text = `The group passed on ${list(phrases.slice(0, n))}.${DRAFT_END}`;
    if (text.length <= max) return text;
  }
  return `The group passed on every option.${DRAFT_END}`;
}
