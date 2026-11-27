import { describe, expect, it } from "vitest";
import { memberCell, travelFit } from "../cells";
import { decidePlan } from "../decide";
import { PLANNING_PARAMS, PLANNING_PARAMS_V2 } from "../params";
import {
  allInCents, buildSuggestionRound, candidateOption, mentionsHalal, mentionsPlusPlus, rankSuggestions,
  reactionsToVotes, travelSpreadUneven, windowTiming, type MemberLimitsRow, type RankableSuggestion,
} from "../from-suggestions";
import type { CellInput, PlanningConstraints } from "../types";

const open: PlanningConstraints = {
  halalRequired: false, budgetLimitCents: 4500, budgetComfortCents: 3000,
  travelComfortMin: 30, weekdayLateOk: true, priorityFactor: null,
};
const cell = (over: Partial<CellInput> = {}): CellInput => ({
  pricePerHeadCents: 2000, halalOk: true, endsLateOnWeekday: false, travelMin: 0, available: true, workload: 1, ...over,
});

describe("addition 1: an unknown price is not free", () => {
  it("passes the limit gate but scores budget 0.6 for a member who stated a budget", () => {
    const r = memberCell(open, cell({ pricePerHeadCents: 0, priceKnown: false }), PLANNING_PARAMS_V2);
    expect(r.gates.budgetLimit).toBe(true);
    expect(r.factors.budget.value).toBe(0.6);
  });
  it("scores budget 1 for a member with no budget", () => {
    const r = memberCell({ ...open, budgetLimitCents: null, budgetComfortCents: null }, cell({ pricePerHeadCents: 0, priceKnown: false }));
    expect(r.factors.budget.value).toBe(1);
  });
  it("never beats a known price at or under comfort", () => {
    const unknown = memberCell(open, cell({ pricePerHeadCents: 0, priceKnown: false })).cell;
    const cheap = memberCell(open, cell({ pricePerHeadCents: 2500 })).cell;
    expect(unknown).toBeLessThan(cheap);
  });
});

describe("addition 2: unverified opening hours", () => {
  it("multiplies the time factor by 0.8", () => {
    expect(memberCell(open, cell({ hoursKnown: false })).factors.time.value).toBeCloseTo(0.8);
    expect(memberCell(open, cell()).factors.time.value).toBe(1);
  });
});

describe("addition 3: last train home", () => {
  it("halves travel only for members who rely on transit", () => {
    const late = cell({ travelMin: 10, endsAfterLastTrain: true });
    const transit = memberCell({ ...open, reliesOnTransit: true }, late).factors.travel.value;
    const driver = memberCell({ ...open, reliesOnTransit: false }, late).factors.travel.value;
    expect(transit).toBeCloseTo(driver * 0.5);
  });
});

describe("addition 7: travel curve", () => {
  it("is gentler past comfort under version 2", () => {
    expect(travelFit(40, 30, PLANNING_PARAMS_V2)).toBeGreaterThan(travelFit(40, 30, PLANNING_PARAMS));
    expect(travelFit(40, 30, PLANNING_PARAMS_V2)).toBeGreaterThan(0.3);
  });
  it("keeps version 1 as the default", () => {
    expect(PLANNING_PARAMS.version).toBe(1);
    expect(PLANNING_PARAMS_V2.version).toBe(2);
  });
});

describe("addition 8: all-in price", () => {
  it("applies ++ as 10% service then 9% GST, rounded once", () => {
    expect(allInCents(4000, true)).toBe(4796);
    expect(allInCents(4000, false)).toBe(4000);
    expect(allInCents(3890, true)).toBe(4664); // 4663.71 rounds up
  });
  it("detects ++ only next to a number", () => {
    expect(mentionsPlusPlus("Set lunch $38++ per pax")).toBe(true);
    expect(mentionsPlusPlus("C++ workshop")).toBe(false);
  });
  it("gates a $40++ option out for a $45 limit", () => {
    const s: RankableSuggestion = { id: "a", price_min_cents: 4000, price_max_cents: null, source_text: "Dinner $40++", availability: "hours_listed" };
    const o = candidateOption(s, null);
    expect(o.pricePerHeadCents).toBe(4796);
    expect(memberCell(open, cell({ pricePerHeadCents: o.pricePerHeadCents })).gates.budgetLimit).toBe(false);
  });
});

