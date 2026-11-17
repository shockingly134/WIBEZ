import { describe, expect, it } from "vitest";
import {
  applyLedgerDelta,
  ATTRIBUTION_PARAMS,
  ATTRIBUTION_PARAMS_V1,
  AttributionInputError,
  chooseRelease,
  decidePlan,
  defaultRoundPriors,
  directedLift,
  EMPTY_LEDGER,
  observerPosteriors,
  RELEASE_VIEWS,
  type AttributionParams,
  type LeakLedger,
  type PlanRoundInput,
} from "../..";
import { member } from "../../__tests__/fixtures";
import { atLeastOneRound, bindingPriors, bruteForceMaxLift, genPriors, genRound, logit, rng } from "./helpers";

// These tests describe lift direction under the version-1 gate (view chosen
// from the real records, ln 2). Since version 2 changed the defaults, they
// start from ATTRIBUTION_PARAMS_V1 explicitly.
const BOTH: AttributionParams = { ...ATTRIBUTION_PARAMS_V1, liftDirection: "both" };
const INCREASE: AttributionParams = { ...ATTRIBUTION_PARAMS_V1, liftDirection: "increase" };

/** The symmetric round with nobody priced out: a is chosen, which says only that everyone can afford it. */
function nobodyPricedOut(n: number): PlanRoundInput {
  const base = atLeastOneRound(n);
  return { ...base, members: base.members.map((m) => member(m.id)) };
}

