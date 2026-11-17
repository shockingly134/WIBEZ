import { describe, expect, it } from "vitest";
import {
  ATTRIBUTION_PARAMS,
  chooseRelease,
  claimedPosteriors,
  decidePlan,
  defaultRoundPriors,
  EMPTY_LEDGER,
  RELEASE_VIEWS,
  type AttributionParams,
  type LeakLedger,
  type PlanRoundInput,
  type RoundPriors,
} from "../..";
import { generateRound, HARSH, seededRng } from "../../sim/generators";
import { bruteForceMaxLift, genPriors, genRound, increaseLiftOf, liftOf, rng, shuffled, trueReleasePosteriors } from "./helpers";

/**
 * Public view selection — docs/PLANNING-ENGINE.md, "Public view selection".
 *
 * The soundness property, checked directly. For an attacker at their real
 * record, the ground truth is: enumerate every assignment of raw types to
 * the other members, re-run decidePlan and the whole gate on that world, and
 * keep the worlds whose release (view, payload, maxLift) is the one actually
 * released. The posterior over those worlds is what the attacker can really
 * infer. The gate's own lift calculation used `claimedPosteriors`. Under
 * "public" the two must be equal for every attacker, target and predicate.
 * Under "actual" they are not, and the test below finds the rounds.
 *
 * Rounds here have no budget comfort, so every member's cells depend only on
 * their protected type (assumption A0 in the doc): re-running the gate on a
 * hypothetical world then builds exactly the same world model.
 */

const cfg = (over: Partial<AttributionParams>): AttributionParams => ({ ...ATTRIBUTION_PARAMS, liftMax: Math.LN2, ...over });
const PUBLIC_BOTH = cfg({ viewSelection: "public", liftDirection: "both" });
const PUBLIC_INC = cfg({ viewSelection: "public", liftDirection: "increase" });
const ACTUAL_BOTH = cfg({ viewSelection: "actual", liftDirection: "both" });
const ACTUAL_INC = cfg({ viewSelection: "actual", liftDirection: "increase" });

function noComfort(input: PlanRoundInput): PlanRoundInput {
  return {
    ...input,
    members: input.members.map((m) => ({ ...m, constraints: { ...m.constraints, budgetComfortCents: null } })),
  };
}

function genCase(seed: number, maxMembers: number, maxOptions: number): { input: PlanRoundInput; priors: RoundPriors } {
  const r = rng(seed);
  const input = noComfort(genRound(r, maxMembers, maxOptions));
  return { input, priors: genPriors(r, input) };
}

/**
 * Budget-only rounds: nobody requires halal and the prior says so, so each
 * member has only budget tiers. That keeps brute force cheap enough for 4–5
 * members, where releases are frequent.
 */
function genBudgetCase(seed: number, n: number, m: number): { input: PlanRoundInput; priors: RoundPriors } {
  // Exact n and m from the calibration generator. (Retrying genRound until it
  // hits n and m can loop forever: the LCG's low bits are periodic.)
  let input = noComfort(generateRound(HARSH, seededRng(seed), n, m));
  input = {
    ...input,
    members: input.members.map((x) => ({ ...x, constraints: { ...x.constraints, halalRequired: false } })),
  };
  return { input, priors: defaultRoundPriors(input, { halal: 0 }) };
}

const predKey =(p: { kind: "halal" } | { kind: "budget"; priceCents: number }) =>
  p.kind === "halal" ? "halal" : `budget:${p.priceCents}`;

/** Largest |claimed − true| posterior over every attacker, target and predicate. */
function soundnessGap(
  input: PlanRoundInput,
  priors: RoundPriors,
  attribution: AttributionParams,
  ledger: LeakLedger = EMPTY_LEDGER,
  withMaxLift = true,
): { gap: number; trueMaxLift: number; ruledOut: number } {
  const d = decidePlan(input);
  const g = chooseRelease(input, d, priors, ledger, { attribution });
  const claimed = claimedPosteriors(input, d, priors, ledger, { attribution });
  const lift = attribution.liftDirection === "both" ? liftOf : increaseLiftOf;
  let gap = 0;
  let trueMaxLift = 0;
  let ruledOut = 0;
  for (const m of input.members) {
    const truth = trueReleasePosteriors(
      input,
      priors,
      m.id,
      g.release,
      (w) => chooseRelease(w, decidePlan(w), priors, ledger, { attribution }).release,
      withMaxLift,
    );
    ruledOut += truth.ruledOutByView;
    for (const row of claimed.filter((c) => c.attacker === m.id)) {
      const t = truth.posteriors.get(`${row.target}|${predKey(row.predicate)}`)!;
      gap = Math.max(gap, Math.abs(t - row.posterior));
      trueMaxLift = Math.max(trueMaxLift, lift(row.prior, t));
    }
  }
  return { gap, trueMaxLift, ruledOut };
}

