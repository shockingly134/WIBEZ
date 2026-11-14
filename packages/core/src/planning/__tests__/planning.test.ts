import { describe, it, expect } from "vitest";
import {
  PLANNING_PARAMS,
  PlanningInputError,
  budgetFit,
  compromiseThresholds,
  decidePlan,
  factorWeights,
  fitScore,
  funScore,
  memberCell,
  timeFit,
  travelFit,
  type CandidateOption,
  type MemberInput,
  type PlanRoundInput,
  type PlanningInputErrorCode,
  type Vote,
} from "..";
import { constraints, fiveFriends, flatTravel, member, option } from "./fixtures";

describe("PLANNING_PARAMS", () => {
  it("is version 1 and frozen", () => {
    expect(PLANNING_PARAMS.version).toBe(1);
    expect(Object.isFrozen(PLANNING_PARAMS)).toBe(true);
    expect(Object.isFrozen(PLANNING_PARAMS.voteScore)).toBe(true);
    expect(Object.isFrozen(PLANNING_PARAMS.compromiseThresholds)).toBe(true);
  });

  it("scales compromise thresholds with group size; n = 2 reuses n = 3", () => {
    expect(compromiseThresholds(2)).toEqual({ lower: 0.2, upper: 0.3 });
    expect(compromiseThresholds(3)).toEqual({ lower: 0.2, upper: 0.3 });
    expect(compromiseThresholds(4)).toEqual({ lower: 0.25, upper: 0.4 });
    expect(compromiseThresholds(5)).toEqual({ lower: 0.3, upper: 0.5 });
    expect(compromiseThresholds(6)).toEqual({ lower: 0.35, upper: 0.55 });
    expect(compromiseThresholds(7)).toEqual({ lower: 0.35, upper: 0.55 });
    expect(compromiseThresholds(8)).toEqual({ lower: 0.4, upper: 0.6 });
    expect(compromiseThresholds(30)).toEqual({ lower: 0.4, upper: 0.6 });
  });
});

describe("travel curve (T = 30, k = 7)", () => {
  it.each([
    [20, 0.8178],
    [30, 0.5069],
    [40, 0.196],
    [50, 0.0551],
  ])("%i min → %f", (t, expected) => {
    expect(travelFit(t, 30)).toBeCloseTo(expected, 4);
  });

  it("is exactly 1 at zero minutes and never above 1", () => {
    expect(travelFit(0, 30)).toBe(1);
    expect(travelFit(0, 0)).toBe(1);
  });
});

describe("budget curve (comfort 3000, limit 5000)", () => {
  it("is 1 at or below comfort", () => {
    expect(budgetFit(0, 3000, 5000)).toBe(1);
    expect(budgetFit(3000, 3000, 5000)).toBe(1);
  });

  it.each([
    [3500, 0.95625],
    // 1 − 0.7 · 0.75² = 0.60625 exactly; the brief's 0.6062 is this truncated.
    [4500, 0.60625],
    [5000, 0.3],
  ])("%i cents → %f", (p, expected) => {
    expect(budgetFit(p, 3000, 5000)).toBeCloseTo(expected, 10);
  });

  it("is 1 when the member stated nothing about price", () => {
    expect(budgetFit(99_999, null, null)).toBe(1);
  });

  it("with a limit only, treats comfort as the limit", () => {
    expect(budgetFit(5000, null, 5000)).toBe(1);
    expect(budgetFit(5001, null, 5000)).toBe(0.3);
  });

  it("with comfort only, falls to the floor at an implied limit of 2·comfort", () => {
    expect(budgetFit(4000, 2000, null)).toBeCloseTo(0.3, 10);
    expect(budgetFit(3000, 2000, null)).toBeCloseTo(1 - 0.7 * 0.25, 10);
    expect(budgetFit(50_000, 2000, null)).toBe(0.3);
  });

  it("steps from 1 to the floor when comfort equals limit", () => {
    expect(budgetFit(3000, 3000, 3000)).toBe(1);
    expect(budgetFit(3001, 3000, 3000)).toBe(0.3);
    expect(budgetFit(1, 0, null)).toBe(0.3);
  });
});

describe("time-of-week factor", () => {
  it("penalises a late weekday finish only for members not ok with it", () => {
    expect(timeFit(true, false)).toBe(0.6);
    expect(timeFit(true, true)).toBe(1);
    expect(timeFit(false, false)).toBe(1);
  });
});