describe("source facts", () => {
  it("reads halal only when stated positively", () => {
    expect(mentionsHalal("MUIS halal-certified kitchen")).toBe(true);
    expect(mentionsHalal("Non-halal. Pork served")).toBe(false);
    expect(mentionsHalal("not halal certified")).toBe(false);
    expect(mentionsHalal("Great karaoke")).toBe(false);
  });
  it("times a window in Singapore time", () => {
    // Thu 26 Nov 2026, 23:45 SGT = 15:45 UTC: late weekday, after the last train.
    expect(windowTiming("2026-11-26T15:45:00Z")).toEqual({ endsLateOnWeekday: true, endsAfterLastTrain: true });
    // Sat 28 Nov, 22:30 SGT: late but no work next day; before the last train.
    expect(windowTiming("2026-11-28T14:30:00Z")).toEqual({ endsLateOnWeekday: false, endsAfterLastTrain: false });
    // Sun night 00:30 Mon SGT belongs to Sunday night, which is before a workday.
    expect(windowTiming("2026-11-29T16:30:00Z")).toEqual({ endsLateOnWeekday: true, endsAfterLastTrain: true });
  });
  it("maps up to in and down to out", () => {
    expect(reactionsToVotes([
      { suggestion_id: "a", user_id: "u1", reaction: "up" },
      { suggestion_id: "a", user_id: "u2", reaction: "down" },
    ])).toEqual({ a: { u1: "in", u2: "out" } });
  });
});

describe("rankSuggestions", () => {
  const limits = (over: Partial<NonNullable<MemberLimitsRow>> = {}): MemberLimitsRow => ({
    user_id: "x", halal_required: false, budget_limit_cents: null, budget_comfort_cents: null, has_car: false,
    travel_comfort_min: 30, weekday_late_ok: true, priority_factor: null, ...over,
  });
  const suggestions: RankableSuggestion[] = [
    { id: "pricey", price_min_cents: 6000, price_max_cents: null, source_text: "Omakase $60++", availability: "hours_listed" },
    { id: "cheap", price_min_cents: 2000, price_max_cents: null, source_text: "Karaoke $20 per pax", availability: "hours_listed" },
    { id: "unknown", price_min_cents: null, price_max_cents: null, source_text: "Board game cafe", availability: "unknown" },
  ];

  it("puts the option everyone can afford first and never shows the trace", () => {
    const r = rankSuggestions({
      suggestions,
      members: [
        { user_id: "u1", limits: limits({ budget_limit_cents: 3000 }) },
        { user_id: "u2", limits: null },
        { user_id: "u3", limits: limits() },
      ],
      reactions: [],
      windowEndIso: null,
    });
    // The solver picks the affordable option; the attribution gate decides how much of that the group sees.
    expect(r.decision.chosen).toBe("cheap");
    expect(["full", "chosen_and_shortlist", "chosen_only", "shortlist_set", "none"]).toContain(r.public.release_view);
    if (r.public.top !== null) { expect(r.public.top).toBe("cheap"); expect(r.public.order[0]).toBe("cheap"); }
    expect([...r.public.order].sort()).toEqual(["cheap", "pricey", "unknown"]);
    // A count of who can attend can reveal a limit, so it is never released.
    expect(r.public.top_attend_count).toBeNull();
    expect(r.public.params_version).toBe(2);
    expect(JSON.stringify(r.public)).not.toContain("budget");
  });

  it("drops reactions from people who are not members and options not in the set", () => {
    const round = buildSuggestionRound({
      suggestions, members: [{ user_id: "u1", limits: null }, { user_id: "u2", limits: null }],
      reactions: [{ suggestion_id: "cheap", user_id: "ghost", reaction: "up" }, { suggestion_id: "gone", user_id: "u1", reaction: "up" }],
      windowEndIso: null,
    });
    expect(round.votes).toEqual({});
    expect(() => decidePlan(round, PLANNING_PARAMS_V2)).not.toThrow();
  });

  it("treats unchecked travel as no penalty", () => {
    const round = buildSuggestionRound({
      suggestions, members: [{ user_id: "u1", limits: null }, { user_id: "u2", limits: null }], reactions: [], windowEndIso: null,
      travelMin: () => null,
    });
    expect(round.travelMin["cheap"]).toEqual({ u1: 0, u2: 0 });
  });
});

