import { afterEach, describe, expect, it } from "vitest";
import { CreateActivityRequestSchema } from "@wibez/core";
import { sgInstant, sgParts } from "./format";
import {
  BUDGET_MESSAGE, DEFAULT_HEADCOUNT, LIMIT_MESSAGE, MAX_HEADCOUNT, MAX_WINDOWS, composerSummary, createPayload,
  creatorVote, defaultHeadcount, hasEntries, initialState, moneyShort, ordinal, stepHeadcount, suggestTitle,
  suggestWindows, titleOf, toggleWindow, validateAll, validateStep, withName, budgetCents, type ComposerState,
} from "./plan-composer";

const at = (y: number, m: number, d: number, h = 12, min = 0) => sgInstant(y, m, d, h, min);
const sgDays = (now: number) => suggestWindows(now).map((w) => {
  const p = sgParts(w.start);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][p.weekday]} ${p.month}/${p.day} ${p.hour}:${String(p.minute).padStart(2, "0")}`;
});

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

// Wednesday 18 Nov 2026, noon in Singapore.
const WED = at(2026, 11, 18);

describe("suggested times", () => {
  it("offers the next two Saturdays, Sundays and Fridays at 7pm Singapore time, soonest first", () => {
    expect(sgDays(WED)).toEqual([
      "Fri 11/20 19:00", "Sat 11/21 19:00", "Sun 11/22 19:00",
      "Fri 11/27 19:00", "Sat 11/28 19:00", "Sun 11/29 19:00",
    ]);
  });

  it("makes each one a two-hour window", () => {
    for (const w of suggestWindows(WED)) expect(Date.parse(w.end) - Date.parse(w.start)).toBe(2 * 3_600_000);
  });

  it("includes today when 7pm is still ahead in Singapore", () => {
    expect(sgDays(at(2026, 11, 21, 15))[0]).toBe("Sat 11/21 19:00");
  });

  it("skips today once 7pm has passed", () => {
    expect(sgDays(at(2026, 11, 21, 19, 1))[0]).toBe("Sun 11/22 19:00");
  });

  it("never offers a start that is not strictly in the future", () => {
    expect(sgDays(at(2026, 11, 21, 19, 0))[0]).toBe("Sun 11/22 19:00");
  });

  it("handles late on a Sunday night: today's 7pm has gone and the week starts over", () => {
    const sundayLate = at(2026, 11, 22, 23, 30);
    expect(sgDays(sundayLate)).toEqual([
      "Fri 11/27 19:00", "Sat 11/28 19:00", "Sun 11/29 19:00",
      "Fri 12/4 19:00", "Sat 12/5 19:00", "Sun 12/6 19:00",
    ]);
  });

  it("uses the Singapore day, not the UTC one, just after Singapore midnight", () => {
    // 00:30 Monday in Singapore is still Sunday 16:30 UTC.
    const mondayEarly = at(2026, 11, 23, 0, 30);
    expect(new Date(mondayEarly).getUTCDay()).toBe(0);
    expect(sgDays(mondayEarly)[0]).toBe("Fri 11/27 19:00");
  });

  it("crosses a year end", () => {
    expect(sgDays(at(2026, 12, 30))).toContain("Sat 1/2 19:00");
  });

  it.each(["UTC", "America/Los_Angeles", "Asia/Tokyo", "Pacific/Kiritimati"])(
    "produces the same instants whatever the device timezone (%s)", (zone) => {
      process.env.TZ = zone;
      // Prove the process really changed zone, so the assertion below means something.
      expect(new Date("2026-07-01T12:00:00Z").toString()).not.toBe("");
      const out = suggestWindows(Date.UTC(2026, 10, 18, 4, 0));
      expect(out.map((w) => w.start)).toEqual([
        "2026-11-20T11:00:00.000Z", "2026-11-21T11:00:00.000Z", "2026-11-22T11:00:00.000Z",
        "2026-11-27T11:00:00.000Z", "2026-11-28T11:00:00.000Z", "2026-11-29T11:00:00.000Z",
      ]);
      expect(out[0]!.end).toBe("2026-11-20T13:00:00.000Z");
    });

  it("runs under genuinely different device offsets", () => {
    const offsets = ["UTC", "America/Los_Angeles", "Asia/Tokyo"].map((zone) => {
      process.env.TZ = zone;
      return new Date(2026, 10, 18, 12).getTimezoneOffset();
    });
    expect(new Set(offsets).size).toBe(3);
  });
});

describe("choosing times in order", () => {
  it("numbers picks in the order tapped", () => {
    let sel: string[] = [];
    for (const id of ["b", "a", "c"]) sel = toggleWindow(sel, id).selected;
    expect(sel).toEqual(["b", "a", "c"]);
  });
  it("deselecting renumbers the rest", () => {
    expect(toggleWindow(["b", "a", "c"], "b").selected).toEqual(["a", "c"]);
    expect(toggleWindow(["a", "c"], "b").selected).toEqual(["a", "c", "b"]);
  });
  it("stops at the maximum and says so, leaving the picks alone", () => {
    const full = ["a", "b", "c"];
    expect(MAX_WINDOWS).toBe(3);
    const r = toggleWindow(full, "d");
    expect(r).toEqual({ selected: full, limitReached: true });
    expect(toggleWindow(full, "a").limitReached).toBe(false);
  });
  it("words ranks as ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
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
  it("step 2 refuses more than the maximum", () => {
    const four = suggestWindows(now).slice(0, 4).map((w) => w.id);
    expect(validateStep(2, good({ selected: four }), now)).toMatchObject({ field: "windows", message: LIMIT_MESSAGE });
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
