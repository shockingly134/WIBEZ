import { describe, expect, it } from "vitest";
import {
  ATTRIBUTION_PARAMS,
  ATTRIBUTION_PARAMS_V1,
  chooseRelease,
  type AttributionParams,
  decidePlan,
  EMPTY_LEDGER,
  noConstraintPriors,
  PLANNING_PARAMS,
  RELEASE_VIEWS,
  worldInput,
  type GateResult,
  type LeakLedger,
  type MemberType,
  type PlanRoundInput,
  type RoundPriors,
} from "../..";
import { buildRoundModel, enumerate } from "../model";
import { bruteForceMaxLift, genPriors, genRound, rng, shuffled, type Rng } from "./helpers";

/**
 * Property-style invariants over seeded random rounds, as in
 * planning-properties.test.ts. Rounds are small (2–4 members, 1–3 options)
 * so exact enumeration stays fast under parallel test load.
 */
const ROUNDS = 150;

function forAll(
  seed: number,
  check: (input: PlanRoundInput, priors: RoundPriors, g: GateResult, r: Rng) => void,
  rounds = ROUNDS,
  attribution: AttributionParams = ATTRIBUTION_PARAMS,
) {
  for (let i = 0; i < rounds; i += 1) {
    const s = seed * 100_003 + i;
    const r = rng(s);
    const input = genRound(r);
    const priors = genPriors(r, input);
    const g = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution });
    try {
      check(input, priors, g, r);
    } catch (e) {
      throw new Error(`round seed=${s}: ${(e as Error).message}`);
    }
  }
}

