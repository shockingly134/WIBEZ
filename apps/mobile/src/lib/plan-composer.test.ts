import { describe, expect, it } from "vitest";
import { CreateActivityRequestSchema } from "@wibez/core";
import { sgInstant } from "./format";
import {
  BUDGET_MESSAGE, DEFAULT_HEADCOUNT, LIMIT_MESSAGE, MAX_HEADCOUNT, MAX_WINDOWS, composerSummary,
  createPayload, creatorVote, defaultHeadcount, hasEntries, initialState, moneyShort, ordinal, pickChipLabel, stepHeadcount,
  suggestTitle, titleOf, validateAll, validateStep, withName, budgetCents, type ComposerState,
} from "./plan-composer";

const at = (y: number, m: number, d: number, h = 12, min = 0) => sgInstant(y, m, d, h, min);

// Wednesday 18 Nov 2026, noon in Singapore.
const WED = at(2026, 11, 18);

describe("ordinals and chip labels", () => {
  it("words ranks as ordinals", () => {
    expect([1, 2, 3, 4, 5, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "5th", "11th", "12th", "13th", "21st", "22nd"]);
  });
  it("labels a pick with its place, day and range in Singapore time", () => {
    expect(pickChipLabel(0, "2026-11-21T11:00:00.000Z")).toBe("1st · Sat 21 Nov, 7pm–9pm");
    expect(pickChipLabel(4, "2026-11-22T02:30:00.000Z")).toBe("5th · Sun 22 Nov, 10:30am–12:30pm");
  });
  it("allows five times in all", () => {
    expect(MAX_WINDOWS).toBe(5);
  });
});

describe("the name", () => {
  it("suggests a capitalised title from the activity", () => {
    expect(suggestTitle("badminton")).toBe("Badminton with the group");
    expect(suggestTitle("board games")).toBe("Board games with the group");
    expect(suggestTitle(null)).toBe("");
  });
  it("uses the suggestion when the member leaves the name alone, and follows the activity", () => {
    const s = { ...initialState(), activity: "bowling" };
    expect(titleOf(s)).toBe("Bowling with the group");
    expect(titleOf({ ...s, activity: "karaoke" })).toBe("Karaoke with the group");
  });
  it("keeps the member's own name when they overwrite it", () => {
    const s = withName({ ...initialState(), activity: "bowling" }, "Mei's birthday");
    expect(titleOf({ ...s, activity: "karaoke" })).toBe("Mei's birthday");
  });
  it("falls back to the suggestion when the field is cleared or only spaces", () => {
    expect(titleOf(withName({ ...initialState(), activity: "futsal" }, "   "))).toBe("Futsal with the group");
    expect(titleOf(withName({ ...initialState(), activity: "futsal" }, ""))).toBe("Futsal with the group");
  });
  it("typing the suggestion back means follow it again", () => {
    const s = withName({ ...initialState(), activity: "dining" }, "Dining with the group");
    expect(s.name).toBeNull();
  });
});

describe("headcount and money", () => {
  it("starts from the group's size, within bounds, else 4", () => {
    expect(defaultHeadcount(6)).toBe(6);
    expect(defaultHeadcount(1)).toBe(1);
    expect(defaultHeadcount(500)).toBe(MAX_HEADCOUNT);
    expect(defaultHeadcount(0)).toBe(DEFAULT_HEADCOUNT);
    expect(defaultHeadcount(undefined)).toBe(DEFAULT_HEADCOUNT);
  });
  it("steps within bounds", () => {
    expect(stepHeadcount(1, -1)).toBe(1);
    expect(stepHeadcount(MAX_HEADCOUNT, 1)).toBe(MAX_HEADCOUNT);
    expect(stepHeadcount(4, 1)).toBe(5);
  });
  it("turns the budget choice into integer cents", () => {
    expect(budgetCents({ kind: "chip", cents: 1500 })).toBe(1500);
    expect(budgetCents({ kind: "other", text: "12.50" })).toBe(1250);
    expect(budgetCents({ kind: "other", text: "0.29" })).toBe(29);
    expect(budgetCents({ kind: "other", text: "" })).toBeNull();
    expect(budgetCents({ kind: "other", text: "abc" })).toBeNull();
    expect(budgetCents({ kind: "other", text: "-5" })).toBeNull();
    expect(budgetCents({ kind: "other", text: "0" })).toBeNull();
    expect(budgetCents({ kind: "other", text: "1.234" })).toBeNull();
  });
  it("prints whole dollars without decimals", () => {
    expect([moneyShort(1500), moneyShort(1250), moneyShort(1005)]).toEqual(["S$15", "S$12.50", "S$10.05"]);
  });
});

const good = (over: Partial<ComposerState> = {}): ComposerState => ({
  ...initialState(), activity: "badminton", selected: [new Date(at(2026, 11, 21, 19)).toISOString()], ...over,
});

