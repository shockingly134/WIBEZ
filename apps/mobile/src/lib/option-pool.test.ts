import { describe, expect, it } from "vitest";
import { SUGGESTION_TEXT_MAX } from "@wibez/core";
import { POOL_PAGE, poolExhausted, poolView, refineDraft } from "./option-pool";
import { checkRefine } from "./plan-suggestions";

const opts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}` }));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("option pool", () => {
  it("shows the top three of an over-fetched run and holds the rest on the device", () => {
    const v = poolView(opts(8), 0);
    expect(ids(v.shown)).toEqual(["o1", "o2", "o3"]);
    expect(v.held).toBe(5);
    expect(v.nextPage).toBe(3);
  });

  it("reveals the next three per Show more, in ranked order, without asking the server", () => {
    expect(ids(poolView(opts(8), 1).shown)).toEqual(["o1", "o2", "o3", "o4", "o5", "o6"]);
    const last = poolView(opts(8), 2);
    expect(ids(last.shown)).toHaveLength(8);
    expect(last.held).toBe(0);
    expect(last.nextPage).toBe(0);
  });

  it("says how many the next page will add when fewer than three are left", () => {
    expect(poolView(opts(5), 0).nextPage).toBe(2);
    expect(poolView(opts(3), 0)).toMatchObject({ held: 0, nextPage: 0 });
  });

  it("never reveals past the pool, however often Show more is pressed", () => {
    expect(ids(poolView(opts(4), 9).shown)).toEqual(["o1", "o2", "o3", "o4"]);
    expect(POOL_PAGE).toBe(3);
  });
});

describe("pool exhaustion and the sharper search", () => {
  const o = (id: string, activity_type: string, area: string | null) => ({ id, activity_type, area, title: `${activity_type} somewhere` });
  const pool = [o("a", "karaoke", "Bugis"), o("b", "board games", "Tampines"), o("c", "karaoke", "Bugis"), o("d", "omakase", null)];
  const down = { up: 0, down: 2, mine: null };
  const all = (e: { up: number; down: number; mine: null }) => Object.fromEntries(pool.map((x) => [x.id, e]));

  it("is used up only when every option is on screen and the group turned each one down", () => {
    expect(poolExhausted(pool, all(down), 1)).toBe(true);
    // One still held back: Show more comes first, not a new search.
    expect(poolExhausted(pool, all(down), 0)).toBe(false);
    // Liked, tied or not voted on: not used up.
    expect(poolExhausted(pool, { ...all(down), b: { up: 2, down: 1, mine: null } }, 1)).toBe(false);
    expect(poolExhausted(pool, { ...all(down), b: { up: 1, down: 1, mine: null } }, 1)).toBe(false);
    expect(poolExhausted(pool, { a: down, b: down, c: down }, 1)).toBe(false);
    expect(poolExhausted([], {}, 0)).toBe(false);
  });

  it("drafts one sharper search from what the group passed on, in code, from public option fields only", () => {
    expect(refineDraft(pool)).toBe("The group passed on karaoke in Bugis, board games in Tampines and omakase. Try something different.");
  });

  it("keeps the draft within the refine limit, so it always passes checkRefine", () => {
    const many = Array.from({ length: 8 }, (_, i) => o(`x${i}`, `a very long activity name number ${i}`, `Somewhere far away ${i}`));
    const draft = refineDraft(many);
    expect(draft.length).toBeLessThanOrEqual(SUGGESTION_TEXT_MAX);
    expect(checkRefine(draft)).toMatchObject({ ok: true });
    expect(draft.endsWith("Try something different.")).toBe(true);
  });
});