describe("factor weights", () => {
  it("are equal by default and double the priority factor before renormalising", () => {
    expect(factorWeights(null)).toEqual({ budget: 0.25, travel: 0.25, time: 0.25, workload: 0.25 });
    const w = factorWeights("travel");
    expect(w.travel).toBeCloseTo(0.4, 12);
    expect(w.budget).toBeCloseTo(0.2, 12);
    expect(w.budget + w.travel + w.time + w.workload).toBeCloseTo(1, 12);
  });
});

describe("memberCell", () => {
  const base = { pricePerHeadCents: 1000, halalOk: true, endsLateOnWeekday: false, travelMin: 0, available: true, workload: 1 };

  it("a floored factor at weight 0.25 contributes 0.05^0.25 ≈ 0.4729", () => {
    const r = memberCell(constraints(), { ...base, workload: 0 });
    expect(r.factors.workload.contribution).toBeCloseTo(0.4729, 4);
    expect(r.cell).toBeCloseTo(0.4729, 4);
  });

  it("is 1 when every factor is perfect", () => {
    expect(memberCell(constraints(), base).cell).toBe(1);
  });

  it.each([
    ["halal", constraints({ halalRequired: true }), { ...base, halalOk: false }],
    ["availability", constraints(), { ...base, available: false }],
    ["budgetLimit", constraints({ budgetLimitCents: 999 }), base],
  ] as const)("the %s gate zeroes the cell", (gate, c, input) => {
    const r = memberCell(c, input);
    expect(r.gates[gate]).toBe(false);
    expect(r.gate).toBe(0);
    expect(r.cell).toBe(0);
  });

  it("a price exactly at the limit passes the gate", () => {
    expect(memberCell(constraints({ budgetLimitCents: 1000 }), base).gate).toBe(1);
  });
});

describe("funScore", () => {
  it("is the prior with no votes and counts one person once", () => {
    expect(funScore([])).toBe(0.5);
    expect(funScore(["in"])).toBe(0.75);
    expect(funScore(["in", "maybe", "out"])).toBe((1 + 0.5 + 0 + 0.5) / 4);
  });
});

describe("fitScore", () => {
  it("counts excluded members as 0 in proportion to their debt weight", () => {
    const fit = fitScore([
      { debt: 0, cell: 1, attendable: true },
      { debt: 1, cell: 0.2, attendable: false },
    ]);
    expect(fit).toBeCloseTo(1 / 3, 12);
  });
});

describe("worked example: five friends, three options", () => {
  /*
   * These figures differ from the brainstorm's table on purpose: Fun counts
   * only explicit votes from members who can attend (C's votes on O1 and O3
   * are ignored), Fit runs over all five members with excluded cells as 0,
   * and the travel minutes are the fixture's, not the brainstorm's.
   */
  const d = decidePlan(fiveFriends());
  const opt = (id: string) => d.trace.options.find((o) => o.optionId === id)!;
  const cell = (o: string, m: string) => d.trace.cells.find((c) => c.optionId === o && c.memberId === m)!;

  it("gates A (halal) and C (budget) out of O1, and C out of O3", () => {
    expect(cell("O1", "A").gates.halal).toBe(false);
    expect(cell("O1", "C").gates.budgetLimit).toBe(false);
    expect(cell("O3", "C").gates.budgetLimit).toBe(false);
    expect(opt("O1").attendable).toEqual(["B", "D", "E"]);
    expect(opt("O3").attendable).toEqual(["A", "B", "D", "E"]);
  });

  it("finds O2 attendable by all", () => {
    expect(opt("O2").inclusive).toBe(true);
    expect(d.trace.inclusiveBest).toBe("O2");
  });

  it("ignores votes from members gated out of the option", () => {
    expect(opt("O1").funVoters).toBe(3); // C's "maybe" dropped
    expect(opt("O3").funVoters).toBe(3); // C's "maybe" dropped
  });

  it("pins the numeric results", () => {
    expect(opt("O1").fun).toBeCloseTo(0.75, 10);
    expect(opt("O1").fit).toBeCloseTo(0.48598, 5);
    expect(opt("O1").score).toBeCloseTo(0.60373, 5);
    expect(opt("O2").fun).toBeCloseTo(0.6, 10);
    expect(opt("O2").fit).toBeCloseTo(0.86876, 5);
    expect(opt("O2").score).toBeCloseTo(0.72198, 5);
    expect(opt("O3").fun).toBeCloseTo(0.75, 10);
    expect(opt("O3").fit).toBeCloseTo(0.74963, 5);
    expect(opt("O3").score).toBeCloseTo(0.74982, 5);
    expect(cell("O2", "E").cell).toBeCloseTo(0.75778, 5);
    expect(cell("O2", "D").cell).toBeCloseTo(0.74262, 5);
  });

  it("includes: O3 is the majority pick but O2 costs only ~3.7%", () => {
    expect(d.trace.majorityBest).toBe("O3");
    expect(d.compromiseCost).toBeCloseTo(0.03713, 5);
    expect(d.mode).toBe("include");
    expect(d.chosen).toBe("O2");
    expect(d.shortlist).toEqual(["O2", "O3", "O1"]);
    expect(d.trace.reason).toBe("compromise_below_lower");
    expect(d.trace.paramsVersion).toBe(1);
    expect(d.trace.thresholds).toEqual({ lower: 0.3, upper: 0.5 });
  });
});

