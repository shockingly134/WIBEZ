import { describe, it, expect } from "vitest";
import {
  decidePlan,
  SOFT_FACTORS,
  type CandidateOption,
  type MemberInput,
  type PlanDecision,
  type PlanRoundInput,
  type SoftFactor,
  type Vote,
} from "..";

/**
 * Property-style invariants over generated rounds.
 *
 * A hand-rolled seeded generator rather than a property-testing dependency,
 * as in split.test.ts: reproducible from the seed when a case fails.
 */
function rng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state;
  };
  return {
    /** [0, max) */
    int: (max: number) => next() % max,
    /** [lo, hi] */
    between: (lo: number, hi: number) => lo + (next() % (hi - lo + 1)),
    /** [0, 1) */
    float: () => next() / 4_294_967_296,
    chance: (p: number) => next() / 4_294_967_296 < p,
    pick: <T>(xs: readonly T[]): T => xs[next() % xs.length]!,
  };
}
type Rng = ReturnType<typeof rng>;

const ROUNDS = 600;
const VOTES: readonly Vote[] = ["in", "maybe", "out"];
const PRIORITIES: readonly (SoftFactor | null)[] = [null, null, ...SOFT_FACTORS];

function genRound(r: Rng): PlanRoundInput {
  const n = r.between(2, 8);
  const k = r.between(1, 5);
  const members: MemberInput[] = Array.from({ length: n }, (_, i) => {
    const limit = r.chance(0.3) ? null : r.between(10, 80) * 100;
    const comfort = r.chance(0.3) ? null : r.between(0, limit === null ? 80 : limit / 100) * 100;
    return {
      id: `m${String(i).padStart(2, "0")}`,
      constraints: {
        halalRequired: r.chance(0.2),
        budgetLimitCents: limit,
        budgetComfortCents: comfort,
        travelComfortMin: r.between(10, 60),
        weekdayLateOk: r.chance(0.5),
        priorityFactor: r.pick(PRIORITIES),
      },
      debt: r.pick([0, 0, 0.2, 0.5, 1, r.float() * 2]),
      consecutiveExclusions: r.between(0, 4),
    };
  });
  const options: CandidateOption[] = Array.from({ length: k }, (_, j) => ({
    id: `o${j}`,
    pricePerHeadCents: r.between(0, 90) * 100,
    halalOk: r.chance(0.7),
    endsLateOnWeekday: r.chance(0.3),
  }));
  const votes: Record<string, Record<string, Vote>> = {};
  const travelMin: Record<string, Record<string, number>> = {};
  const available: Record<string, Record<string, boolean>> = {};
  const workload: Record<string, Record<string, number>> = {};
  for (const o of options) {
    votes[o.id] = {};
    travelMin[o.id] = {};
    available[o.id] = {};
    workload[o.id] = {};
    for (const m of members) {
      if (r.chance(0.6)) votes[o.id]![m.id] = r.pick(VOTES);
      travelMin[o.id]![m.id] = r.between(0, 90);
      if (r.chance(0.3)) available[o.id]![m.id] = r.chance(0.5);
      if (r.chance(0.3)) workload[o.id]![m.id] = r.float();
    }
  }
  return { members, options, votes, travelMin, available, workload };
}

