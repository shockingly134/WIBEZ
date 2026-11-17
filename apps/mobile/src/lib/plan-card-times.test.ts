import { beforeEach, describe, expect, it } from "vitest";
import {
  FEWER_TIMES_LABEL, VISIBLE_TIMES, forgetOpenedTimes, hiddenTimeCount, isTimeShown, moreTimesLabel, optionCounts, rememberTimes,
  startsExpanded, timesOpened, togglePref,
} from "./plan-card";

describe("long lists of times on a plan card", () => {
  it("shows the first three and counts the rest", () => {
    expect(VISIBLE_TIMES).toBe(3);
    expect([0, 1, 2, 3, 4, 5].map(hiddenTimeCount)).toEqual([0, 0, 0, 0, 1, 2]);
    expect([0, 1, 2, 3, 4].map((i) => isTimeShown(i, false))).toEqual([true, true, true, false, false]);
    expect([0, 1, 2, 3, 4].map((i) => isTimeShown(i, true))).toEqual([true, true, true, true, true]);
  });

  it("words the control", () => {
    expect(moreTimesLabel(2)).toBe("2 more times");
    expect(moreTimesLabel(1)).toBe("1 more time");
    expect(FEWER_TIMES_LABEL).toBe("Show fewer times");
  });

  it("starts expanded only when one of the member's own picks is hidden", () => {
    expect(startsExpanded(5, [], null)).toBe(false);
    expect(startsExpanded(5, [0, 2], null)).toBe(false);
    expect(startsExpanded(5, [4], null)).toBe(true);
    expect(startsExpanded(5, [1, 3], null)).toBe(true);
    expect(startsExpanded(5, [9], null)).toBe(false); // an index with no time behind it
  });

  it("starts expanded when the settled time is hidden, and never with three or fewer times", () => {
    expect(startsExpanded(5, [], 4)).toBe(true);
    expect(startsExpanded(5, [], 1)).toBe(false);
    expect(startsExpanded(3, [2], 2)).toBe(false);
    expect(startsExpanded(1, [0], 0)).toBe(false);
  });

  it("counts and selects hidden times exactly like visible ones", () => {
    const votes = [
      { user_id: "a", display_name: "A", avatar_url: null, vote: "in" as const, window_prefs: [4, 0], voted_at: "2026-11-01T00:00:00.000Z", current_member: true },
      { user_id: "b", display_name: "B", avatar_url: null, vote: "maybe" as const, window_prefs: [4], voted_at: "2026-11-01T00:00:00.000Z", current_member: true },
      { user_id: "c", display_name: "C", avatar_url: null, vote: "out" as const, window_prefs: [4], voted_at: "2026-11-01T00:00:00.000Z", current_member: true },
    ];
    expect(optionCounts(votes, 5)).toEqual([1, 0, 0, 0, 2]);
    expect(togglePref([0], 4)).toEqual([0, 4]);
    expect(togglePref([0, 4], 0)).toEqual([4]);
  });

  describe("remembering which cards were opened", () => {
    beforeEach(() => forgetOpenedTimes());
    it("keeps a card open across scrolling and forgets it when the screen is left", () => {
      expect(timesOpened("p1")).toBe(false);
      rememberTimes("p1", true);
      rememberTimes("p2", true);
      expect(timesOpened("p1")).toBe(true);
      rememberTimes("p1", false);
      expect(timesOpened("p1")).toBe(false);
      expect(timesOpened("p2")).toBe(true);
      forgetOpenedTimes();
      expect(timesOpened("p2")).toBe(false);
    });
  });
});
