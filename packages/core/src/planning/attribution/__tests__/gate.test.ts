import { describe, expect, it } from "vitest";
import {
  applyLedgerDelta,
  ATTRIBUTION_PARAMS,
  ATTRIBUTION_PARAMS_V1,
  AttributionInputError,
  budgetTierPrior,
  chooseRelease,
  decidePlan,
  defaultRoundPriors,
  EMPTY_LEDGER,
  ledgerAllows,
  noConstraintPriors,
  observerPosteriors,
  pivotalMembers,
  representativeLimit,
  tierOfLimit,
  type LeakLedger,
  type PlanRoundInput,
} from "../..";
import { flatTravel, member, option } from "../../__tests__/fixtures";
import { atLeastOneRound, bindingPriors } from "./helpers";

/** Version-1 params, for tests whose expectations are about the version-1 (actual selection) ladder. */
const V1 = { attribution: ATTRIBUTION_PARAMS_V1 };

/**
 * First principles, independent of the gate: members are priced out
 * independently with probability p; condition on "at least one of the
 * `unknown` members is priced out" and return P(a given unknown member is).
 * Brute force over all 2^unknown subsets.
 */
function atLeastOnePosterior(p: number, unknown: number): number {
  let atLeastOne = 0;
  let targetOut = 0;
  for (let mask = 0; mask < 1 << unknown; mask += 1) {
    let w = 1;
    for (let i = 0; i < unknown; i += 1) w *= mask & (1 << i) ? p : 1 - p;
    if (mask === 0) continue;
    atLeastOne += w;
    if (mask & 1) targetOut += w;
  }
  return targetOut / atLeastOne;
}

const budgetPosterior = (rows: ReturnType<typeof observerPosteriors>, target: string, priceCents: number) =>
  rows.find((r) => r.target === target && r.predicate.kind === "budget" && r.predicate.priceCents === priceCents)!
    .posterior;

describe("closed forms: at least one member is priced out", () => {
  const p = 0.3;

  it("the fixture really reveals exactly 'at least one is priced out'", () => {
    expect(decidePlan(atLeastOneRound(3)).chosen).toBe("b");
    const nobody = atLeastOneRound(3);
    expect(
      decidePlan({ ...nobody, members: nobody.members.map((m) => member(m.id)) }).chosen,
    ).toBe("a");
  });

  it.each([
    [2, 0.588],
    [3, 0.457],
    [5, 0.361],
    [8, 0.318],
  ])("outside observer, n = %i: posterior %f = p / (1 − (1 − p)^n)", (n, rounded) => {
    const input = atLeastOneRound(n);
    const rows = observerPosteriors(input, bindingPriors(input, p), null, "chosen_only");
    const expected = atLeastOnePosterior(p, n);
    expect(expected).toBeCloseTo(p / (1 - (1 - p) ** n), 12);
    expect(expected).toBeCloseTo(rounded, 3);
    for (const m of input.members) expect(budgetPosterior(rows, m.id, 5000)).toBeCloseTo(expected, 12);
  });

  it.each([
    [2, 1.0],
    [3, 0.588],
    [5, 0.395],
  ])("member observer who can afford it, n = %i: posterior %f", (n, rounded) => {
    const input = atLeastOneRound(n);
    const rows = observerPosteriors(input, bindingPriors(input, p), "m1", "chosen_only");
    const expected = atLeastOnePosterior(p, n - 1);
    expect(expected).toBeCloseTo(rounded, 3);
    expect(rows.some((r) => r.target === "m1")).toBe(false);
    for (const m of input.members.filter((x) => x.id !== "m1")) {
      expect(budgetPosterior(rows, m.id, 5000)).toBeCloseTo(expected, 12);
    }
  });
});

describe("the deadlock fix: lift, not absolute belief", () => {
  it("a member everyone already believes requires halal does not block a release that does not depend on it", () => {
    const members = [member("m0", { halalRequired: true }), member("m1"), member("m2")];
    const options = [option("o1", { halalOk: true }), option("o2", { halalOk: true, pricePerHeadCents: 3000 })];
    const input: PlanRoundInput = {
      members,
      options,
      votes: { o1: { m0: "in", m1: "maybe" }, o2: { m2: "in" } },
      travelMin: flatTravel(options, members, 10),
    };
    const priors = noConstraintPriors(input);
    const withPrior = { ...priors, m0: { ...priors.m0!, halalRequired: 0.9 } };
    const g = chooseRelease(input, decidePlan(input), withPrior);
    // The brainstorm's rule (release iff posterior <= 0.5) would block forever: the posterior stays 0.9.
    const rows = observerPosteriors(input, withPrior, "m1", "full");
    expect(rows.find((r) => r.target === "m0" && r.predicate.kind === "halal")!.posterior).toBeCloseTo(0.9, 12);
    expect(g.release.view).toBe("full");
    expect(g.release.maxLift).toBe(0);
  });
});

