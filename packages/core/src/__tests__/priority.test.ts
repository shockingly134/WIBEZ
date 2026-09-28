import { describe, it, expect } from "vitest";
import {
  priorityScore, priorityComponents, priorityOverride,
  PRIORITY_WEIGHTS, NEW_GROUP_RELIABILITY, UNKNOWN_ACTIVITY_SIMPLICITY,
  type PriorityInput,
} from "../priority";

const NOW = new Date("2026-09-01T12:00:00+08:00");
const BOOKABLE = ["badminton", "bowling", "karaoke", "dining"] as const;

const daysFromNow = (d: number) => new Date(NOW.getTime() + d * 86_400_000).toISOString();
const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

/** A healthy, unremarkable request. Every test varies one thing off this. */
function base(overrides: Partial<PriorityInput> = {}): PriorityInput {
  return {
    now: NOW,
    status: "queued",
    preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7) }],
    headcount_requested: 6,
    headcount_confirmed: 6,
    member_wibez_scores: [80, 80, 80, 80, 80, 80],
    budget_per_head_cents: 1500,
    queued_at: hoursFromNow(-12),
    activity_type: "badminton",
    bookable_activity_types: BOOKABLE,
    needs_booking: true,
    has_unresolved_report: false,
    quote_expires_at: null,
    quote_answered: false,
    ...overrides,
  };
}