describe("public view selection is sound", () => {
  it.each([
    ["both, ln 2", PUBLIC_BOTH],
    ["increase, ln 2", PUBLIC_INC],
    // Looser bounds release far more, so the property is also checked on
    // many informative releases, not mostly on `none`.
    ["both, ln 16", { ...PUBLIC_BOTH, liftMax: Math.log(16) }],
    ["increase, ln 16", { ...PUBLIC_INC, liftMax: Math.log(16) }],
  ])("under %s: the attacker's true posterior given (view, content) is the one the lift used", (name, attribution) => {
    let informative = 0;
    let ruledOut = 0;
    const cases = [
      ...Array.from({ length: 24 }, (_, i) => genCase(41_000 + i, 3, 3)),
      ...Array.from({ length: 6 }, (_, i) => genCase(42_000 + i, 4, 2)),
      // Larger budget-only groups, where informative releases are more common.
      ...Array.from({ length: 8 }, (_, i) => genBudgetCase(42_500 + i, 4, 3)),
      ...Array.from({ length: 4 }, (_, i) => genBudgetCase(42_800 + i, 5, 2)),
    ];
    cases.forEach(({ input, priors }, i) => {
      const g = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution });
      if (g.release.view !== "none") informative += 1;
      const s = soundnessGap(input, priors, attribution);
      ruledOut += s.ruledOut;
      try {
        expect(s.gap).toBeLessThan(1e-9);
        // So what an attacker really learns is within the bound the gate checked.
        expect(s.trueMaxLift).toBeLessThanOrEqual(attribution.liftMax + 1e-9);
        expect(s.trueMaxLift).toBeLessThanOrEqual(g.release.maxLift + 1e-9);
      } catch (e) {
        throw new Error(`case ${i}: ${(e as Error).message}`);
      }
    });
    // Not vacuous under "increase": plans are released and the view choice
    // rules worlds out. Under "both", public selection releases `none` in
    // almost every round (a posterior of 0 is infinite lift), so there the
    // check mostly covers `none`.
    if (name.startsWith("increase")) {
      expect(ruledOut).toBeGreaterThan(0);
      expect(informative).toBeGreaterThan(2);
    }
  });

  it("stays sound with a non-empty ledger (the ledger is public under public selection)", () => {
    for (let i = 0; i < 12; i += 1) {
      const { input, priors } = genCase(43_000 + i, 3, 3);
      const ledger: LeakLedger = Object.fromEntries(
        input.members.map((m, k) => [m.id, { halal: (k % 3) * 0.6, budget: ((k + 1) % 3) * 0.6 }]),
      );
      const s = soundnessGap(input, priors, PUBLIC_INC, ledger);
      expect(s.gap).toBeLessThan(1e-9);
    }
  });
});