describe("attribution gate invariants", () => {
  // Version-1 (actual selection) property, pinned to version 1 since the
  // defaults changed; the public analogue is in gate-public.test.ts.
  it("the released view never exceeds liftMax, and every view it skipped failed a check", () => {
    const seen = new Set<string>();
    forAll(1, (_input, _priors, g) => {
      seen.add(g.release.view);
      expect(g.release.maxLift).toBeLessThanOrEqual(ATTRIBUTION_PARAMS_V1.liftMax);
      for (const e of g.privateDiagnostics.evaluations) {
        if (e.view === g.release.view) {
          expect(e.passesLift && e.passesBudget).toBe(true);
          break;
        }
        expect(e.passesLift && e.passesBudget).toBe(false);
      }
    }, ROUNDS, ATTRIBUTION_PARAMS_V1);
    // The generator reaches both ends of the ladder, so the property is not vacuous.
    expect(seen.has("none")).toBe(true);
    expect(seen.has("full")).toBe(true);
  });

  // Version 1 only: under public selection `none` is an event with its own,
  // generally non-zero, lift (gate-public.test.ts).
  it("`none` always passes with lift 0 and an all-zero ledger delta", () => {
    forAll(2, (_input, _priors, g) => {
      const none = g.privateDiagnostics.evaluations.find((e) => e.view === "none")!;
      expect(none.maxLift).toBe(0);
      expect(none.passesLift && none.passesBudget).toBe(true);
      for (const entry of Object.values(none.ledgerDelta!)) expect(entry).toEqual({ halal: 0, budget: 0 });
    }, ROUNDS, ATTRIBUTION_PARAMS_V1);
  });

  it("is deterministic", () => {
    forAll(3, (input, priors, g) => {
      expect(chooseRelease(structuredClone(input), decidePlan(input), structuredClone(priors))).toEqual(g);
    }, 60);
  });

  it("member order and option order do not matter", () => {
    forAll(4, (input, priors, g, r) => {
      const again = { ...input, members: shuffled(input.members, r), options: shuffled(input.options, r) };
      expect(chooseRelease(again, decidePlan(again), priors)).toEqual(g);
    }, 80);
  });

  it("with no hard-gate constraint possible in any world, every view has lift 0", () => {
    forAll(5, (input, _p, _g) => {
      const free = {
        ...input,
        members: input.members.map((m) => ({
          ...m,
          constraints: { ...m.constraints, halalRequired: false, budgetLimitCents: null },
        })),
      };
      const g = chooseRelease(free, decidePlan(free), noConstraintPriors(free));
      expect(g.release.view).toBe("full");
      expect(g.release.method).toBe("trivial");
      for (const e of g.privateDiagnostics.evaluations) expect(e.maxLift).toBe(0);
    }, 60);
  });

  it("the released payload never contains a member id", () => {
    forAll(6, (input, _priors, g) => {
      const text = JSON.stringify(g.release);
      for (const m of input.members) expect(text.includes(`"${m.id}"`)).toBe(false);
      expect(Object.keys(g.release).sort()).toEqual(["maxLift", "method", "payload", "view"]);
    });
  });

  it("the ledger never exceeds leakBudget over a sequence of rounds for one group", () => {
    for (let group = 0; group < 25; group += 1) {
      const r = rng(7_000 + group);
      const base = genRound(r, 4, 3);
      let ledger: LeakLedger = EMPTY_LEDGER;
      for (let round = 0; round < 8; round += 1) {
        // Same members and priors-generator, new options and votes each round.
        const fresh = genRound(r, 4, 3);
        const input = { ...fresh, members: base.members, votes: {}, travelMin: Object.fromEntries(fresh.options.map((o) => [o.id, Object.fromEntries(base.members.map((m) => [m.id, r.between(0, 40)]))])) };
        const g = chooseRelease(input, decidePlan(input), genPriors(r, input), ledger);
        ledger = g.privateDiagnostics.nextLedger;
        for (const entry of Object.values(ledger)) {
          expect(entry.halal).toBeLessThanOrEqual(ATTRIBUTION_PARAMS.leakBudget);
          expect(entry.budget).toBeLessThanOrEqual(ATTRIBUTION_PARAMS.leakBudget);
        }
      }
    }
  });

  // The oracle computes plain, real-record content lifts: the version-1 quantity.
  it("agrees with an independent brute-force enumeration over raw types and decidePlan", () => {
    forAll(8, (input, priors, g) => {
      for (const e of g.privateDiagnostics.evaluations) {
        if (e.maxLift === null) continue;
        const oracle = bruteForceMaxLift(input, priors, e.view);
        if (oracle === Number.POSITIVE_INFINITY) expect(e.maxLift).toBe(Number.POSITIVE_INFINITY);
        else expect(Math.abs(e.maxLift - oracle)).toBeLessThan(1e-9);
      }
    }, 40, ATTRIBUTION_PARAMS_V1);
  });
});

describe("the fast path is decidePlan", () => {
  it("matches decidePlan on thousands of random worlds, with a random type drawn inside each class", () => {
    let compared = 0;
    for (let i = 0; i < 400; i += 1) {
      const r = rng(9_000 + i);
      const input = genRound(r, 5, 4);
      const priors = genPriors(r, input);
      const model = buildRoundModel(input, priors, PLANNING_PARAMS);
      const fixed = r.chance(0.5) ? new Set<number>() : new Set([r.int(model.memberModels.length)]);
      enumerate(model, fixed, (classOf, fast) => {
        if (!r.chance(0.15)) return;
        const assignment: Record<string, MemberType> = {};
        model.memberModels.forEach((mm, k) => {
          assignment[mm.id] = r.pick(mm.classes[classOf[k]!]!.types);
        });
        const slow = decidePlan(worldInput(input, assignment));
        expect({ mode: fast.mode, chosen: fast.chosen, shortlist: fast.shortlist, cc: fast.compromiseCost }).toEqual({
          mode: slow.mode,
          chosen: slow.chosen,
          shortlist: slow.shortlist,
          cc: slow.compromiseCost,
        });
        compared += 1;
      });
    }
    expect(compared).toBeGreaterThan(3_000);
  });

  it("views are listed most informative first, ending in none", () => {
    expect(RELEASE_VIEWS.at(-1)).toBe("none");
    expect(RELEASE_VIEWS[0]).toBe("full");
  });
});