function shuffled<T>(xs: readonly T[], r: Rng): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = r.int(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Run `check` on ROUNDS generated rounds, naming the seed on failure. */
function forAll(
  seed: number,
  check: (input: PlanRoundInput, d: PlanDecision, r: Rng) => void,
  rounds = ROUNDS,
) {
  for (let i = 0; i < rounds; i += 1) {
    const r = rng(seed * 100_003 + i);
    const input = genRound(r);
    const d = decidePlan(input);
    try {
      check(input, d, r);
    } catch (e) {
      throw new Error(`round seed=${seed * 100_003 + i}: ${(e as Error).message}`);
    }
  }
}

const headline = (d: PlanDecision) => ({
  mode: d.mode,
  chosen: d.chosen,
  shortlist: d.shortlist,
  compromiseCost: d.compromiseCost,
});

const optionTrace = (d: PlanDecision, id: string) => d.trace.options.find((o) => o.optionId === id)!;

describe("planning invariants", () => {
  it("(a) no member with a failed hard gate is ever in A(o)", () => {
    forAll(1, (_input, d) => {
      for (const c of d.trace.cells) {
        if (c.gate === 0) {
          expect(c.attendable).toBe(false);
          expect(optionTrace(d, c.optionId).attendable).not.toContain(c.memberId);
        }
      }
    });
  });

  it("(b) an include decision's option is attendable by every member", () => {
    forAll(2, (input, d) => {
      if (d.mode !== "include") return;
      expect(optionTrace(d, d.chosen!).attendable).toHaveLength(input.members.length);
    });
  });

  it("(c) is deterministic", () => {
    forAll(3, (input, d) => {
      expect(decidePlan(structuredClone(input))).toEqual(d);
    });
  });

  it("(d) anonymity: member order does not matter", () => {
    forAll(4, (input, d, r) => {
      const again = decidePlan({ ...input, members: shuffled(input.members, r) });
      expect(headline(again)).toEqual(headline(d));
    });
  });

  it("(e) neutrality: option order does not matter", () => {
    forAll(5, (input, d, r) => {
      const again = decidePlan({ ...input, options: shuffled(input.options, r) });
      expect(headline(again)).toEqual(headline(d));
    });
  });

  it("(f) raising an attendable member's vote never lowers W(o)", () => {
    const up: Partial<Record<Vote, Vote>> = { out: "maybe", maybe: "in" };
    forAll(6, (input, d, r) => {
      const o = r.pick(d.trace.options);
      if (o.attendable.length === 0) return;
      const m = r.pick(o.attendable);
      const current = input.votes[o.optionId]?.[m];
      if (current === undefined || up[current] === undefined) return;
      const votes = { ...input.votes, [o.optionId]: { ...input.votes[o.optionId], [m]: up[current]! } };
      const after = optionTrace(decidePlan({ ...input, votes }), o.optionId);
      expect(after.score).toBeGreaterThanOrEqual(o.score);
    });
  });

  it("(g) raising a price above a member's limit removes them from A(o)", () => {
    forAll(7, (input, d, r) => {
      const o = r.pick(input.options);
      const limited = input.members.filter((m) => m.constraints.budgetLimitCents !== null);
      if (limited.length === 0) return;
      const m = r.pick(limited);
      const price = m.constraints.budgetLimitCents! + r.between(1, 5000);
      const options = input.options.map((x) => (x.id === o.id ? { ...x, pricePerHeadCents: price } : x));
      const after = optionTrace(decidePlan({ ...input, options }), o.id);
      expect(after.attendable).not.toContain(m.id);
      void d;
    });
  });

  it("(h) every score is finite and in [0, 1]; CC is in [0, 1] or null", () => {
    // Plain throw rather than expect(): this runs ~100k times and expect() is slow.
    const unit = (x: number) => {
      if (!Number.isFinite(x) || x < 0 || x > 1) throw new Error(`${x} is not a finite number in [0, 1]`);
    };
    forAll(8, (_input, d) => {
      for (const c of d.trace.cells) {
        unit(c.cell);
        for (const f of SOFT_FACTORS) {
          unit(c.factors[f].value);
          unit(c.factors[f].weight);
          unit(c.factors[f].contribution);
        }
      }
      for (const o of d.trace.options) {
        unit(o.fun);
        unit(o.fit);
        unit(o.score);
      }
      if (d.compromiseCost !== null) unit(d.compromiseCost);
      if (d.trace.drySpell.candidateCompromiseCost !== null) unit(d.trace.drySpell.candidateCompromiseCost);
    });
  });

  /*
   * (i) as first stated — "raising the debt of a member excluded by o_maj never
   * moves include to majority" — is false: the extra weight can make an option
   * the debtor CAN attend the new o_maj, and that option may leave out someone
   * else (worked counterexample in planning.test.ts). The property that holds,
   * and that the debt mechanism is for, is that the debtor is never left out
   * as a result: the decision stays include, or the debtor is in the chosen
   * plan. The one carve-out is the dry-spell guard, which may move the plan to
   * cover a member with a longer exclusion streak; then those protected
   * members must be in it instead.
   */
  it("(i) raising an excluded member's debt never leaves them out of an include round", () => {
    let exercised = 0;
    forAll(9, (input, d, r) => {
      if (d.mode !== "include" || d.trace.majorityBest === null) return;
      const inMaj = new Set(optionTrace(d, d.trace.majorityBest).attendable);
      const excluded = input.members.filter((m) => !inMaj.has(m.id));
      if (excluded.length === 0) return;
      exercised += 1;
      const target = r.pick(excluded);
      const bump = r.pick([0.1, 0.5, 1, 3, r.float() * 5]);
      const members = input.members.map((m) => (m.id === target.id ? { ...m, debt: m.debt + bump } : m));
      const after = decidePlan({ ...input, members });
      if (after.mode === "include") return;
      expect(after.chosen).not.toBeNull();
      const attendees = optionTrace(after, after.chosen!).attendable;
      if (after.trace.drySpell.applied) {
        for (const id of after.trace.drySpell.protectedMembers) expect(attendees).toContain(id);
      } else {
        expect(attendees).toContain(target.id);
      }
    }, ROUNDS * 20);
    // Include-with-someone-excluded-from-o_maj is uncommon in random rounds
    // (about 1 in 60), hence the extra rounds; make sure it was really tested.
    expect(exercised).toBeGreaterThan(100);
  });

  it("(i′) with o_maj unchanged, raising an excluded member's debt keeps include", () => {
    forAll(10, (input, d, r) => {
      if (d.mode !== "include" || d.trace.majorityBest === null) return;
      const inMaj = new Set(optionTrace(d, d.trace.majorityBest).attendable);
      const excluded = input.members.filter((m) => !inMaj.has(m.id));
      if (excluded.length === 0) return;
      const target = r.pick(excluded);
      const members = input.members.map((m) => (m.id === target.id ? { ...m, debt: m.debt + r.float() * 3 } : m));
      const after = decidePlan({ ...input, members });
      if (after.trace.majorityBest !== d.trace.majorityBest) return;
      expect(after.mode).toBe("include");
      expect(after.compromiseCost!).toBeLessThanOrEqual(d.compromiseCost! + 1e-12);
    }, ROUNDS * 20);
  });
});