/*
 * Decision-path scenarios. Five members with perfect soft factors, so every
 * cell is 1 or gated to 0 and W depends only on votes and who can attend.
 *   maj: e unavailable, a–d all vote in → Fun 0.9, Fit 0.8, W ≈ 0.8485
 *   inc: everyone can attend; W = √Fun.
 */
const FIVE = ["a", "b", "c", "d", "e"] as const;

function round(
  opts: readonly { id: string; unavailable?: readonly string[]; votes?: Readonly<Record<string, Vote>> }[],
  memberExtra: Record<string, Partial<Omit<MemberInput, "id" | "constraints">>> = {},
): PlanRoundInput {
  const members = FIVE.map((id) => member(id, {}, memberExtra[id] ?? {}));
  const options = opts.map((o) => option(o.id));
  const available: Record<string, Record<string, boolean>> = {};
  const votes: Record<string, Record<string, Vote>> = {};
  for (const o of opts) {
    available[o.id] = Object.fromEntries((o.unavailable ?? []).map((m) => [m, false]));
    votes[o.id] = { ...o.votes };
  }
  return { members, options, votes, available, travelMin: flatTravel(options, members) };
}

const MAJ = { id: "maj", unavailable: ["e"], votes: { a: "in", b: "in", c: "in", d: "in" } } as const;

describe("decision paths", () => {
  it("include: CC below the lower threshold", () => {
    const d = decidePlan(round([MAJ, { id: "inc" }]));
    expect(d.compromiseCost).toBeCloseTo(1 - Math.sqrt(0.5) / Math.sqrt(0.72), 10);
    expect(d.mode).toBe("include");
    expect(d.chosen).toBe("inc");
    expect(d.trace.band).toBe("below_lower");
  });

  it("majority: CC above the upper threshold", () => {
    const d = decidePlan(round([MAJ, { id: "inc", votes: { a: "out", b: "out", c: "out", d: "out", e: "out" } }]));
    expect(d.compromiseCost!).toBeGreaterThan(0.5);
    expect(d.mode).toBe("majority");
    expect(d.chosen).toBe("maj");
    expect(d.trace.reason).toBe("compromise_above_upper");
  });

  it("majority: no inclusive option, CC is null", () => {
    const d = decidePlan(round([MAJ]));
    expect(d.mode).toBe("majority");
    expect(d.chosen).toBe("maj");
    expect(d.compromiseCost).toBeNull();
    expect(d.trace.reason).toBe("no_inclusive_option");
  });

  const MIDDLE_INC = { id: "inc", votes: { a: "maybe", b: "maybe", c: "out", d: "out", e: "out" } } as const;

  it("middle band stays majority when no excluded member has debt or a streak", () => {
    const d = decidePlan(round([MAJ, MIDDLE_INC]));
    expect(d.compromiseCost!).toBeGreaterThanOrEqual(0.3);
    expect(d.compromiseCost!).toBeLessThanOrEqual(0.5);
    expect(d.mode).toBe("majority");
    expect(d.trace.reason).toBe("middle_band_majority");
  });

  it("middle band flips to include on an excluded member's debt", () => {
    const d = decidePlan(round([MAJ, MIDDLE_INC], { e: { debt: 0.5 } }));
    expect(d.trace.band).toBe("middle");
    expect(d.mode).toBe("include");
    expect(d.chosen).toBe("inc");
    expect(d.trace.middleBandTriggeredBy).toEqual(["e"]);
    expect(d.trace.reason).toBe("middle_band_debt_include");
  });

  it("middle band flips to include on an excluded member's exclusion streak", () => {
    const d = decidePlan(round([MAJ, MIDDLE_INC], { e: { consecutiveExclusions: 2 } }));
    expect(d.mode).toBe("include");
  });

  it("insufficient_options: no option reaches a majority", () => {
    const d = decidePlan(round([{ id: "x", unavailable: ["c", "d", "e"] }, { id: "y", unavailable: ["a", "b", "c"] }]));
    expect(d.mode).toBe("insufficient_options");
    expect(d.chosen).toBeNull();
    expect(d.shortlist).toEqual([]);
    expect(d.compromiseCost).toBeNull();
    expect(d.trace.reason).toBe("no_majority_option");
  });

  it("a pair always includes when any option is viable", () => {
    const members = [member("p"), member("q")];
    const options = [option("o1"), option("o2")];
    const d = decidePlan({
      members,
      options,
      votes: { o1: { p: "in", q: "in" } },
      available: { o2: { q: false } },
      travelMin: flatTravel(options, members),
    });
    expect(d.mode).toBe("include");
    expect(d.compromiseCost).toBe(0);
  });

  it("breaks score ties by option id", () => {
    const d = decidePlan(round([{ id: "zz" }, { id: "aa" }, { id: "mm" }]));
    expect(d.chosen).toBe("aa");
    expect(d.shortlist).toEqual(["aa", "mm", "zz"]);
  });
});