describe("lift direction", () => {
  it("version 1 is kept as a constant; version 2 changes exactly direction, selection and liftMax", () => {
    expect(ATTRIBUTION_PARAMS_V1.version).toBe(1);
    expect(ATTRIBUTION_PARAMS_V1.liftDirection).toBe("both");
    expect(ATTRIBUTION_PARAMS_V1.decreaseLiftMax).toBe(Number.POSITIVE_INFINITY);
    expect(ATTRIBUTION_PARAMS_V1.viewSelection).toBe("actual");
    expect(ATTRIBUTION_PARAMS).toEqual({
      ...ATTRIBUTION_PARAMS_V1,
      version: 2,
      liftDirection: "increase",
      viewSelection: "public",
      liftMax: Math.log(3),
    });
  });

  it("directedLift: |shift| under both; max(0, shift) under increase", () => {
    expect(directedLift(-2, "both")).toBe(2);
    expect(directedLift(-2, "increase")).toBe(0);
    expect(directedLift(1.5, "increase")).toBe(1.5);
    expect(directedLift(Number.NEGATIVE_INFINITY, "increase")).toBe(0);
    expect(directedLift(Number.POSITIVE_INFINITY, "increase")).toBe(Number.POSITIVE_INFINITY);
  });

  it("under increase, a round whose only inference is 'nobody is priced out of the chosen option' releases full", () => {
    const input = nobodyPricedOut(4);
    const priors = bindingPriors(input, 0.3);
    const d = decidePlan(input);
    expect(d).toMatchObject({ mode: "include", chosen: "a" });

    const both = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: BOTH });
    expect(both.privateDiagnostics.evaluations[0]!.maxLift).toBe(Number.POSITIVE_INFINITY);
    expect(both.release.view).not.toBe("full");

    const inc = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: INCREASE });
    expect(inc.release).toMatchObject({ view: "full", maxLift: 0 });
    const full = inc.privateDiagnostics.evaluations[0]!;
    // The downward movement is still measured: everyone's "priced out of 5000" went to 0.
    expect(full.maxDecreaseLift).toBe(Number.POSITIVE_INFINITY);
    // And the ledger follows the same direction rule: nothing is charged.
    for (const entry of Object.values(inc.privateDiagnostics.ledgerDelta)) {
      expect(entry).toEqual({ halal: 0, budget: 0 });
    }
  });

  it("a finite decreaseLiftMax caps the downward direction again", () => {
    const input = nobodyPricedOut(4);
    const g = chooseRelease(input, decidePlan(input), bindingPriors(input, 0.3), EMPTY_LEDGER, {
      attribution: { ...INCREASE, decreaseLiftMax: Math.log(4) },
    });
    expect(g.release.view).not.toBe("full");
    expect(g.privateDiagnostics.evaluations[0]!.passesLift).toBe(false);
  });

  it("a round revealing 'someone is priced out' is bounded exactly as before", () => {
    const p = 0.3;
    const input = atLeastOneRound(5);
    const priors = bindingPriors(input, p);
    const d = decidePlan(input);
    const both = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: BOTH });
    const inc = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: INCREASE });
    const chosenOnly = (g: typeof both) => g.privateDiagnostics.evaluations.find((e) => e.view === "chosen_only")!;

    // A member who can afford a sees b chosen: "at least one of the other four is priced out".
    const posterior = p / (1 - (1 - p) ** 4);
    const expected = logit(posterior) - logit(p);
    expect(chosenOnly(both).maxLift).toBeCloseTo(expected, 12);
    expect(chosenOnly(inc).maxLift).toBe(chosenOnly(both).maxLift);
    expect(chosenOnly(inc).attainedBy).toEqual(chosenOnly(both).attainedBy);
    expect(chosenOnly(inc).ledgerDelta).toEqual(chosenOnly(both).ledgerDelta);
  });

  it("a pair still releases nothing: the upward inference is certain", () => {
    const input = atLeastOneRound(2);
    const g = chooseRelease(input, decidePlan(input), bindingPriors(input, 0.3), EMPTY_LEDGER, { attribution: INCREASE });
    expect(g.release.view).toBe("none");
    expect(g.privateDiagnostics.evaluations[0]!.attainedBy).toMatchObject({
      attacker: "m1",
      target: "m0",
      predicate: { kind: "budget", priceCents: 5000 },
      posterior: 1,
    });
  });

  it("over random rounds: increase never releases less than both, and never exceeds liftMax", () => {
    let moreInformative = 0;
    for (let i = 0; i < 150; i += 1) {
      const r = rng(31_000 + i);
      const input = genRound(r);
      const priors = genPriors(r, input);
      const d = decidePlan(input);
      const both = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: BOTH });
      const inc = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: INCREASE });
      expect(inc.release.maxLift).toBeLessThanOrEqual(INCREASE.liftMax);
      const ib = RELEASE_VIEWS.indexOf(both.release.view);
      const ii = RELEASE_VIEWS.indexOf(inc.release.view);
      expect(ii).toBeLessThanOrEqual(ib);
      if (ii < ib) moreInformative += 1;
      both.privateDiagnostics.evaluations.forEach((e, k) => {
        const f = inc.privateDiagnostics.evaluations[k]!;
        if (e.maxLift !== null) expect(f.maxLift!).toBeLessThanOrEqual(e.maxLift);
      });
    }
    expect(moreInformative).toBeGreaterThan(0);
  });

  it("rejects an unknown direction and a negative or NaN decreaseLiftMax", () => {
    const input = atLeastOneRound(3);
    const d = decidePlan(input);
    const priors = bindingPriors(input, 0.3);
    for (const bad of [
      { liftDirection: "decrease" as unknown as "both" },
      { decreaseLiftMax: -1 },
      { decreaseLiftMax: Number.NaN },
    ]) {
      expect(() => chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: { ...INCREASE, ...bad } })).toThrow(
        AttributionInputError,
      );
    }
  });
});