describe("validation names the field each problem belongs to", () => {
  const now = WED;
  it("step 1 needs an activity", () => {
    expect(validateStep(1, initialState(), now)).toMatchObject({ step: 1, field: "activity" });
    expect(validateStep(1, good(), now)).toBeNull();
  });
  it("step 1 limits the name length", () => {
    expect(validateStep(1, withName(good(), "x".repeat(141)), now)).toMatchObject({ field: "name" });
  });
  it("step 2 needs at least one time", () => {
    expect(validateStep(2, good({ selected: [] }), now)).toMatchObject({ step: 2, field: "windows", message: "Pick at least one time." });
  });
  it("step 2 refuses a time that has passed since it was offered", () => {
    expect(validateStep(2, good(), at(2026, 11, 22))).toMatchObject({ field: "windows" });
  });
  it("step 2 refuses more than five in all", () => {
    const six = [20, 21, 22, 27, 28, 29].map((d) => new Date(at(2026, 11, d, 19)).toISOString());
    expect(validateStep(2, good({ selected: six }), now)).toMatchObject({ field: "windows", message: LIMIT_MESSAGE });
    expect(LIMIT_MESSAGE).toBe("Up to 5 times in all");
  });
  it("step 2 accepts five, two to a day", () => {
    const five = [[20, 10], [20, 19], [21, 14], [21, 19], [22, 19]].map(([d, h]) => new Date(at(2026, 11, d!, h!)).toISOString());
    expect(validateStep(2, good({ selected: five }), now)).toBeNull();
  });
  it("step 2 refuses a third time on one day", () => {
    const three = [10, 14, 19].map((h) => new Date(at(2026, 11, 21, h)).toISOString());
    expect(validateStep(2, good({ selected: three }), now)).toMatchObject({ field: "windows", message: "Up to 2 times on one day" });
  });
  it("step 3 checks headcount and the budget", () => {
    expect(validateStep(3, good({ headcount: 0 }), now)).toMatchObject({ field: "headcount" });
    expect(validateStep(3, good({ headcount: 100 }), now)).toMatchObject({ field: "headcount" });
    expect(validateStep(3, good({ budget: { kind: "other", text: "" } }), now)).toMatchObject({ field: "budget", message: BUDGET_MESSAGE });
    expect(validateStep(3, good(), now)).toBeNull();
  });
  it("ignores the budget for a plan that needs no booking", () => {
    expect(validateStep(3, good({ needsBooking: false, budget: { kind: "other", text: "nope" } }), now)).toBeNull();
  });
  it("validateAll returns the earliest problem", () => {
    expect(validateAll(good({ activity: null, selected: [] }), now)?.field).toBe("activity");
    expect(validateAll(good({ selected: [] }), now)?.field).toBe("windows");
    expect(validateAll(good(), now)).toBeNull();
  });
});

describe("the summary sentence", () => {
  const ids = ["2026-11-21T11:00:00.000Z", "2026-11-22T11:00:00.000Z", "2026-11-28T11:00:00.000Z"];
  it("describes the plan from the first pick and counts the rest", () => {
    expect(composerSummary(good({ selected: ids.slice(0, 2), headcount: 4 })))
      .toBe("Badminton · Sat 21 Nov, 7pm (+1 more) · 4 people · up to S$15 each");
    expect(composerSummary(good({ selected: ids })).includes("(+2 more)")).toBe(true);
  });
  it("names what is still to pick", () => {
    expect(composerSummary(initialState())).toBe("Pick an activity · Pick a time · 4 people · up to S$15 each");
  });
  it("is singular for one person, shows decimals, and says free plans stay free", () => {
    expect(composerSummary(good({ selected: [ids[0]!], headcount: 1, budget: { kind: "other", text: "12.5" } })))
      .toBe("Badminton · Sat 21 Nov, 7pm · 1 person · up to S$12.50 each");
    expect(composerSummary(good({ selected: [ids[0]!], needsBooking: false }))).toBe("Badminton · Sat 21 Nov, 7pm · 4 people · free, no booking");
  });
});

describe("what is sent to the API", () => {
  const now = WED;
  const picks = ["2026-11-27T11:00:00.000Z", "2026-11-21T11:00:00.000Z"];
  it("builds the exact create body, windows in preference order", () => {
    const body = createPayload(good({ selected: picks, headcount: 5 }), now);
    expect(body).toEqual({
      activity_type: "badminton",
      title: "Badminton with the group",
      preferred_windows: [
        { start: "2026-11-27T11:00:00.000Z", end: "2026-11-27T13:00:00.000Z", preference: 0 },
        { start: "2026-11-21T11:00:00.000Z", end: "2026-11-21T13:00:00.000Z", preference: 1 },
      ],
      headcount_requested: 5,
      budget_per_head_cents: 1500,
      needs_booking: true,
    });
    expect(CreateActivityRequestSchema.safeParse(body).success).toBe(true);
  });
  it("omits the budget for a free plan and sends the member's own name", () => {
    const s = withName(good({ needsBooking: false, selected: [picks[1]!] }), "  Mei's birthday ");
    const body = createPayload(s, now);
    expect(body).not.toHaveProperty("budget_per_head_cents");
    expect(body.needs_booking).toBe(false);
    expect(body.title).toBe("Mei's birthday");
  });
  it("sends Other as integer cents", () => {
    expect(createPayload(good({ budget: { kind: "other", text: "12.50" } }), now).budget_per_head_cents).toBe(1250);
  });
  it("refuses to build an incomplete plan", () => {
    expect(() => createPayload(good({ selected: [] }), now)).toThrow("Pick at least one time.");
  });
  it("votes the creator in for every window picked, in order, with the plan's version", () => {
    expect(creatorVote({ id: "r1", version: 3 }, good({ selected: [...picks, "2026-11-28T11:00:00.000Z"] })))
      .toEqual({ requestId: "r1", vote: "in", windowPrefs: [0, 1, 2], planVersion: 3 });
  });
});

describe("leaving with entries", () => {
  it("asks only once there is something to lose", () => {
    expect(hasEntries(initialState())).toBe(false);
    expect(hasEntries(good())).toBe(true);
    expect(hasEntries({ ...initialState(), name: "  " })).toBe(false);
    expect(hasEntries({ ...initialState(), name: "Mei" })).toBe(true);
  });
});