describe("debt monotonicity counterexample", () => {
  /*
   * The literal property "raising the debt of a member excluded by o_maj never
   * turns include into majority" is false, and this is the smallest case found.
   * Raising d's debt makes Y — an option d CAN attend — the new o_maj, and Y
   * excludes e, who has no debt. The decision leaves include, but d is not
   * harmed: d is in the chosen plan. The property suite checks the corrected
   * statement (the debtor stays in, or the decision stays include).
   *   I: everyone, all cells 0.4 (workload 0.0256), no votes → W ≈ 0.447
   *   X: d unavailable, a–c and e vote in            → W ≈ 0.849
   *   Y: e unavailable, a–c in, d maybe              → W = 0.8
   */
  const I = { id: "I" };
  const X = { id: "X", unavailable: ["d"], votes: { a: "in", b: "in", c: "in", e: "in" } } as const;
  const Y = { id: "Y", unavailable: ["e"], votes: { a: "in", b: "in", c: "in", d: "maybe" } } as const;
  const build = (debt: number) => {
    const input = round([I, X, Y], { d: { consecutiveExclusions: 2, debt } });
    return { ...input, workload: { I: Object.fromEntries(FIVE.map((m) => [m, 0.0256])) } };
  };

  it("before: X is o_maj, d is excluded with a streak, middle band includes", () => {
    const d = decidePlan(build(0));
    expect(d.trace.majorityBest).toBe("X");
    expect(d.trace.band).toBe("middle");
    expect(d.mode).toBe("include");
    expect(d.chosen).toBe("I");
  });

  it("after raising d's debt: Y becomes o_maj, d attends it, e is the one left out", () => {
    const d = decidePlan(build(1));
    expect(d.trace.majorityBest).toBe("Y");
    expect(d.trace.band).toBe("middle");
    expect(d.mode).toBe("majority");
    expect(d.chosen).toBe("Y");
    expect(d.trace.options.find((o) => o.optionId === "Y")!.attendable).toContain("d");
  });
});

describe("dry-spell guard", () => {
  // alt: d unavailable, e can attend, no votes → W = √(0.5 · 0.8) ≈ 0.632, cost ≈ 25% vs maj.
  const ALT = { id: "alt", unavailable: ["d"] } as const;

  it("fires: switches to an option the long-excluded member can attend", () => {
    const d = decidePlan(round([MAJ, ALT], { e: { consecutiveExclusions: 3 } }));
    expect(d.trace.drySpell.protectedMembers).toEqual(["e"]);
    expect(d.trace.drySpell.applied).toBe(true);
    expect(d.trace.drySpell.candidateCompromiseCost!).toBeCloseTo(1 - Math.sqrt(0.4) / Math.sqrt(0.72), 10);
    expect(d.chosen).toBe("alt");
    expect(d.mode).toBe("majority");
    expect(d.shortlist[0]).toBe("alt");
  });

  it("does not fire below the streak threshold", () => {
    const d = decidePlan(round([MAJ, ALT], { e: { consecutiveExclusions: 2 } }));
    expect(d.chosen).toBe("maj");
    expect(d.trace.drySpell.protectedMembers).toEqual([]);
  });

  it("does not fire when protecting the member would cost at least the upper threshold", () => {
    const costly = { ...ALT, votes: { a: "out", b: "out", c: "out", e: "out" } } as const;
    const d = decidePlan(round([MAJ, costly], { e: { consecutiveExclusions: 3 } }));
    expect(d.trace.drySpell.candidate).toBe("alt");
    expect(d.trace.drySpell.applied).toBe(false);
    expect(d.chosen).toBe("maj");
  });

  it("is a no-op when the member is already in A(o_maj)", () => {
    const d = decidePlan(round([MAJ, ALT], { d: { consecutiveExclusions: 5 } }));
    expect(d.chosen).toBe("maj");
    expect(d.trace.drySpell.protectedMembers).toEqual([]);
    expect(d.trace.drySpell.applied).toBe(false);
  });

  it("does nothing when no majority option covers the member", () => {
    const d = decidePlan(round([MAJ, { id: "tiny", unavailable: ["a", "b", "c"] }], { e: { consecutiveExclusions: 3 } }));
    expect(d.trace.drySpell.candidate).toBeNull();
    expect(d.chosen).toBe("maj");
  });
});

