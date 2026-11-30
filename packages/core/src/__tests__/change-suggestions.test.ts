import { describe, expect, it } from "vitest";
import { ChangeSuggestionInputSchema, suggestionChanges, suggestionProblem } from "../change-suggestions";

const NOW = Date.parse("2026-12-01T04:00:00Z");
const HOUR = 3_600_000;
const window = { start: "2026-12-06T11:00:00.000Z", end: "2026-12-06T13:00:00.000Z" };
const later = { start: "2026-12-08T11:00:00.000Z", end: "2026-12-08T13:00:00.000Z" };
const startingIn = (ms: number) => ({ start: new Date(NOW + ms).toISOString(), end: new Date(NOW + ms + HOUR).toISOString() });
const plan = (over: Record<string, unknown> = {}) => ({
  status: "quoted", decided_at: "2026-11-30T00:00:00Z", needs_booking: true,
  preferred_windows: [window], selected_window_index: 0, headcount_requested: 4, ...over,
});
type Change = Parameters<typeof suggestionProblem>[0]["change"];
const problem = (change: Change, over: Record<string, unknown> = {}, latestRevision: number | null = 0, needsNewPrice?: boolean) =>
  suggestionProblem({ plan: plan(over), latestRevision, change, now: NOW, needsNewPrice });

describe("change suggestion checks", () => {
  it.each(["draft", "voting", "accepted", "booked", "self_serve", "cancelled", "declined", "expired"])(
    "refuses a plan that is %s", (status) => {
      expect(problem({ headcount: 5 }, { status })).toBe("suggestion_wrong_stage");
    });

  it("needs a confirmed time and a booking", () => {
    expect(problem({ headcount: 5 }, { status: "queued", decided_at: null })).toBe("suggestion_wrong_stage");
    expect(problem({ headcount: 5 }, { needs_booking: false })).toBe("suggestion_wrong_stage");
  });

  it.each(["queued", "under_review", "info_needed", "held", "quoted"])("allows a plan that is %s", (status) => {
    expect(problem({ headcount: 5 }, { status })).toBeNull();
  });

  it("refuses a past time and one under 24 hours away", () => {
    expect(problem({ chosen_window: startingIn(-HOUR) })).toBe("suggestion_time_passed");
    expect(problem({ chosen_window: startingIn(24 * HOUR - 60_000) })).toBe("quote_time_too_soon");
    expect(problem({ chosen_window: startingIn(25 * HOUR) })).toBeNull();
  });

  it("refuses no people", () => {
    expect(problem({ headcount: 0 })).toBe("suggestion_headcount_invalid");
    expect(problem({ headcount: -1 })).toBe("suggestion_headcount_invalid");
    expect(problem({ headcount: 0, note: "nobody" })).toBe("suggestion_headcount_invalid");
  });

  it("refuses nothing at all, and an unchanged time and number with no note", () => {
    expect(problem({})).toBe("suggestion_empty");
    expect(problem({ note: "   " })).toBe("suggestion_empty");
    expect(problem({ chosen_window: window, headcount: 4 })).toBe("suggestion_unchanged");
  });

  it("allows a note on its own, with or without the unchanged details repeated", () => {
    expect(problem({ note: "Can we have a vegetarian option?" })).toBeNull();
    expect(problem({ chosen_window: window, headcount: 4, note: "Parking?" })).toBeNull();
    expect(suggestionChanges(plan(), { chosen_window: window, headcount: 4, note: "Parking?" })).toEqual({});
  });

  it("allows a number-only or time-only change and keeps only what differs", () => {
    expect(problem({ headcount: 6 })).toBeNull();
    expect(problem({ chosen_window: later })).toBeNull();
    expect(suggestionChanges(plan(), { chosen_window: later, headcount: 4 })).toEqual({ chosen_window: later });
    expect(suggestionChanges(plan(), { chosen_window: window, headcount: 6 })).toEqual({ headcount: 6 });
  });

  it("stops a fourth change of time or number, but never a note on its own", () => {
    expect(problem({ headcount: 6 }, {}, 3)).toBe("quote_revision_limit");
    expect(problem({ headcount: 6 }, {}, 2)).toBeNull();
    expect(problem({ headcount: 6 }, {}, null)).toBeNull();
    expect(problem({ note: "Parking?" }, {}, 3)).toBeNull();
  });

  it("applies the limit and the 24 hour rule to a note the admin says needs a new price", () => {
    expect(problem({ note: "Add a cake" }, {}, 3, true)).toBe("quote_revision_limit");
    expect(problem({ note: "Add a cake" }, {}, 2, true)).toBeNull();
    expect(problem({ note: "Add a cake" }, { preferred_windows: [startingIn(2 * HOUR)] }, 0, true)).toBe("quote_time_too_soon");
    expect(problem({ note: "Add a cake" }, { preferred_windows: [startingIn(2 * HOUR)] }, 0, false)).toBeNull();
  });
});

describe("change suggestion input", () => {
  const key = "7b0f6a2e-1c1d-4a52-9d5e-0f6f4f3d2a11";
  it("is strict, limits the note and needs an end after the start", () => {
    expect(ChangeSuggestionInputSchema.safeParse({ idempotency_key: key, headcount: 5 }).success).toBe(true);
    expect(ChangeSuggestionInputSchema.safeParse({ idempotency_key: key, note: "Only a note" }).success).toBe(true);
    expect(ChangeSuggestionInputSchema.safeParse({ idempotency_key: key, venue: "Elsewhere" }).success).toBe(false);
    expect(ChangeSuggestionInputSchema.safeParse({ idempotency_key: key, note: "x".repeat(501) }).success).toBe(false);
    expect(ChangeSuggestionInputSchema.safeParse({ idempotency_key: key, chosen_window: { start: window.end, end: window.start } }).success).toBe(false);
  });
});
