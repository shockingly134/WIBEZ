import { describe, it, expect } from "vitest";
import {
  wibezScore, applyOutcome, wibezBand, groupReliability, streaks,
  WIBEZ_BASELINE, WIBEZ_MAX, WIBEZ_MIN,
} from "../wibez";

const counts = (a = 0, n = 0, c = 0) =>
  ({ attended_count: a, no_show_count: n, conduct_flags: c });

describe("wibezScore", () => {
  it("starts a new member at the baseline, not at zero", () => {
    expect(wibezScore(counts())).toBe(WIBEZ_BASELINE);
  });

  it("rewards showing up", () => {
    expect(wibezScore(counts(5))).toBe(75);
  });

  it("punishes a no-show four times harder than one attendance earns", () => {
    const earned = wibezScore(counts(1)) - WIBEZ_BASELINE;
    const lost = WIBEZ_BASELINE - wibezScore(counts(0, 1));
    expect(lost).toBe(earned * 4);
  });

  it("counts an upheld conduct flag against the score", () => {
    expect(wibezScore(counts(0, 0, 2))).toBe(40);
  });

  it("clamps to 0 and 100 rather than running away", () => {
    expect(wibezScore(counts(100))).toBe(WIBEZ_MAX);
    expect(wibezScore(counts(0, 100))).toBe(WIBEZ_MIN);
  });

  it("nets attendance against no-shows", () => {
    expect(wibezScore(counts(8, 1))).toBe(72);
  });
});

describe("applyOutcome", () => {
  it("counts an attendance", () => {
    expect(applyOutcome(counts(), "attended").attended_count).toBe(1);
  });

  it("counts a no-show", () => {
    expect(applyOutcome(counts(), "no_show").no_show_count).toBe(1);
  });

  it("leaves an excused absence costing nothing and earning nothing", () => {
    const before = counts(3, 1);
    expect(applyOutcome(before, "excused")).toEqual(before);
    expect(wibezScore(applyOutcome(before, "excused"))).toBe(wibezScore(before));
  });

  it("does not mutate the tally it was given", () => {
    const before = counts(1);
    applyOutcome(before, "no_show");
    expect(before).toEqual(counts(1));
  });
});

describe("wibezBand", () => {
  it("maps a score onto words a member can act on", () => {
    expect(wibezBand(95)).toBe("excellent");
    expect(wibezBand(85)).toBe("excellent");
    expect(wibezBand(84)).toBe("good");
    expect(wibezBand(60)).toBe("good");
    expect(wibezBand(59)).toBe("fair");
    expect(wibezBand(40)).toBe("fair");
    expect(wibezBand(39)).toBe("poor");
  });

  it("puts a brand-new member in the good band", () => {
    expect(wibezBand(WIBEZ_BASELINE)).toBe("good");
  });
});

describe("groupReliability", () => {
  it("takes the median, so one flaky member cannot sink a solid group", () => {
    expect(groupReliability([90, 88, 20, 92, 91])).toBe(90);
  });

  it("averages the middle pair for an even membership", () => {
    expect(groupReliability([40, 60, 80, 100])).toBe(70);
  });

  it("treats an unscored group as new, not as bad", () => {
    expect(groupReliability([])).toBe(WIBEZ_BASELINE);
  });
});

describe("streaks", () => {
  it("counts a clean run", () => {
    expect(streaks(["attended", "attended", "attended"])).toEqual({ current: 3, best: 3 });
  });

  it("a no-show breaks the run but not the best", () => {
    expect(streaks(["attended", "attended", "no_show", "attended"]))
      .toEqual({ current: 1, best: 2 });
  });

  it("an excused absence carries the run without extending it", () => {
    // Telling the group in time is the behaviour we want. Breaking the streak
    // for it would teach people to say nothing instead.
    expect(streaks(["attended", "excused", "attended"])).toEqual({ current: 2, best: 2 });
  });

  it("is zero for someone who has been to nothing", () => {
    expect(streaks([])).toEqual({ current: 0, best: 0 });
  });

  it("is zero after a no-show at the end", () => {
    expect(streaks(["attended", "attended", "no_show"])).toEqual({ current: 0, best: 2 });
  });
});