describe("input validation", () => {
  const ok = () => fiveFriends();
  const expectCode = (input: PlanRoundInput, code: PlanningInputErrorCode) => {
    try {
      decidePlan(input);
    } catch (e) {
      expect(e).toBeInstanceOf(PlanningInputError);
      expect((e as PlanningInputError).code).toBe(code);
      return;
    }
    throw new Error(`expected ${code}`);
  };
  const withMember = (i: number, m: Partial<MemberInput>, c: object = {}): PlanRoundInput => {
    const input = ok();
    const members = [...input.members];
    members[i] = { ...members[i]!, ...m, constraints: { ...members[i]!.constraints, ...c } };
    return { ...input, members };
  };
  const withOption = (i: number, o: Partial<CandidateOption>): PlanRoundInput => {
    const input = ok();
    const options = [...input.options];
    options[i] = { ...options[i]!, ...o };
    return { ...input, options };
  };

  it("accepts the fixture", () => {
    expect(() => decidePlan(ok())).not.toThrow();
  });

  it("rejects fewer than 2 members", () => {
    expectCode({ ...ok(), members: ok().members.slice(0, 1) }, "too_few_members");
  });

  it("rejects no options", () => {
    expectCode({ ...ok(), options: [], votes: {}, travelMin: {}, workload: {} }, "no_options");
  });

  it("rejects duplicate ids", () => {
    expectCode(withMember(1, { id: "A" }), "duplicate_member_id");
    expectCode(withOption(1, { id: "O1" }), "duplicate_option_id");
  });

  it("rejects negative and fractional cents", () => {
    expectCode(withOption(0, { pricePerHeadCents: -1 }), "negative_cents");
    expectCode(withOption(0, { pricePerHeadCents: 10.5 }), "non_integer");
    expectCode(withMember(0, {}, { budgetLimitCents: -100 }), "negative_cents");
  });

  it("rejects non-finite numbers", () => {
    expectCode(withMember(0, { debt: Number.NaN }), "non_finite_number");
    expectCode(withOption(0, { pricePerHeadCents: Number.POSITIVE_INFINITY }), "non_finite_number");
    const input = ok();
    expectCode({ ...input, travelMin: { ...input.travelMin, O1: { ...input.travelMin.O1, A: Number.NaN } } }, "non_finite_number");
  });

  it("rejects comfort above limit", () => {
    expectCode(withMember(0, {}, { budgetComfortCents: 7000, budgetLimitCents: 6000 }), "comfort_above_limit");
  });

  it("rejects votes and travel entries for unknown ids", () => {
    const input = ok();
    expectCode({ ...input, votes: { ...input.votes, O9: { A: "in" } } }, "unknown_option_id");
    expectCode({ ...input, votes: { ...input.votes, O1: { Z: "in" } } }, "unknown_member_id");
    expectCode({ ...input, travelMin: { ...input.travelMin, O9: {} } }, "unknown_option_id");
    expectCode({ ...input, travelMin: { ...input.travelMin, O1: { ...input.travelMin.O1, Z: 10 } } }, "unknown_member_id");
  });

  it("rejects a missing travel entry", () => {
    const input = ok();
    const { A: _dropped, ...rest } = input.travelMin.O1!;
    expectCode({ ...input, travelMin: { ...input.travelMin, O1: rest } }, "missing_travel");
  });

  it("rejects out-of-range workload, debt and votes", () => {
    const input = ok();
    expectCode({ ...input, workload: { O1: { D: 1.5 } } }, "out_of_range");
    expectCode(withMember(0, { debt: -0.1 }), "out_of_range");
    expectCode(withMember(0, { consecutiveExclusions: 1.5 }), "out_of_range");
    expectCode({ ...input, votes: { O1: { A: "yes" as never } } }, "out_of_range");
  });
});
