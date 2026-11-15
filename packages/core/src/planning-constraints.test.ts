import { describe, expect, it } from "vitest";
import {
  BUDGET_COMFORT_ABOVE_LIMIT, DEFAULT_PLANNING_CONSTRAINT_VALUES, PlanningConstraintsInputSchema,
  WaitlistSignupSchema, planningConstraintsFromRow, type StoredPlanningConstraints,
} from "./planning-constraints";
import { PlanningInputError, decidePlan, validatePlanRound } from "./planning";

const row = (over: Partial<StoredPlanningConstraints> = {}): StoredPlanningConstraints => ({
  halal_required: false, budget_limit_cents: null, budget_comfort_cents: null,
  travel_comfort_min: 30, weekday_late_ok: true, priority_factor: null, ...over,
});

describe("planningConstraintsFromRow", () => {
  it("maps every solver field from its column", () => {
    expect(planningConstraintsFromRow(row({
      halal_required: true, budget_limit_cents: 4000, budget_comfort_cents: 2500,
      travel_comfort_min: 45, weekday_late_ok: false, priority_factor: "travel",
    }))).toEqual({
      halalRequired: true, budgetLimitCents: 4000, budgetComfortCents: 2500,
      travelComfortMin: 45, weekdayLateOk: false, priorityFactor: "travel",
    });
  });

  it("keeps nulls as 'not stated' rather than inventing a number", () => {
    const c = planningConstraintsFromRow(row());
    expect(c.budgetLimitCents).toBeNull();
    expect(c.budgetComfortCents).toBeNull();
    expect(c.priorityFactor).toBeNull();
  });

  it("plans a member with no row on the column defaults", () => {
    const expected = {
      halalRequired: false, budgetLimitCents: null, budgetComfortCents: null,
      travelComfortMin: 30, weekdayLateOk: true, priorityFactor: null,
    };
    expect(planningConstraintsFromRow(null)).toEqual(expected);
    expect(planningConstraintsFromRow(undefined)).toEqual(expected);
    expect(planningConstraintsFromRow(DEFAULT_PLANNING_CONSTRAINT_VALUES)).toEqual(expected);
  });

  it("ignores the travel-side columns the solver does not take", () => {
    const withExtras = { ...row(), has_car: true, home_station: "EW12" };
    expect(Object.keys(planningConstraintsFromRow(withExtras)).sort()).toEqual(
      ["budgetComfortCents", "budgetLimitCents", "halalRequired", "priorityFactor", "travelComfortMin", "weekdayLateOk"]);
  });

  it("refuses a factor the solver does not know", () => {
    expect(() => planningConstraintsFromRow(row({ priority_factor: "fun" }))).toThrow(PlanningInputError);
  });

  it("returns a fresh object, so a caller cannot mutate the defaults", () => {
    const a = planningConstraintsFromRow(null);
    a.travelComfortMin = 99;
    expect(planningConstraintsFromRow(null).travelComfortMin).toBe(30);
  });

  it("produces input the solver accepts and decides on", () => {
    const input = {
      members: [
        { id: "a", constraints: planningConstraintsFromRow(row({ halal_required: true })), debt: 0, consecutiveExclusions: 0 },
        { id: "b", constraints: planningConstraintsFromRow(row({ budget_limit_cents: 3000 })), debt: 0, consecutiveExclusions: 0 },
      ],
      options: [
        { id: "o1", pricePerHeadCents: 2000, halalOk: true, endsLateOnWeekday: false },
        { id: "o2", pricePerHeadCents: 5000, halalOk: false, endsLateOnWeekday: false },
      ],
      votes: {},
      travelMin: { o1: { a: 20, b: 20 }, o2: { a: 20, b: 20 } },
    };
    expect(() => validatePlanRound(input)).not.toThrow();
    expect(decidePlan(input).chosen).toBe("o1");
  });
});

describe("PlanningConstraintsInputSchema", () => {
  it("fills defaults for an empty body", () => {
    expect(PlanningConstraintsInputSchema.parse({})).toEqual(DEFAULT_PLANNING_CONSTRAINT_VALUES);
  });

  it("flags comfort above limit with its own code", () => {
    const r = PlanningConstraintsInputSchema.safeParse({ budget_limit_cents: 1000, budget_comfort_cents: 1001 });
    expect(r.success).toBe(false);
    const issue = r.error!.issues[0]!;
    expect(issue.path).toEqual(["budget_comfort_cents"]);
    expect((issue as { params?: { code?: string } }).params?.code).toBe(BUDGET_COMFORT_ABOVE_LIMIT);
    expect(PlanningConstraintsInputSchema.safeParse({ budget_limit_cents: 1000, budget_comfort_cents: 1000 }).success).toBe(true);
  });

  it.each([
    ["negative cents", { budget_limit_cents: -1 }],
    ["fractional cents", { budget_limit_cents: 10.5 }],
    ["travel below 5", { travel_comfort_min: 4 }],
    ["travel above 180", { travel_comfort_min: 181 }],
    ["unknown factor", { priority_factor: "fun" }],
    ["postal code", { home_station: "Blk 1 S520123" }],
    ["unit number", { home_station: "Tampines #01-23" }],
    ["long station", { home_station: "x".repeat(41) }],
    ["unknown key", { user_id: "00000000-0000-0000-0000-000000000000" }],
  ])("rejects %s", (_label, body) => {
    expect(PlanningConstraintsInputSchema.safeParse(body).success).toBe(false);
  });

  it("accepts station codes and area names", () => {
    for (const home_station of ["EW12", "NE17/PTC", "Tampines", "Ang Mo Kio", "Bukit Timah"]) {
      expect(PlanningConstraintsInputSchema.parse({ home_station }).home_station).toBe(home_station);
    }
  });
});

describe("WaitlistSignupSchema", () => {
  it("lower-cases and trims the address", () => {
    expect(WaitlistSignupSchema.parse({ email: "  Ana@Example.COM ", consent: true }).email).toBe("ana@example.com");
  });

  it.each([undefined, false, "true", 1])("requires consent to be literally true, not %s", (consent) => {
    expect(WaitlistSignupSchema.safeParse({ email: "a@example.com", consent }).success).toBe(false);
  });

  it("rejects a malformed address or source tag", () => {
    expect(WaitlistSignupSchema.safeParse({ email: "nope", consent: true }).success).toBe(false);
    expect(WaitlistSignupSchema.safeParse({ email: "a@example.com", consent: true, source: "Free text" }).success).toBe(false);
    expect(WaitlistSignupSchema.parse({ email: "a@example.com", consent: true, source: "landing-hero" }).source).toBe("landing-hero");
  });
});
