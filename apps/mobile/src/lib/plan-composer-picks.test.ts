import { afterEach, describe, expect, it } from "vitest";
import { CreateActivityRequestSchema } from "@wibez/core";
import { sgInstant } from "./format";
import {
  chooseActivity, chooseOther, composerSummary, createPayload, creatorVote, hasEntries, initialState, pickChipLabel, titleOf,
  validateStep, withOtherText, type ComposerState,
} from "./plan-composer";

const at = (y: number, m: number, d: number, h = 12, min = 0) => sgInstant(y, m, d, h, min);
const iso = (d: number, h: number, min = 0) => new Date(at(2026, 11, d, h, min)).toISOString();
// Wednesday 18 Nov 2026, noon in Singapore.
const NOW = at(2026, 11, 18);

const good = (over: Partial<ComposerState> = {}): ComposerState => ({
  ...initialState(), activity: "badminton", selected: [iso(21, 19)], ...over,
});

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

describe("five times, in the order picked", () => {
  const five = [iso(21, 19), iso(20, 10), iso(20, 19), iso(28, 14), iso(22, 21)];

  it("sends five windows with ranks 0 to 4, exactly as picked", () => {
    const body = createPayload(good({ selected: five }), NOW);
    expect(body.preferred_windows.map((w) => w.preference)).toEqual([0, 1, 2, 3, 4]);
    expect(body.preferred_windows.map((w) => w.start)).toEqual(five);
    for (const w of body.preferred_windows) expect(Date.parse(w.end) - Date.parse(w.start)).toBe(2 * 3_600_000);
    expect(CreateActivityRequestSchema.safeParse(body).success).toBe(true);
  });

  it("the API's own schema refuses a sixth and a rank above 4", () => {
    const body = createPayload(good({ selected: five }), NOW);
    const six = { ...body, preferred_windows: [...body.preferred_windows, { ...body.preferred_windows[0]!, preference: 4 }] };
    expect(CreateActivityRequestSchema.safeParse(six).success).toBe(false);
    const rank = { ...body, preferred_windows: [{ ...body.preferred_windows[0]!, preference: 5 }] };
    expect(CreateActivityRequestSchema.safeParse(rank).success).toBe(false);
  });

  it("votes the creator in for all five, in order, and for fewer when fewer were picked", () => {
    expect(creatorVote({ id: "r1", version: 1 }, good({ selected: five }))).toEqual({
      requestId: "r1", vote: "in", windowPrefs: [0, 1, 2, 3, 4], planVersion: 1,
    });
    expect(creatorVote({ id: "r1", version: 2 }, good()).windowPrefs).toEqual([0]);
  });

  it("summarises with the rest counted", () => {
    expect(composerSummary(good({ selected: five, headcount: 5 })))
      .toBe("Badminton · Sat 21 Nov, 7pm (+4 more) · 5 people · up to S$15 each");
  });

  it("renumbers when one is removed, because the order is the array", () => {
    const after = five.filter((_, i) => i !== 1);
    expect(creatorVote({ id: "r1", version: 1 }, good({ selected: after })).windowPrefs).toEqual([0, 1, 2, 3]);
    expect(pickChipLabel(1, after[1]!)).toBe("2nd · Fri 20 Nov, 7pm–9pm");
  });

  it("labels chips in Singapore time whatever the device zone", () => {
    for (const zone of ["UTC", "America/Los_Angeles", "Pacific/Kiritimati"]) {
      process.env.TZ = zone;
      expect(pickChipLabel(0, "2026-11-21T11:00:00.000Z")).toBe("1st · Sat 21 Nov, 7pm–9pm");
      expect(pickChipLabel(4, "2026-11-22T02:30:00.000Z")).toBe("5th · Sun 22 Nov, 10:30am–12:30pm");
    }
  });
});

describe("choosing the activity", () => {
  it("a tile sets the stored value and leaves list mode", () => {
    const s = chooseActivity(initialState(), "board games");
    expect(s).toMatchObject({ activity: "board games", activityMode: "list", otherText: "" });
    expect(titleOf(s)).toBe("Board games with the group");
  });

  it("Something else chooses nothing until the text is valid", () => {
    const s = chooseOther(initialState());
    expect(s).toMatchObject({ activityMode: "other", activity: null });
    expect(validateStep(1, s, NOW)).toMatchObject({ field: "activity", message: "Enter at least 2 characters." });
    expect(validateStep(1, withOtherText(s, " a "), NOW)).toMatchObject({ field: "activity" });
  });

  it("stores the trimmed, lower-cased text and builds the title from it", () => {
    const s = withOtherText(chooseOther(initialState()), "  Padel   Doubles ");
    expect(s.activity).toBe("padel doubles");
    expect(validateStep(1, s, NOW)).toBeNull();
    expect(titleOf(s)).toBe("Padel doubles with the group");
    expect(createPayload({ ...s, selected: [iso(21, 19)] }, NOW).activity_type).toBe("padel doubles");
  });

  it("allows 50 characters and refuses 51", () => {
    expect(withOtherText(chooseOther(initialState()), "x".repeat(50)).activity).toBe("x".repeat(50));
    const long = withOtherText(chooseOther(initialState()), "x".repeat(51));
    expect(long.activity).toBeNull();
    expect(validateStep(1, long, NOW)?.message).toBe("Keep it to 50 characters or fewer.");
  });

  it("picking a tile after typing clears the typed text", () => {
    const typed = withOtherText(chooseOther(initialState()), "padel");
    expect(chooseActivity(typed, "bowling")).toMatchObject({ activity: "bowling", activityMode: "list", otherText: "" });
  });

  it("counts typed text as something worth asking about before leaving", () => {
    expect(hasEntries(withOtherText(initialState(), "pa"))).toBe(true);
    expect(hasEntries(initialState())).toBe(false);
  });

  it("the eight original tiles send exactly the strings they always did", () => {
    for (const a of ["badminton", "bowling", "karaoke", "dining", "bouldering", "futsal", "board games", "kayaking"]) {
      expect(createPayload(good({ ...chooseActivity(initialState(), a), selected: [iso(21, 19)] }), NOW).activity_type).toBe(a);
    }
  });
});
