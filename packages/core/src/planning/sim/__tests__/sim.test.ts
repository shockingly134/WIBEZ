import { describe, expect, it } from "vitest";
import { anchorOptions, hasAnchorOption } from "../../anchor";
import { ATTRIBUTION_PARAMS } from "../../params";
import { generateRound, HARSH, MILD, seededRng } from "../generators";
import { gridConfigs, isBinding, measureCell, withAnchor } from "../harness";

describe("anchor options", () => {
  const options = [
    { id: "b", halalOk: true, pricePerHeadCents: 1500 },
    { id: "a", halalOk: true, pricePerHeadCents: 1000 },
    { id: "c", halalOk: false, pricePerHeadCents: 500 },
    { id: "d", halalOk: true, pricePerHeadCents: 3000 },
  ];

  it("is the halal-ok options at or below the public floor, sorted by id", () => {
    expect(anchorOptions(options, 1500)).toEqual(["a", "b"]);
    expect(anchorOptions(options, 999)).toEqual([]);
    expect(hasAnchorOption(options, 1000)).toBe(true);
    expect(hasAnchorOption(options, 900)).toBe(false);
  });

  it("reads only option attributes: its signature takes no member, and a bad floor is refused", () => {
    expect(anchorOptions.length).toBe(2);
    expect(() => anchorOptions(options, -1)).toThrow(RangeError);
    expect(() => anchorOptions(options, 10.5)).toThrow(RangeError);
  });
});

describe("generators", () => {
  it("are deterministic in the seed and produce exactly n members and m options", () => {
    for (const spec of [HARSH, MILD]) {
      const a = generateRound(spec, seededRng(7), 5, 4);
      const b = generateRound(spec, seededRng(7), 5, 4);
      expect(a).toEqual(b);
      expect(a.members).toHaveLength(5);
      expect(a.options).toHaveLength(4);
      for (const m of a.members) {
        const { budgetLimitCents: l, budgetComfortCents: c } = m.constraints;
        if (l !== null && c !== null) expect(c).toBeLessThanOrEqual(l);
      }
    }
  });

  it("the mild generator binds less often than the harsh one", () => {
    let harsh = 0;
    let mild = 0;
    for (let i = 0; i < 300; i += 1) {
      if (isBinding(generateRound(HARSH, seededRng(i), 4, 3))) harsh += 1;
      if (isBinding(generateRound(MILD, seededRng(i), 4, 3))) mild += 1;
    }
    expect(mild).toBeLessThan(harsh);
  });

  it("withAnchor replaces the last option by a halal-ok option at the given price", () => {
    const input = withAnchor(generateRound(HARSH, seededRng(3), 3, 3), 800);
    expect(input.options.at(-1)).toMatchObject({ id: "o2", halalOk: true, pricePerHeadCents: 800 });
    expect(hasAnchorOption(input.options, 1000)).toBe(true);
  });
});

describe("measureCell", () => {
  it("counts every round once per split, and is deterministic", () => {
    const configs = gridConfigs([Math.LN2]);
    expect(configs.map((c) => c.name)).toEqual(["actual/both/ln2", "actual/increase/ln2", "public/both/ln2", "public/increase/ln2"]);
    const cell = { spec: HARSH, n: 3, m: 2, rounds: 20, seed: 1, configs, anchorFloorCents: 1000 };
    const a = measureCell(cell);
    expect(measureCell(cell)).toEqual(a);
    expect(a.stats.rounds).toBe(20);
    for (const r of a.results) {
      const total = (s: { views: Record<string, number> }) => Object.values(s.views).reduce((x, y) => x + y, 0);
      expect(r.binding.rounds + r.nonBinding.rounds + r.overLimit).toBe(20);
      expect(r.anchor.rounds + r.noAnchor.rounds + r.overLimit).toBe(20);
      expect(total(r.binding)).toBe(r.binding.rounds);
      expect(total(r.anchor)).toBe(r.anchor.rounds);
    }
    for (const r of a.results) expect(r.binding.rounds).toBeLessThanOrEqual(a.stats.binding);
  });

  it("uses the parameters it is given", () => {
    const configs = [{ name: "tiny", params: { ...ATTRIBUTION_PARAMS, maxExactWorlds: 0 } }];
    const res = measureCell({ spec: HARSH, n: 3, m: 3, rounds: 10, seed: 2, configs, anchorFloorCents: 1000 });
    // Every non-trivial round is over the limit of 0 worlds.
    expect(res.results[0]!.overLimit).toBeGreaterThan(0);
  });
});