import { bookingFitNote } from "../from-suggestions";
describe("bookingFitNote", () => {
  it("says how far over the limit, then over comfort, then fits", () => {
    const mine = { budget_limit_cents: 4500, budget_comfort_cents: 3000 };
    expect(bookingFitNote(mine, 4796)).toEqual({ kind: "over_limit", by_cents: 296 });
    expect(bookingFitNote(mine, 4000)).toEqual({ kind: "above_comfort", by_cents: 1000 });
    expect(bookingFitNote(mine, 2500)).toEqual({ kind: "fits" });
    expect(bookingFitNote(null, 2500)).toEqual({ kind: "no_budget" });
    expect(bookingFitNote(mine, null)).toEqual({ kind: "price_not_listed" });
  });
});

import { factorWeights } from "../cells";
import { PlanningProfileInputSchema, profileToConstraintValues, reliesOnTransit } from "../../schemas/planning-profile";
import { memberInput } from "../from-suggestions";
describe("several 'matters most' picks", () => {
  it("doubles each picked factor before renormalising", () => {
    expect(factorWeights(["budget", "travel"])).toEqual({ budget: 1 / 3, travel: 1 / 3, time: 1 / 6, workload: 1 / 6 });
    expect(factorWeights("budget")).toEqual(factorWeights(["budget"]));
    expect(factorWeights([])).toEqual(factorWeights(null));
  });
  it("uses the list over the single pick when the profile gives one", () => {
    const m = memberInput("u", { user_id: "u", halal_required: false, budget_limit_cents: null, budget_comfort_cents: null, has_car: false,
      travel_comfort_min: 45, weekday_late_ok: true, priority_factor: "budget", priority_factors: ["travel", "time", "nonsense"] });
    expect(m.constraints.priorityFactors).toEqual(["travel", "time"]);
  });
});

describe("planning profile", () => {
  it("requires a region and rejects unknown keys and repeats", () => {
    expect(PlanningProfileInputSchema.safeParse({}).success).toBe(false);
    expect(PlanningProfileInputSchema.safeParse({ region: "north_east" }).success).toBe(true);
    expect(PlanningProfileInputSchema.safeParse({ region: "north_east", address: "Blk 1" }).success).toBe(false);
    expect(PlanningProfileInputSchema.safeParse({ region: "north_east", priorities: ["budget", "budget"] }).success).toBe(false);
    expect(PlanningProfileInputSchema.safeParse({ region: "north_east", home_station: "123456" }).success).toBe(false);
  });
  it("stands in for group limits with a 45-minute travel default", () => {
    const v = PlanningProfileInputSchema.parse({ region: "east" === "east" ? "south_east" : "central", travel_modes: ["drive"], priorities: ["time", "budget"], budget_comfort_cents: 3000 });
    expect(profileToConstraintValues(v)).toMatchObject({ has_car: true, travel_comfort_min: 45, priority_factor: "time", budget_comfort_cents: 3000 });
  });
  it("applies the last-train rule only when transit or Grab is the only way home", () => {
    expect(reliesOnTransit(["transit", "ride_hail"])).toBe(true);
    expect(reliesOnTransit(["transit", "drive"])).toBe(false);
    expect(reliesOnTransit([])).toBe(true);
  });
});