describe("priority weights", () => {
  it("sum to exactly 1", () => {
    const sum = Object.values(PRIORITY_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
  });
});

describe("components", () => {
  it("urgency is 1 for a window starting now and 0 at the 21-day horizon", () => {
    expect(priorityComponents(base({
      preferred_windows: [{ start: NOW.toISOString(), end: NOW.toISOString() }],
    })).urgency).toBeCloseTo(1, 10);

    expect(priorityComponents(base({
      preferred_windows: [{ start: daysFromNow(21), end: daysFromNow(21) }],
    })).urgency).toBeCloseTo(0, 10);
  });

  it("urgency clamps to 0 beyond the horizon, never negative", () => {
    expect(priorityComponents(base({
      preferred_windows: [{ start: daysFromNow(365), end: daysFromNow(365) }],
    })).urgency).toBe(0);
  });

  it("urgency uses the earliest window, not the first listed", () => {
    const c = priorityComponents(base({
      preferred_windows: [
        { start: daysFromNow(20), end: daysFromNow(20) },
        { start: daysFromNow(2),  end: daysFromNow(2)  },
      ],
    }));
    expect(c.urgency).toBeCloseTo(1 - 2 / 21, 10);
  });

  it("urgency is 0 when no windows have been proposed", () => {
    expect(priorityComponents(base({ preferred_windows: [] })).urgency).toBe(0);
  });

  it("commitment is confirmed over requested", () => {
    expect(priorityComponents(base({
      headcount_requested: 8, headcount_confirmed: 6,
    })).commitment).toBeCloseTo(0.75, 10);
  });

  it("commitment clamps at 1 when more confirm than were requested", () => {
    expect(priorityComponents(base({
      headcount_requested: 4, headcount_confirmed: 9,
    })).commitment).toBe(1);
  });

  it("reliability is the median score over 100", () => {
    expect(priorityComponents(base({
      member_wibez_scores: [10, 90, 50],
    })).reliability).toBeCloseTo(0.5, 10);
  });

  it("reliability averages the middle pair for an even member count", () => {
    expect(priorityComponents(base({
      member_wibez_scores: [40, 60, 80, 100],
    })).reliability).toBeCloseTo(0.7, 10);
  });

  it("a new group with no scores gets 0.60, not 0", () => {
    expect(priorityComponents(base({ member_wibez_scores: [] })).reliability)
      .toBe(NEW_GROUP_RELIABILITY);
  });

  it("value saturates at headcount x budget = 50000 cents", () => {
    expect(priorityComponents(base({
      headcount_requested: 10, budget_per_head_cents: 5000,
    })).value).toBe(1);
    expect(priorityComponents(base({
      headcount_requested: 10, budget_per_head_cents: 50_000,
    })).value).toBe(1);
  });

  it("value is 0 when no budget was given", () => {
    expect(priorityComponents(base({ budget_per_head_cents: null })).value).toBe(0);
  });

  it("staleness rises to 1 over 72 hours and is 0 before queueing", () => {
    expect(priorityComponents(base({ queued_at: hoursFromNow(-36) })).staleness)
      .toBeCloseTo(0.5, 10);
    expect(priorityComponents(base({ queued_at: hoursFromNow(-200) })).staleness).toBe(1);
    expect(priorityComponents(base({ queued_at: null })).staleness).toBe(0);
  });

  it("simplicity is 1 on the bookable list and 0.3 off it", () => {
    expect(priorityComponents(base({ activity_type: "bowling" })).simplicity).toBe(1);
    expect(priorityComponents(base({ activity_type: "hot air ballooning" })).simplicity)
      .toBe(UNKNOWN_ACTIVITY_SIMPLICITY);
  });
});

describe("score", () => {
  it("is the weighted sum of its components", () => {
    const input = base();
    const c = priorityComponents(input);
    const expected =
      PRIORITY_WEIGHTS.urgency * c.urgency +
      PRIORITY_WEIGHTS.commitment * c.commitment +
      PRIORITY_WEIGHTS.reliability * c.reliability +
      PRIORITY_WEIGHTS.value * c.value +
      PRIORITY_WEIGHTS.staleness * c.staleness +
      PRIORITY_WEIGHTS.simplicity * c.simplicity;
    expect(priorityScore(input).score).toBeCloseTo(expected, 5);
  });

  it("stays within 0 and 1 at both extremes", () => {
    const floor = priorityScore(base({
      preferred_windows: [], headcount_requested: 6, headcount_confirmed: 0,
      member_wibez_scores: [0, 0, 0], budget_per_head_cents: null,
      queued_at: null, activity_type: "unknown",
    }));
    expect(floor.score).toBeGreaterThanOrEqual(0);

    const ceiling = priorityScore(base({
      preferred_windows: [{ start: hoursFromNow(30), end: hoursFromNow(32) }],
      member_wibez_scores: [100, 100, 100],
      budget_per_head_cents: 50_000, queued_at: hoursFromNow(-200),
    }));
    expect(ceiling.score).toBeLessThanOrEqual(1);
  });

  it("rounds to 5dp so it round-trips through numeric(6,5)", () => {
    const { score } = priorityScore(base());
    expect(score).toBe(Number(score.toFixed(5)));
  });

  it("ranks a reliable group above an identical flaky one", () => {
    const reliable = priorityScore(base({ member_wibez_scores: [95, 95, 95] })).score;
    const flaky    = priorityScore(base({ member_wibez_scores: [20, 20, 20] })).score;
    expect(reliable).toBeGreaterThan(flaky);
  });

  it("ranks this Saturday above next month, all else equal", () => {
    const soon  = priorityScore(base({
      preferred_windows: [{ start: daysFromNow(3), end: daysFromNow(3) }],
    })).score;
    const later = priorityScore(base({
      preferred_windows: [{ start: daysFromNow(30), end: daysFromNow(30) }],
    })).score;
    expect(soon).toBeGreaterThan(later);
  });

  it("does not starve an old request: staleness lifts it over a fresh twin", () => {
    const old   = priorityScore(base({ queued_at: hoursFromNow(-72) })).score;
    const fresh = priorityScore(base({ queued_at: hoursFromNow(-1) })).score;
    expect(old).toBeGreaterThan(fresh);
  });
});

describe("hard-rule overrides", () => {
  it("needs_booking = false sends it to self_serve, never the queue", () => {
    const o = priorityOverride(base({ needs_booking: false }));
    expect(o?.rule).toBe("self_serve");
    expect(o?.forced_status).toBe("self_serve");
  });

  it("an unresolved report holds the request", () => {
    const o = priorityOverride(base({ has_unresolved_report: true }));
    expect(o?.rule).toBe("unresolved_report");
    expect(o?.forced_status).toBe("held");
  });

  it("an unanswered quote past its expiry expires the request", () => {
    const o = priorityOverride(base({
      quote_expires_at: hoursFromNow(-1), quote_answered: false,
    }));
    expect(o?.rule).toBe("quote_expired");
    expect(o?.forced_status).toBe("expired");
  });

  it("an answered quote never expires the request", () => {
    expect(priorityOverride(base({
      quote_expires_at: hoursFromNow(-1), quote_answered: true,
    }))).toBeNull();
  });

  it("a window under 24h away is flagged too_late and declined", () => {
    const o = priorityOverride(base({
      preferred_windows: [{ start: hoursFromNow(23), end: hoursFromNow(25) }],
    }));
    expect(o?.rule).toBe("too_late");
    expect(o?.forced_status).toBe("declined");
  });

  it("a window exactly 24h away is not too late", () => {
    expect(priorityOverride(base({
      preferred_windows: [{ start: hoursFromNow(24), end: hoursFromNow(26) }],
    }))).toBeNull();
  });

  it("confirmed headcount under 50% keeps it in voting", () => {
    const o = priorityOverride(base({
      headcount_requested: 8, headcount_confirmed: 3,
    }));
    expect(o?.rule).toBe("insufficient_commitment");
    expect(o?.forced_status).toBe("voting");
  });

  it("exactly 50% confirmed is enough to queue", () => {
    expect(priorityOverride(base({
      headcount_requested: 8, headcount_confirmed: 4,
    }))).toBeNull();
  });

  it("a healthy request has no override", () => {
    expect(priorityOverride(base())).toBeNull();
    expect(priorityScore(base()).override).toBeNull();
  });

  it("self_serve wins over every other rule, including a report", () => {
    const o = priorityOverride(base({
      needs_booking: false,
      has_unresolved_report: true,
      headcount_confirmed: 0,
      preferred_windows: [{ start: hoursFromNow(1), end: hoursFromNow(2) }],
    }));
    expect(o?.rule).toBe("self_serve");
  });

  it("a report outranks too_late — safety before throughput", () => {
    const o = priorityOverride(base({
      has_unresolved_report: true,
      preferred_windows: [{ start: hoursFromNow(1), end: hoursFromNow(2) }],
    }));
    expect(o?.rule).toBe("unresolved_report");
  });

  it("still returns a score alongside an override, for the console to show", () => {
    const r = priorityScore(base({ has_unresolved_report: true }));
    expect(r.override?.rule).toBe("unresolved_report");
    expect(r.score).toBeGreaterThan(0);
  });
});

describe("purity", () => {
  it("does not mutate its input", () => {
    const input = base();
    const snapshot = JSON.stringify({ ...input, now: input.now.toISOString() });
    priorityScore(input);
    expect(JSON.stringify({ ...input, now: input.now.toISOString() })).toBe(snapshot);
  });

  it("is deterministic for the same input", () => {
    const input = base();
    expect(priorityScore(input)).toEqual(priorityScore(input));
  });
});