describe("a pair cannot hide a binding constraint", () => {
  it("releases only `none` when one of two members is priced out", () => {
    const input = atLeastOneRound(2);
    // Version 1 (actual selection): every view is shown failing, and none is lift 0.
    const g = chooseRelease(input, decidePlan(input), defaultRoundPriors(input), EMPTY_LEDGER, V1);
    expect(g.release.view).toBe("none");
    expect(g.release.payload).toEqual({ view: "none" });
    expect(g.release.maxLift).toBe(0);
    for (const e of g.privateDiagnostics.evaluations.filter((x) => x.view !== "none")) {
      expect(e.maxLift).toBe(Number.POSITIVE_INFINITY);
      expect(e.passesLift).toBe(false);
    }
    // m1, who can afford a, learns for certain that m0 cannot.
    const rows = observerPosteriors(input, defaultRoundPriors(input), "m1", "chosen_only");
    expect(budgetPosterior(rows, "m0", 5000)).toBe(1);
    // And m0, who knows they are priced out of a, learns that m1 is not priced out of b:
    // otherwise nobody could go and there would be no plan. That is the first witness in id order.
    const witness = g.privateDiagnostics.evaluations[0]!.attainedBy!;
    expect(witness).toMatchObject({ attacker: "m0", target: "m1", predicate: { kind: "budget", priceCents: 1000 } });
    expect(witness.posterior).toBe(0);
  });
});

describe("budget tiers and the world model", () => {
  const prices = [5000, 3000, 1000];

  it("a ceiling's tier counts the prices above it", () => {
    expect(tierOfLimit(null, prices)).toBe(0);
    expect(tierOfLimit(5000, prices)).toBe(0);
    expect(tierOfLimit(4999, prices)).toBe(1);
    expect(tierOfLimit(1000, prices)).toBe(2);
    expect(tierOfLimit(999, prices)).toBe(3);
  });

  it("the representative ceiling is the real one in the real tier and lands inside every other tier", () => {
    for (const real of [null, 0, 999, 1000, 2500, 3000, 4999, 5000, 9000]) {
      for (let t = 0; t <= 3; t += 1) {
        const rep = representativeLimit(real, t, prices);
        expect(tierOfLimit(rep, prices)).toBe(t);
        if (tierOfLimit(real, prices) === t) expect(rep).toBe(real);
      }
    }
  });

  it("the default tier prior puts 1 − p on tier 0 and halves each deeper tier", () => {
    const t = budgetTierPrior(0.3, prices);
    expect(t[0]).toBeCloseTo(0.7, 12);
    expect(t[1]! / t[2]!).toBeCloseTo(2, 12);
    expect(t[2]! / t[3]!).toBeCloseTo(2, 12);
    expect(t.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    // A free option cannot be priced out of.
    expect(budgetTierPrior(0.3, [2000, 0])).toEqual([0.7, 0.3, 0]);
  });
});

describe("ledger", () => {
  const budget = ATTRIBUTION_PARAMS.leakBudget;

  it("accumulates per (member, predicate)", () => {
    let l: LeakLedger = EMPTY_LEDGER;
    l = applyLedgerDelta(l, { a: { halal: 0.1, budget: 0.2 } });
    l = applyLedgerDelta(l, { a: { halal: 0.3, budget: 0 }, b: { halal: 0, budget: 0.5 } });
    expect(l.a!.halal).toBeCloseTo(0.4, 12);
    expect(l.a!.budget).toBeCloseTo(0.2, 12);
    expect(l.b).toEqual({ halal: 0, budget: 0.5 });
  });

  it("refuses a delta that would cross the budget, and allows one that lands on it", () => {
    const l: LeakLedger = { a: { halal: budget - 0.1, budget: 0 } };
    expect(ledgerAllows(l, { a: { halal: 0.1000001, budget: 0 } }, budget)).toBe(false);
    expect(ledgerAllows(l, { a: { halal: 0.05, budget: 0 } }, budget)).toBe(true);
    // Adding nothing is always allowed, even to an entry already at the budget.
    expect(ledgerAllows({ a: { halal: budget, budget: 0 } }, { a: { halal: 0, budget: 0 } }, budget)).toBe(true);
  });

  it("chooseRelease falls back to a less informative view when the budget refuses the best one", () => {
    // n = 5 symmetric round: the release reveals "someone is priced out of a" with a small lift.
    const input = atLeastOneRound(5);
    const priors = bindingPriors(input, 0.3);
    // Pinned to version 1: the expected views below are the actual-selection ladder.
    const fresh = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, V1);
    // `full` fails: its shortlist also says whether a majority can afford a.
    expect(fresh.release.view).toBe("chosen_only");
    const lift = fresh.release.maxLift;
    expect(lift).toBeGreaterThan(0);
    expect(lift).toBeLessThanOrEqual(ATTRIBUTION_PARAMS_V1.liftMax);

    // Fill every member's budget entry so that one more such lift does not fit.
    const nearlyFull: LeakLedger = Object.fromEntries(
      input.members.map((m) => [m.id, { halal: 0, budget: budget - lift / 2 }]),
    );
    const refused = chooseRelease(input, decidePlan(input), priors, nearlyFull, V1);
    const order = ["full", "chosen_and_shortlist", "chosen_only", "shortlist_set", "none"];
    expect(order.indexOf(refused.release.view)).toBeGreaterThan(order.indexOf("chosen_only"));
    for (const e of refused.privateDiagnostics.evaluations) {
      if (e.view === refused.release.view) break;
      expect(e.passesBudget).toBe(false);
    }
    for (const entry of Object.values(refused.privateDiagnostics.nextLedger)) {
      expect(entry.budget).toBeLessThanOrEqual(budget);
    }
  });

  it("repeated releases to the same group stop at the budget", () => {
    const input = atLeastOneRound(5);
    const priors = bindingPriors(input, 0.3);
    let ledger: LeakLedger = EMPTY_LEDGER;
    const views: string[] = [];
    for (let round = 0; round < 12; round += 1) {
      const g = chooseRelease(input, decidePlan(input), priors, ledger, V1);
      views.push(g.release.view);
      ledger = g.privateDiagnostics.nextLedger;
      for (const entry of Object.values(ledger)) expect(entry.budget).toBeLessThanOrEqual(budget);
    }
    expect(views[0]).toBe("chosen_only");
    expect(views.at(-1)).toBe("none");
  });
});