describe("attribution gate on the ranking", () => {
  it("releases nothing about a member when only their private limit decides, and keeps the original order then", () => {
    const limits = (over: Partial<NonNullable<MemberLimitsRow>> = {}): MemberLimitsRow => ({
      user_id: "x", halal_required: false, budget_limit_cents: null, budget_comfort_cents: null, has_car: false,
      travel_comfort_min: 30, weekday_late_ok: true, priority_factor: null, ...over,
    });
    const r = rankSuggestions({
      suggestions: [
        { id: "a", price_min_cents: 9000, price_max_cents: null, source_text: "Fine dining $90", availability: "hours_listed" },
        { id: "b", price_min_cents: 1500, price_max_cents: null, source_text: "Hawker $15", availability: "hours_listed" },
      ],
      members: [{ user_id: "u1", limits: limits({ budget_limit_cents: 2000 }) }, { user_id: "u2", limits: null }],
      reactions: [], windowEndIso: null,
    });
    if (r.public.release_view === "none") expect(r.public.order).toEqual(["a", "b"]);
    expect(JSON.stringify(r.public)).not.toMatch(/2000|u1|u2|budget/);
  });
});

describe("travel fairness (addition 5)", () => {
  it("flags a trip more than twice the median, and only with enough checked trips", () => {
    expect(travelSpreadUneven([15, 15, 15, 15, 70])).toBe(true);
    expect(travelSpreadUneven([20, 25, 30, 40])).toBe(false);
    expect(travelSpreadUneven([10, 70])).toBe(false); // a pair never trips it
    expect(travelSpreadUneven([0, 0, 2, 30])).toBe(false); // median under 5 minutes
    expect(travelSpreadUneven([15, 15, 30])).toBe(false); // exactly 2× is not over
  });

  it("drops an uneven option below an even one with the same cells otherwise", () => {
    const limits = (): MemberLimitsRow => ({
      user_id: "x", halal_required: false, budget_limit_cents: null, budget_comfort_cents: null, has_car: false,
      travel_comfort_min: 120, weekday_late_ok: true, priority_factor: null,
    });
    const users = ["m1", "m2", "m3", "m4", "m5"];
    const trips: Record<string, number[]> = { even: [25, 25, 25, 25, 25], uneven: [15, 15, 15, 15, 70] };
    const input = {
      suggestions: [
        { id: "even", price_min_cents: 2000, price_max_cents: null, source_text: "$20", availability: "hours_listed" as const },
        { id: "uneven", price_min_cents: 2000, price_max_cents: null, source_text: "$20", availability: "hours_listed" as const },
      ],
      members: users.map((u) => ({ user_id: u, limits: limits() })),
      reactions: [], windowEndIso: null,
      travelMin: (s: string, u: string) => trips[s]![users.indexOf(u)]!,
    };
    const round = buildSuggestionRound(input);
    expect(round.options.find((o) => o.id === "uneven")?.travelSpreadUneven).toBe(true);
    expect(round.options.find((o) => o.id === "even")?.travelSpreadUneven).toBeUndefined();
    const { decision } = rankSuggestions(input);
    const w = (id: string) => decision.trace.options.find((o) => o.optionId === id)!.score;
    expect(w("uneven")).toBeLessThan(w("even"));
    expect(decision.chosen).toBe("even");
  });

  it("leaves version 1 scoring untouched", () => {
    expect(PLANNING_PARAMS.travelSpreadPenalty).toBe(1);
    expect(PLANNING_PARAMS_V2.travelSpreadPenalty).toBe(0.8);
  });
});

