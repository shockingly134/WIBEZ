import { describe, it, expect } from "vitest";
import {
  QUIZ, QUIZ_VERSION, TRAITS, MIN_GROUP_SIZE, MATCH_WEIGHTS,
  scoreQuiz, quizComplete, compatibility, blockedBetween, formGroups,
  suggestGroupName, explainMatch, type Candidate, type Traits,
} from "../matching";

const traits = (over: Partial<Traits> = {}): Traits => ({
  outgoing: 0.5, planner: 0.5, active: 0.5, adventurous: 0.5,
  spontaneity: 0.5, groupSize: 0.5, ...over,
});

let seq = 0;
const person = (over: Partial<Candidate> = {}): Candidate => ({
  user_id: `u${seq++}`,
  activity_types: ["badminton"],
  availability: ["sat-evening"],
  neighbourhood: "Tampines",
  traits: traits(),
  blocked: [],
  joined_at: "2026-08-01T00:00:00Z",
  ...over,
});

describe("the quiz", () => {
  it("weights sum to 1", () => {
    expect(Object.values(MATCH_WEIGHTS).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });

  it("is short enough that people finish it", () => {
    expect(QUIZ.length).toBeLessThanOrEqual(12);
  });

  it("covers every trait it claims to measure", () => {
    const covered = new Set(QUIZ.map((q) => q.trait));
    expect([...TRAITS].every((t) => covered.has(t))).toBe(true);
  });

  it("maps the extremes of the scale to 0 and 1", () => {
    const low = scoreQuiz(Object.fromEntries(QUIZ.map((q) => [q.id, 0])));
    const high = scoreQuiz(Object.fromEntries(QUIZ.map((q) => [q.id, 4])));
    expect(low.outgoing).toBe(0);
    expect(high.outgoing).toBe(1);
  });

  it("averages the questions that share a trait", () => {
    const answers = Object.fromEntries(QUIZ.map((q) => [q.id, 2]));
    const scored = scoreQuiz(answers);
    for (const t of TRAITS) expect(scored[t]).toBeCloseTo(0.5, 10);
  });

  it("puts an unanswered trait in the middle rather than at an extreme", () => {
    // Half-finishing should not read as a strong personality.
    expect(scoreQuiz({}).adventurous).toBe(0.5);
  });

  it("clamps an out-of-range answer instead of trusting it", () => {
    const wild = scoreQuiz(Object.fromEntries(QUIZ.map((q) => [q.id, 99])));
    for (const t of TRAITS) expect(wild[t]).toBeLessThanOrEqual(1);
  });

  it("knows when it has been finished", () => {
    expect(quizComplete({})).toBe(false);
    expect(quizComplete(Object.fromEntries(QUIZ.map((q) => [q.id, 2])))).toBe(true);
    const allButOne = Object.fromEntries(QUIZ.slice(1).map((q) => [q.id, 2]));
    expect(quizComplete(allButOne)).toBe(false);
  });

  it("is versioned, so answers can be re-scored later", () => {
    expect(QUIZ_VERSION).toBeGreaterThanOrEqual(1);
  });
});

describe("compatibility", () => {
  it("is highest for two people who want the same thing at the same time", () => {
    const a = person();
    const b = person();
    expect(compatibility(a, b)).toBeCloseTo(1, 5);
  });

  it("is symmetric", () => {
    const a = person({ activity_types: ["badminton", "bowling"], traits: traits({ active: 0.9 }) });
    const b = person({ activity_types: ["bowling"], neighbourhood: "Bedok" });
    expect(compatibility(a, b)).toBeCloseTo(compatibility(b, a), 10);
  });

  it("falls when there is no shared activity", () => {
    const a = person({ activity_types: ["badminton"] });
    const b = person({ activity_types: ["kayaking"] });
    expect(compatibility(a, b)).toBeLessThan(compatibility(a, person()));
  });

  it("falls when nobody is free at the same time", () => {
    const a = person({ availability: ["sat-evening"] });
    const b = person({ availability: ["tue-morning"] });
    expect(compatibility(a, b)).toBeLessThan(compatibility(a, person()));
  });

  it("treats a different neighbourhood as a nudge, not a wall", () => {
    // Singapore is small enough that across-island is a mild cost.
    const same = compatibility(person(), person());
    const apart = compatibility(person(), person({ neighbourhood: "Woodlands" }));
    expect(apart).toBeLessThan(same);
    expect(apart).toBeGreaterThan(same - MATCH_WEIGHTS.neighbourhood - 0.001);
  });

  it("scores similar people above opposite ones", () => {
    const quiet = person({ traits: traits({ outgoing: 0.1 }) });
    const alsoQuiet = person({ traits: traits({ outgoing: 0.2 }) });
    const loud = person({ traits: traits({ outgoing: 0.95 }) });
    expect(compatibility(quiet, alsoQuiet)).toBeGreaterThan(compatibility(quiet, loud));
  });

  it("handles someone who listed nothing without dividing by zero", () => {
    const blank = person({ activity_types: [], availability: [] });
    const score = compatibility(blank, person());
    expect(Number.isFinite(score)).toBe(true);
    expect(score).toBeGreaterThanOrEqual(0);
  });
});

describe("blocks", () => {
  it("are symmetric, whichever way round they were made", () => {
    const a = person({ user_id: "a" });
    const b = person({ user_id: "b", blocked: ["a"] });
    expect(blockedBetween(a, b)).toBe(true);
    expect(blockedBetween(b, a)).toBe(true);
  });

  it("never put two blocked people in the same group", () => {
    const pool = [
      person({ user_id: "a", blocked: ["b"] }),
      person({ user_id: "b" }),
      person({ user_id: "c" }),
      person({ user_id: "d" }),
      person({ user_id: "e" }),
      person({ user_id: "f" }),
    ];
    for (const g of formGroups(pool).groups) {
      expect(g.members.includes("a") && g.members.includes("b")).toBe(false);
    }
  });
});

describe("forming groups", () => {
  const poolOf = (n: number, over: (i: number) => Partial<Candidate> = () => ({})) =>
    Array.from({ length: n }, (_, i) => person({ user_id: `p${i}`, ...over(i) }));

  it("never forms a group below the minimum", () => {
    // Two strangers meeting is a different product with different risks.
    const { groups, unmatched } = formGroups(poolOf(3));
    expect(groups).toHaveLength(0);
    expect(unmatched).toHaveLength(3);
  });

  it("forms one group once there are enough people", () => {
    const { groups, unmatched } = formGroups(poolOf(4));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members).toHaveLength(4);
    expect(unmatched).toHaveLength(0);
  });

  it("caps a group rather than absorbing everyone", () => {
    const { groups } = formGroups(poolOf(12));
    for (const g of groups) expect(g.members.length).toBeLessThanOrEqual(6);
  });

  it("leaves the remainder in the pool rather than forming a short group", () => {
    const { groups, unmatched } = formGroups(poolOf(9), { maxSize: 4 });
    expect(groups).toHaveLength(2);
    expect(unmatched).toHaveLength(1);
  });

  it("puts nobody in two groups", () => {
    const { groups } = formGroups(poolOf(16));
    const all = groups.flatMap((g) => g.members);
    expect(new Set(all).size).toBe(all.length);
  });

  it("seeds on wait time, so nobody starves", () => {
    // The person who has waited longest is in the first group formed, even
    // though they are the worst fit for everyone.
    const odd = person({
      user_id: "odd", joined_at: "2026-01-01T00:00:00Z",
      activity_types: ["underwater hockey"], availability: ["wed-morning"],
      neighbourhood: "Woodlands", traits: traits({ outgoing: 0 }),
    });
    const rest = poolOf(5, () => ({ joined_at: "2026-08-01T00:00:00Z" }));
    const { groups } = formGroups([...rest, odd]);
    expect(groups[0]!.members).toContain("odd");
  });

  it("reports the activities the whole group shares", () => {
    const pool = [
      person({ user_id: "a", activity_types: ["badminton", "bowling"] }),
      person({ user_id: "b", activity_types: ["badminton", "karaoke"] }),
      person({ user_id: "c", activity_types: ["badminton", "dining"] }),
      person({ user_id: "d", activity_types: ["badminton"] }),
    ];
    expect(formGroups(pool).groups[0]!.shared_activities).toEqual(["badminton"]);
  });

  it("reports a score that reflects how well the group fits", () => {
    const tight = formGroups(poolOf(4)).groups[0]!;
    const loose = formGroups([
      person({ user_id: "w", activity_types: ["a"], availability: ["mon"], neighbourhood: "X" }),
      person({ user_id: "x", activity_types: ["b"], availability: ["tue"], neighbourhood: "Y" }),
      person({ user_id: "y", activity_types: ["c"], availability: ["wed"], neighbourhood: "Z" }),
      person({ user_id: "z", activity_types: ["d"], availability: ["thu"], neighbourhood: "W" }),
    ]).groups[0]!;
    expect(tight.score).toBeGreaterThan(loose.score);
  });

  it("refuses to force a group together below a score floor", () => {
    const incompatible = [
      person({ user_id: "w", activity_types: ["a"], availability: ["mon"], neighbourhood: "X" }),
      person({ user_id: "x", activity_types: ["b"], availability: ["tue"], neighbourhood: "Y" }),
      person({ user_id: "y", activity_types: ["c"], availability: ["wed"], neighbourhood: "Z" }),
      person({ user_id: "z", activity_types: ["d"], availability: ["thu"], neighbourhood: "W" }),
    ];
    expect(formGroups(incompatible, { minScore: 0.6 }).groups).toHaveLength(0);
  });

  it("is deterministic for the same pool", () => {
    const pool = poolOf(10, (i) => ({ joined_at: `2026-08-0${(i % 9) + 1}T00:00:00Z` }));
    expect(formGroups(pool)).toEqual(formGroups(pool));
  });

  it("does not mutate the pool it was given", () => {
    const pool = poolOf(6);
    const before = JSON.stringify(pool);
    formGroups(pool);
    expect(JSON.stringify(pool)).toBe(before);
  });

  it("keeps the minimum at four", () => {
    expect(MIN_GROUP_SIZE).toBe(4);
  });
});