describe("the same test has teeth: actual view selection fails it", () => {
  it.each([
    ["both", ACTUAL_BOTH],
    ["increase", ACTUAL_INC],
  ])("under actual/%s some rounds' true posterior differs from the one the lift used", (_name, attribution) => {
    let unsound = 0;
    let overBound = 0;
    for (let i = 0; i < 30; i += 1) {
      const { input, priors } = genCase(41_000 + i, 3, 3);
      // View and payload only: the leak measured here is the view choice, not maxLift.
      const s = soundnessGap(input, priors, attribution, EMPTY_LEDGER, false);
      if (s.gap > 1e-6) unsound += 1;
      if (s.trueMaxLift > attribution.liftMax + 1e-9) overBound += 1;
    }
    expect(unsound).toBeGreaterThan(0);
    expect(overBound).toBeGreaterThan(0);
  });

  it("documented counterexample: a trio where `none` under actual selection tells a member another is priced out", () => {
    // m0 and m1 can afford everything; m2 is priced out of the 5000 option. Everyone votes in on both.
    // Under actual selection the gate releases `none` (any plan would show someone is priced out),
    // but in the world where nobody is priced out it would have released a plan. So `none` itself
    // tells m0 that m1 or m2 is priced out: the gate claimed lift 0.
    const members = ["m0", "m1", "m2"].map((id) => ({
      id,
      constraints: {
        halalRequired: false,
        budgetLimitCents: id === "m2" ? 2000 : null,
        budgetComfortCents: null,
        travelComfortMin: 30,
        weekdayLateOk: true,
        priorityFactor: null,
      },
      debt: 0,
      consecutiveExclusions: 0,
    }));
    const options = [
      { id: "a", pricePerHeadCents: 5000, halalOk: true, endsLateOnWeekday: false },
      { id: "b", pricePerHeadCents: 1000, halalOk: true, endsLateOnWeekday: false },
    ];
    const input: PlanRoundInput = {
      members,
      options,
      votes: { a: { m0: "in", m1: "in", m2: "in" }, b: { m0: "in", m1: "in", m2: "in" } },
      travelMin: { a: { m0: 0, m1: 0, m2: 0 }, b: { m0: 0, m1: 0, m2: 0 } },
    };
    const priors: RoundPriors = Object.fromEntries(members.map((m) => [m.id, { halalRequired: 0, budgetTiers: [0.7, 0.3, 0] }]));
    const actual = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution: ACTUAL_BOTH });
    expect(actual.release).toMatchObject({ view: "none", maxLift: 0 });
    const s = soundnessGap(input, priors, ACTUAL_BOTH, EMPTY_LEDGER, false);
    expect(s.trueMaxLift).toBeGreaterThan(ACTUAL_BOTH.liftMax);
    // Public selection on the same round: whatever it releases, what it reveals is what it charged.
    const pub = soundnessGap(input, priors, PUBLIC_BOTH);
    expect(pub.gap).toBeLessThan(1e-9);
    expect(pub.trueMaxLift).toBeLessThanOrEqual(PUBLIC_BOTH.liftMax + 1e-9);
  });
});

describe("no plan (insufficient_options)", () => {
  /** m1 and m2 are priced out of both options, so no option has a majority. */
  function noPlanTrio(): PlanRoundInput {
    const members = ["m0", "m1", "m2"].map((id) => ({
      id,
      constraints: {
        halalRequired: false,
        budgetLimitCents: id === "m0" ? null : 1000,
        budgetComfortCents: null,
        travelComfortMin: 30,
        weekdayLateOk: true,
        priorityFactor: null,
      },
      debt: 0,
      consecutiveExclusions: 0,
    }));
    const options = [
      { id: "a", pricePerHeadCents: 5000, halalOk: true, endsLateOnWeekday: false },
      { id: "b", pricePerHeadCents: 4000, halalOk: true, endsLateOnWeekday: false },
    ];
    return {
      members,
      options,
      votes: { a: { m0: "in", m1: "in" }, b: { m2: "in" } },
      travelMin: { a: { m0: 0, m1: 0, m2: 0 }, b: { m0: 0, m1: 0, m2: 0 } },
    };
  }

  it("saying 'no option works' in a trio tells the unconstrained member both others are priced out", () => {
    const input = noPlanTrio();
    const d = decidePlan(input);
    expect(d.mode).toBe("insufficient_options");
    const priors = defaultRoundPriors(input);
    for (const attribution of [ACTUAL_INC, PUBLIC_INC]) {
      const g = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution });
      // Every view of "no plan" is the same statement, and it is certain for m0.
      expect(g.privateDiagnostics.evaluations[0]!.maxLift).toBe(Number.POSITIVE_INFINITY);
      expect(g.release.view).toBe("none");
    }
  });

  it("under public selection, a no-plan round releases `none`, and that `none` is bounded and honest", () => {
    const input = noPlanTrio();
    const d = decidePlan(input);
    const priors = defaultRoundPriors(input);
    const g = chooseRelease(input, d, priors, EMPTY_LEDGER, { attribution: PUBLIC_INC });
    expect(g.release.payload).toEqual({ view: "none" });
    expect(g.release.maxLift).toBeLessThanOrEqual(PUBLIC_INC.liftMax);
    // `none` is the same payload whether or not a plan exists, so the copy shown for it
    // must not say "no option works": it must be true in both cases.
    const s = soundnessGap(input, priors, PUBLIC_INC);
    expect(s.gap).toBeLessThan(1e-9);
    expect(s.trueMaxLift).toBeLessThanOrEqual(PUBLIC_INC.liftMax + 1e-9);
  });
});