describe("halal gate applies to meals only", () => {
  const base = { id: "x", price_min_cents: 3140, price_max_cents: 3140, source_text: "Climb Central entry", availability: "hours_listed" };
  it("lets a halal member attend a climbing gym or karaoke room that never mentions halal", () => {
    expect(candidateOption({ ...base, activity_type: "bouldering" }, null).halalOk).toBe(true);
    expect(candidateOption({ ...base, activity_type: "Karaoke" }, null).halalOk).toBe(true);
  });
  it("keeps the strict gate for food and for an unknown type", () => {
    expect(candidateOption({ ...base, activity_type: "dinner" }, null).halalOk).toBe(false);
    expect(candidateOption({ ...base, activity_type: null }, null).halalOk).toBe(false);
    expect(candidateOption(base, null).halalOk).toBe(false);
    expect(candidateOption({ ...base, activity_type: "buffet", source_text: "Halal grill & hotpot buffet" }, null).halalOk).toBe(true);
  });
});

describe("ranking does not depend on how random ids sort", () => {
  // Two options with no listed price and no votes tie exactly on W. The engine
  // breaks ties by id, so ranking runs on position aliases: W's own order wins.
  const limits = (over: Partial<NonNullable<MemberLimitsRow>> = {}): MemberLimitsRow => ({
    user_id: "x", halal_required: false, budget_limit_cents: null, budget_comfort_cents: null, has_car: false,
    travel_comfort_min: 45, weekday_late_ok: true, priority_factor: null, ...over,
  });
  const run = (ids: string[], users: string[]) => rankSuggestions({
    suggestions: [
      { id: ids[0]!, price_min_cents: 3140, price_max_cents: 4040, source_text: "Climb entry 31.40", availability: "hours_listed", activity_type: "bouldering" },
      { id: ids[1]!, price_min_cents: null, price_max_cents: null, source_text: "Karaoke room per hour", availability: "hours_listed", activity_type: "karaoke" },
      { id: ids[2]!, price_min_cents: null, price_max_cents: null, source_text: "Dinner, 10% service charge", availability: "hours_listed", activity_type: "dinner" },
    ],
    members: [
      { user_id: users[0]!, limits: null },
      { user_id: users[1]!, limits: limits({ halal_required: true, budget_limit_cents: 5000, budget_comfort_cents: 3500 }) },
      { user_id: users[2]!, limits: limits({ budget_limit_cents: 6000, budget_comfort_cents: 4000 }) },
      { user_id: users[3]!, limits: limits({ budget_limit_cents: 7000, budget_comfort_cents: 4000 }) },
    ],
    reactions: [{ suggestion_id: ids[0]!, user_id: users[3]!, reaction: "up" }, { suggestion_id: ids[0]!, user_id: users[2]!, reaction: "up" }],
    windowEndIso: null,
  });
  const shape = (r: ReturnType<typeof run>, ids: string[]) => ({
    view: r.public.release_view,
    top: r.public.top === null ? null : ids.indexOf(r.public.top),
    order: r.public.order.map((id) => ids.indexOf(id)),
    chosen: r.decision.chosen === null ? null : ids.indexOf(r.decision.chosen),
    shortlist: r.decision.shortlist.map((id) => ids.indexOf(id)),
  });

  it("gives the same answer whichever way the ids sort, and returns the real ids", () => {
    const users = ["u-a", "u-b", "u-c", "u-d"];
    const orders = [["a", "b", "c"], ["c", "b", "a"], ["b", "c", "a"], ["zz-1", "aa-2", "mm-3"]];
    const shapes = orders.map((ids) => {
      const r = run(ids, users);
      for (const id of [...r.public.order, ...r.decision.shortlist, ...r.decision.trace.options.map((o) => o.optionId)]) expect(ids).toContain(id);
      return shape(r, ids);
    });
    for (const s of shapes) expect(s).toEqual(shapes[0]);
    // And the same for any order of member ids.
    expect(shape(run(orders[0]!, ["z", "y", "x", "w"]), orders[0]!)).toEqual(shapes[0]);
  });
});
