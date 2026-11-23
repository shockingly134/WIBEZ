import { describe, expect, it, vi } from "vitest";
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
import { PlanningProfileInputSchema } from "@wibez/core";
import { EMPTY_DRAFT, deviceAnswers, draftFrom, shouldAsk, stepProblem, toProfileInput, toggleFood } from "./onboarding";

const full = { ...EMPTY_DRAFT, region: "north_east" as const, station: "Punggol", address: "Blk 123 Punggol Field #05-12 820123",
  travel: ["transit" as const, "ride_hail" as const], spend: "20_40" as const, hardLimit: "50", food: ["halal" as const, "vegetarian" as const],
  allergies: "peanuts", matters: ["budget" as const, "travel" as const], lateOk: false, about: "Bad knee, start work at 7" };

describe("first-run questions", () => {
  it("needs a district before Continue, and a station name not an address", () => {
    expect(stepProblem("home", EMPTY_DRAFT)).toMatch(/district/);
    expect(stepProblem("home", { ...full, station: "Blk 1 #01-01 123456" })).toMatch(/station name/);
    expect(stepProblem("home", full)).toBeNull();
  });
  it("refuses a hard limit below the comfy band", () => {
    expect(stepProblem("spend", { ...full, hardLimit: "30" })).toMatch(/below/);
    expect(stepProblem("spend", { ...full, hardLimit: "abc" })).toMatch(/number/);
  });
  it("sends the account only the sealed fields, never the address, notes or own words", () => {
    const input = toProfileInput(full);
    expect(PlanningProfileInputSchema.safeParse(input).success).toBe(true);
    expect(input).toEqual({ region: "north_east", home_station: "Punggol", travel_modes: ["transit", "ride_hail"], budget_comfort_cents: 4000,
      budget_limit_cents: 5000, halal_required: true, priorities: ["budget", "travel"], weekday_late_ok: false });
    const sent = JSON.stringify(input);
    for (const secret of ["Blk 123", "820123", "peanuts", "vegetarian", "Bad knee"]) expect(sent).not.toContain(secret);
  });
  it("keeps the private answers for this device", () => {
    expect(deviceAnswers(full)).toEqual({ address: "Blk 123 Punggol Field #05-12 820123", food: ["vegetarian"], allergies: "peanuts", travelOther: "", about: "Bad knee, start work at 7" });
  });
  it("makes Eat anything exclusive", () => {
    expect(toggleFood(["halal", "vegetarian"], "none")).toEqual(["none"]);
    expect(toggleFood(["none"], "halal")).toEqual(["halal"]);
  });
  it("round-trips a saved profile back into the questions", () => {
    const profile = { ...toProfileInput(full), home_station: "Punggol", created_at: "", updated_at: "" } as never;
    expect(draftFrom(profile, deviceAnswers(full))).toMatchObject({ region: "north_east", spend: "20_40", hardLimit: "50", food: ["halal", "vegetarian"], about: "Bad knee, start work at 7" });
  });
  it("asks only once, only with the switch on", () => {
    expect(shouldAsk({ enabled: true, profile: null, local: null })).toBe(true);
    expect(shouldAsk({ enabled: true, profile: null, local: "later" })).toBe(false);
    expect(shouldAsk({ enabled: false, profile: null, local: null })).toBe(false);
    expect(shouldAsk({ enabled: true, profile: undefined, local: null })).toBe(false);
  });
});

describe("redesigned preferences", () => {
  it("keeps transport choices separate locally and compatible with planner modes", () => {
    const d = { ...full, travelChoices: ["mrt", "bus", "walk", "cycle"] as ("mrt" | "bus" | "walk" | "cycle")[] };
    expect(toProfileInput(d).travel_modes).toEqual(["transit", "walk_cycle"]);
    expect(deviceAnswers(d).travelChoices).toEqual(["mrt", "bus", "walk", "cycle"]);
  });
  it("preserves zero budget and rejects crossed amounts", () => {
    const d = { ...full, comfortAmount: "0", hardLimit: "0" };
    expect(stepProblem("spend", d)).toBeNull();
    expect(toProfileInput(d)).toMatchObject({ budget_comfort_cents: 0, budget_limit_cents: 0 });
    expect(stepProblem("spend", { ...d, comfortAmount: "60", hardLimit: "50" })).toMatch(/below/);
  });
  it("round-trips exact amounts and local additional priorities", () => {
    const d = { ...full, comfortAmount: "25", extraPriorities: ["outdoors", "small_groups"] };
    const input = toProfileInput(d);
    expect(input.budget_comfort_cents).toBe(2500);
    expect(input).not.toHaveProperty("extraPriorities");
    const profile = { ...input, created_at: "", updated_at: "" } as never;
    expect(draftFrom(profile, deviceAnswers(d))).toMatchObject({ comfortAmount: "25", extraPriorities: ["outdoors", "small_groups"] });
  });
});