describe("pivotality is a diagnostic, not a certificate", () => {
  it("names the member whose constraint alone changes the view", () => {
    expect(pivotalMembers(atLeastOneRound(3))).toEqual(["m0"]);
  });

  it("two jointly decisive members are each non-pivotal, yet the release still carries lift", () => {
    const base = atLeastOneRound(5);
    const input = {
      ...base,
      members: base.members.map((m) => (m.id === "m1" ? member("m1", { budgetLimitCents: 2000 }) : m)),
    };
    // Removing either one leaves the other priced out of a, so b is still chosen.
    expect(pivotalMembers(input)).toEqual([]);
    const g = chooseRelease(input, decidePlan(input), bindingPriors(input, 0.3));
    expect(g.privateDiagnostics.pivotal).toEqual([]);
    expect(g.privateDiagnostics.evaluations[0]!.maxLift).toBeGreaterThan(0);
  });
});

describe("methods and errors", () => {
  it("is trivial when no member's protected type can change a cell", () => {
    const input = atLeastOneRound(4);
    const free = { ...input, members: input.members.map((m) => member(m.id)) };
    const g = chooseRelease(free, decidePlan(free), noConstraintPriors(free));
    expect(g.release).toMatchObject({ view: "full", maxLift: 0, method: "trivial" });
  });

  it("releases nothing above the exact limit and says so", () => {
    const input = atLeastOneRound(5);
    const g = chooseRelease(input, decidePlan(input), bindingPriors(input, 0.3), EMPTY_LEDGER, {
      attribution: { ...ATTRIBUTION_PARAMS, maxExactWorlds: 10 },
    });
    expect(g.release).toEqual({ view: "none", payload: { view: "none" }, maxLift: 0, method: "over_limit" });
    expect(g.privateDiagnostics.evaluations.filter((e) => e.maxLift === null)).toHaveLength(4);
  });

  it("rejects a missing prior, a prior that excludes the real type, and a foreign decision", () => {
    const input = atLeastOneRound(3);
    const priors = bindingPriors(input, 0.3);
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as AttributionInputError).code;
      }
      return null;
    };
    const { m2: _dropped, ...missing } = priors;
    expect(code(() => chooseRelease(input, decidePlan(input), missing))).toBe("missing_prior");
    expect(code(() => chooseRelease(input, decidePlan(input), bindingPriors(input, 0)))).toBe("prior_excludes_actual");
    const other = decidePlan({ ...input, members: input.members.map((m) => member(m.id)) });
    expect(code(() => chooseRelease(input, other, priors))).toBe("decision_mismatch");
    expect(code(() => chooseRelease(input, decidePlan(input), { ...priors, m1: { halalRequired: 0, budgetTiers: [0.5, 0.4] } }))).toBe("invalid_prior");
  });
});