describe("\"both\" is the version-1 gate", () => {
  it("the version-1 constant is the version-2 defaults with direction, selection and liftMax set back", () => {
    // Formerly "explicit both is identical to the default"; the default is no longer version 1.
    const rebuilt: AttributionParams = {
      ...ATTRIBUTION_PARAMS,
      version: 1,
      liftDirection: "both",
      viewSelection: "actual",
      liftMax: Math.LN2,
    };
    for (let i = 0; i < 120; i += 1) {
      const r = rng(32_000 + i);
      const input = genRound(r);
      const priors = genPriors(r, input);
      const d = decidePlan(input);
      expect(chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: rebuilt })).toEqual(
        chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: ATTRIBUTION_PARAMS_V1 }),
      );
    }
  });

  it.each([
    [3, 0.588],
    [5, 0.395],
  ])("closed form, member observer, n = %i: chosen_only lift is logit(%f) − logit(p) under both directions", (n, rounded) => {
    const p = 0.3;
    const input = atLeastOneRound(n);
    const priors = bindingPriors(input, p);
    const d = decidePlan(input);
    const posterior = p / (1 - (1 - p) ** (n - 1));
    expect(posterior).toBeCloseTo(rounded, 3);
    const expected = logit(posterior) - logit(p);
    for (const attribution of [BOTH, INCREASE]) {
      const e = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution }).privateDiagnostics.evaluations.find(
        (x) => x.view === "chosen_only",
      )!;
      expect(e.maxLift).toBeCloseTo(expected, 12);
      expect(e.attainedBy!.predicate).toEqual({ kind: "budget", priceCents: 5000 });
      expect(e.attainedBy!.posterior).toBeCloseTo(posterior, 12);
    }
  });

  it("a pair under both: the first witness is the downward one (m0 learns m1 is not priced out of b)", () => {
    const input = atLeastOneRound(2);
    const g = chooseRelease(input, decidePlan(input), defaultRoundPriors(input), EMPTY_LEDGER, { attribution: BOTH });
    expect(g.release.view).toBe("none");
    expect(g.privateDiagnostics.evaluations[0]!.attainedBy).toMatchObject({ attacker: "m0", target: "m1", posterior: 0 });
  });
});