describe("public view selection: structure", () => {
  const ROUNDS = 80;
  const each = (seed: number, check: (input: PlanRoundInput, priors: RoundPriors) => void) => {
    for (let i = 0; i < ROUNDS; i += 1) {
      const r = rng(seed + i);
      const input = genRound(r);
      const priors = genPriors(r, input);
      try {
        check(input, priors);
      } catch (e) {
        throw new Error(`round seed=${seed + i}: ${(e as Error).message}`);
      }
    }
  };

  it("every released view, `none` included, is within liftMax; skipped allowed views failed", () => {
    const seen = new Set<string>();
    each(44_000, (input, priors) => {
      for (const attribution of [PUBLIC_BOTH, PUBLIC_INC]) {
        const g = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution });
        seen.add(g.release.view);
        expect(g.release.maxLift).toBeLessThanOrEqual(attribution.liftMax);
        expect(g.privateDiagnostics.viewSelection).toBe("public");
        const evs = g.privateDiagnostics.evaluations;
        const released = evs.find((e) => e.view === g.release.view)!;
        expect(released.passesLift && released.passesBudget).toBe(true);
        expect(released.withdrawn).toBeUndefined();
        // Walking down from full: each evaluated view failed, until one passed;
        // if that one was withdrawn, the release is `none`.
        let k = 0;
        while (k < 4 && evs[k]!.maxLift !== null && !(evs[k]!.passesLift && evs[k]!.passesBudget)) k += 1;
        if (g.release.view !== "none") expect(RELEASE_VIEWS[k]).toBe(g.release.view);
        else if (k < 4 && evs[k]!.maxLift !== null) expect(evs[k]!.withdrawn).toBe(true);
        for (let x = k + 1; x < 4; x += 1) expect(evs[x]!.maxLift).toBeNull();
      }
    });
    expect(seen.has("none")).toBe(true);
    expect(seen.has("full")).toBe(true);
  });

  it("is deterministic and independent of member and option order", () => {
    each(45_000, (input, priors) => {
      const r = rng(1);
      const g = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution: PUBLIC_INC });
      const again = { ...input, members: shuffled(input.members, r), options: shuffled(input.options, r) };
      expect(chooseRelease(again, decidePlan(again), priors, EMPTY_LEDGER, { attribution: PUBLIC_INC })).toEqual(g);
    });
  });

  it("the first evaluated view's lift is the plain content lift (nothing finer was refused)", () => {
    // At the top of the ladder no world has been released yet, so the
    // conditioned posterior for the attacker's real record is the plain one.
    // Over all records it can only be larger, never smaller.
    each(46_000, (input, priors) => {
      const g = chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, { attribution: PUBLIC_BOTH });
      if (g.privateDiagnostics.method !== "exact") return;
      const full = g.privateDiagnostics.evaluations[0]!;
      const plain = bruteForceMaxLift(input, priors, "full", "both");
      if (plain === Number.POSITIVE_INFINITY) expect(full.maxLift).toBe(Number.POSITIVE_INFINITY);
      else expect(full.maxLift!).toBeGreaterThanOrEqual(plain - 1e-9);
    });
  });

  it("the ledger never exceeds leakBudget over a sequence of public releases", () => {
    for (let group = 0; group < 15; group += 1) {
      const r = rng(47_000 + group);
      const base = genRound(r, 4, 3);
      let ledger: LeakLedger = EMPTY_LEDGER;
      for (let round = 0; round < 6; round += 1) {
        const fresh = genRound(r, 4, 3);
        const input = { ...fresh, members: base.members, votes: {}, travelMin: Object.fromEntries(fresh.options.map((o) => [o.id, Object.fromEntries(base.members.map((m) => [m.id, r.between(0, 40)]))])) };
        const g = chooseRelease(input, decidePlan(input), genPriors(r, input), ledger, { attribution: PUBLIC_INC });
        ledger = g.privateDiagnostics.nextLedger;
        for (const entry of Object.values(ledger)) {
          expect(entry.halal).toBeLessThanOrEqual(PUBLIC_INC.leakBudget + 1e-12);
          expect(entry.budget).toBeLessThanOrEqual(PUBLIC_INC.leakBudget + 1e-12);
        }
      }
    }
  });

  it("rejects an unknown viewSelection", () => {
    const { input, priors } = genCase(48_000, 3, 2);
    expect(() =>
      chooseRelease(input, decidePlan(input), priors, EMPTY_LEDGER, {
        attribution: cfg({ viewSelection: "secret" as unknown as "public" }),
      }),
    ).toThrow(/viewSelection/);
  });
});