describe("naming a new group", () => {
  it("uses the shared activity and the neighbourhood", () => {
    expect(suggestGroupName(["badminton"], "Tampines")).toBe("Tampines badminton");
  });

  it("falls back sensibly when one is missing", () => {
    expect(suggestGroupName(["bowling"], null)).toBe("The bowling group");
    expect(suggestGroupName([], "Bedok")).toBe("Bedok crew");
    expect(suggestGroupName([], null)).toBe("Your new group");
  });
});

describe("explaining a match", () => {
  it("names the activity everyone chose", () => {
    const group = [
      person({ activity_types: ["badminton", "bowling"] }),
      person({ activity_types: ["badminton", "karaoke"] }),
      person({ activity_types: ["badminton"] }),
      person({ activity_types: ["badminton", "dining"] }),
    ];
    expect(explainMatch(group).some((r) => r.includes("badminton"))).toBe(true);
  });

  it("names the time everyone is free", () => {
    const group = Array.from({ length: 4 }, () =>
      person({ availability: ["sat-evening"] }));
    expect(explainMatch(group).some((r) => r.includes("sat evening"))).toBe(true);
  });

  it("names the neighbourhood only when it is shared", () => {
    const same = Array.from({ length: 4 }, () => person({ neighbourhood: "Bedok" }));
    expect(explainMatch(same).some((r) => r.includes("Bedok"))).toBe(true);

    const mixed = [
      person({ neighbourhood: "Bedok" }), person({ neighbourhood: "Jurong East" }),
      person({ neighbourhood: "Punggol" }), person({ neighbourhood: "Bishan" }),
    ];
    expect(explainMatch(mixed).some((r) => r.includes("Bedok"))).toBe(false);
  });

  it("only mentions a trait the group actually clusters on", () => {
    const loud = Array.from({ length: 4 }, () =>
      person({ traits: traits({ outgoing: 0.9 }), activity_types: [], availability: [],
               neighbourhood: null }));
    expect(explainMatch(loud).some((r) => r.includes("loud"))).toBe(true);

    const split = [
      person({ traits: traits({ outgoing: 0.05 }) }),
      person({ traits: traits({ outgoing: 0.95 }) }),
      person({ traits: traits({ outgoing: 0.5 }) }),
      person({ traits: traits({ outgoing: 0.5 }) }),
    ];
    expect(explainMatch(split).some((r) => r.includes("loud") || r.includes("quieter")))
      .toBe(false);
  });

  it("says nothing rather than something empty for one person", () => {
    expect(explainMatch([person()])).toEqual([]);
  });

  it("keeps it to three reasons", () => {
    const group = Array.from({ length: 4 }, () =>
      person({ traits: traits({ outgoing: 0.9, active: 0.9, spontaneity: 0.9 }) }));
    expect(explainMatch(group).length).toBeLessThanOrEqual(3);
  });
});

describe("the expanded quiz", () => {
  it("covers group size and spontaneity, which the first pass could not tell apart", () => {
    const covered = new Set(QUIZ.map((q) => q.trait));
    expect(covered.has("spontaneity")).toBe(true);
    expect(covered.has("groupSize")).toBe(true);
  });

  it("asks more than once about the traits that carry weight", () => {
    const counts = QUIZ.reduce<Record<string, number>>((acc, q) => {
      acc[q.trait] = (acc[q.trait] ?? 0) + 1;
      return acc;
    }, {});
    // One careless answer should not define a trait outright.
    expect(Object.values(counts).filter((n) => n > 1).length).toBeGreaterThanOrEqual(4);
  });

  it("stays short enough to finish in a sitting", () => {
    expect(QUIZ.length).toBeLessThanOrEqual(12);
  });
});