describe("increase: lifts, the downward cap and the ledger", () => {
  it("every view's lift matches an independent brute-force oracle under increase", () => {
    for (let i = 0; i < 40; i += 1) {
      const r = rng(33_000 + i);
      const input = genRound(r);
      const priors = genPriors(r, input);
      const g = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution: INCREASE });
      for (const e of g.privateDiagnostics.evaluations) {
        if (e.maxLift === null) continue;
        const oracle = bruteForceMaxLift(input, priors, e.view, "increase");
        if (oracle === Number.POSITIVE_INFINITY) expect(e.maxLift).toBe(Number.POSITIVE_INFINITY);
        else expect(Math.abs(e.maxLift - oracle)).toBeLessThan(1e-9);
      }
    }
  });

  it("ledger delta and maxDecreaseLift are the directed per-attacker maxima of observerPosteriors' shifts", () => {
    let sawSplit = 0;
    for (let i = 0; i < 60; i += 1) {
      const r = rng(34_000 + i);
      const input = genRound(r);
      const priors = genPriors(r, input);
      const g = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution: INCREASE });
      if (g.privateDiagnostics.method !== "exact") continue;
      for (const e of g.privateDiagnostics.evaluations) {
        if (e.view === "none") continue;
        const delta: Record<string, { halal: number; budget: number }> = {};
        for (const m of input.members) delta[m.id] = { halal: 0, budget: 0 };
        let up = 0;
        let down = 0;
        for (const attacker of input.members) {
          for (const row of observerPosteriors(input, priors, attacker.id, e.view)) {
            const lift = Math.max(0, row.shift);
            const key = row.predicate.kind === "halal" ? "halal" : "budget";
            delta[row.target]![key] = Math.max(delta[row.target]![key], lift);
            up = Math.max(up, lift);
            down = Math.max(down, -row.shift);
          }
        }
        expect(e.ledgerDelta).toEqual(delta);
        expect(e.maxLift).toBe(up);
        expect(e.maxDecreaseLift).toBe(down);
        if (down > 0 && up < down) sawSplit += 1;
      }
    }
    // The generator does produce views where the two directions differ, so this is not vacuous.
    expect(sawSplit).toBeGreaterThan(0);
  });

  it("the ledger accumulates only counted lift: downward movement never spends budget", () => {
    const input = nobodyPricedOut(4);
    const priors = bindingPriors(input, 0.3);
    const d = decidePlan(input);
    // Every member's budget entry already sits at the budget.
    const full: LeakLedger = Object.fromEntries(
      input.members.map((m) => [m.id, { halal: 0, budget: INCREASE.leakBudget }]),
    );
    let ledger = full;
    for (let round = 0; round < 3; round += 1) {
      const g = chooseRelease(input, d, priors, ledger, { attribution: INCREASE });
      expect(g.release.view).toBe("full");
      expect(g.privateDiagnostics.nextLedger).toEqual(full);
      ledger = g.privateDiagnostics.nextLedger;
    }
    expect(applyLedgerDelta(ledger, chooseRelease(input, d, priors, ledger, { attribution: INCREASE }).privateDiagnostics.ledgerDelta)).toEqual(full);
  });

  it("upward lift is charged to the ledger exactly as under both, and the budget still stops it", () => {
    const p = 0.3;
    const input = atLeastOneRound(5);
    const priors = bindingPriors(input, p);
    const d = decidePlan(input);
    // chosen_only: the upward lift and its ledger charge are the same under both directions.
    const chosenOnly = (attribution: AttributionParams) =>
      chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution }).privateDiagnostics.evaluations.find(
        (x) => x.view === "chosen_only",
      )!;
    expect(chosenOnly(INCREASE).ledgerDelta).toEqual(chosenOnly(BOTH).ledgerDelta);
    // full ("include b", shortlist [b, a]) also says a majority can afford a. That
    // lowers belief about others (blocked under both) and leaves a smaller upward lift on m0.
    const first = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: INCREASE });
    expect(first.release.view).toBe("full");
    const upward = bruteForceMaxLift(input, priors, "full", "increase");
    expect(upward).toBeGreaterThan(0);
    expect(first.release.maxLift).toBeCloseTo(upward, 12);
    expect(first.privateDiagnostics.ledgerDelta.m0!.budget).toBeCloseTo(upward, 12);

    let ledger: LeakLedger = EMPTY_LEDGER;
    const views: string[] = [];
    for (let round = 0; round < 10; round += 1) {
      const g = chooseRelease(input, d, priors, ledger, { attribution: INCREASE });
      views.push(g.release.view);
      ledger = g.privateDiagnostics.nextLedger;
      for (const entry of Object.values(ledger)) expect(entry.budget).toBeLessThanOrEqual(INCREASE.leakBudget + 1e-12);
    }
    const fullRounds = Math.floor(INCREASE.leakBudget / upward + 1e-9);
    expect(views.filter((v) => v === "full")).toHaveLength(fullRounds);
    expect(views.slice(fullRounds).every((v) => v !== "full")).toBe(true);
  });

  it("a finite decreaseLiftMax blocks exactly the views whose downward shift exceeds it", () => {
    for (let i = 0; i < 60; i += 1) {
      const r = rng(35_000 + i);
      const input = genRound(r);
      const priors = genPriors(r, input);
      const d = decidePlan(input);
      const cap = Math.log(3);
      const capped = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: { ...INCREASE, decreaseLiftMax: cap } });
      const uncapped = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: INCREASE });
      capped.privateDiagnostics.evaluations.forEach((e, k) => {
        const u = uncapped.privateDiagnostics.evaluations[k]!;
        expect(e.maxLift).toBe(u.maxLift);
        expect(e.ledgerDelta).toEqual(u.ledgerDelta);
        if (e.maxDecreaseLift === null) return;
        expect(e.passesLift).toBe(u.passesLift && e.maxDecreaseLift <= cap);
      });
      expect(RELEASE_VIEWS.indexOf(capped.release.view)).toBeGreaterThanOrEqual(RELEASE_VIEWS.indexOf(uncapped.release.view));
    }
  });
});

