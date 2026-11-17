import { describe, expect, it } from "vitest";
import {
  ACTIVITY_GROUPS, COMMON_ACTIVITIES, FALLBACK_ICON, activityIcon, activityKey, activityLabel, checkOtherActivity, countResults,
  isCommonActivity, resultsAnnouncement, searchActivities,
} from "./plan-activities";

describe("the catalogue", () => {
  it("keeps the eight common tiles, in order, with the strings that have always been stored", () => {
    expect([...COMMON_ACTIVITIES]).toEqual([
      "badminton", "bowling", "karaoke", "dining", "bouldering", "futsal", "board games", "kayaking",
    ]);
  });

  it("groups the longer list as specified", () => {
    const by = Object.fromEntries(ACTIVITY_GROUPS.map((g) => [g.title, g.items]));
    expect(Object.keys(by)).toEqual(["Sports", "Food", "Play", "Out"]);
    expect(by.Sports).toEqual(["badminton", "futsal", "bouldering", "kayaking", "pickleball", "tennis", "basketball", "swimming", "cycling", "hiking", "gym"]);
    expect(by.Food).toEqual(["dining", "hawker", "café", "supper", "barbecue", "steamboat"]);
    expect(by.Play).toEqual(["bowling", "karaoke", "board games", "arcade", "escape room", "movies", "mahjong"]);
    expect(by.Out).toEqual(["picnic", "beach", "museum", "shopping"]);
  });

  it("every value is lower case and fits the server's 50 characters", () => {
    for (const g of ACTIVITY_GROUPS) for (const item of g.items) {
      expect(item).toBe(item.toLowerCase());
      expect(item.length).toBeLessThanOrEqual(50);
    }
  });

  it("knows which values are common", () => {
    expect(isCommonActivity("futsal")).toBe(true);
    expect(isCommonActivity("pickleball")).toBe(false);
    expect(isCommonActivity(null)).toBe(false);
  });
});

describe("labels", () => {
  it("capitalises the first letter of a stored value", () => {
    expect(activityLabel("badminton")).toBe("Badminton");
    expect(activityLabel("board games")).toBe("Board games");
    expect(activityLabel("café")).toBe("Café");
  });
  it("shows free text and unknown values as capitalised text, not blank or raw", () => {
    expect(activityLabel("padel doubles")).toBe("Padel doubles");
    expect(activityLabel("  trx   class ")).toBe("Trx class");
    expect(activityLabel("Wall climbing")).toBe("Wall climbing");
    expect(activityLabel("zumba")).toBe("Zumba");
  });
  it("never reads as nothing", () => {
    expect(activityLabel("")).toBe("Activity");
    expect(activityLabel("   ")).toBe("Activity");
    expect(activityLabel(null)).toBe("Activity");
    expect(activityLabel(undefined)).toBe("Activity");
  });
});

describe("icons", () => {
  it("keeps the icons the eight tiles always had", () => {
    expect(COMMON_ACTIVITIES.map(activityIcon)).toEqual([
      "tennisball-outline", "bowling-ball-outline", "mic-outline", "restaurant-outline",
      "trail-sign-outline", "football-outline", "dice-outline", "boat-outline",
    ]);
  });
  it("finds the icon for the longer list, folding accents and case", () => {
    expect(activityIcon("café")).toBe("cafe-outline");
    expect(activityIcon("Cafe")).toBe("cafe-outline");
    expect(activityIcon("Escape Room")).toBe("key-outline");
    expect(activityIcon("gym")).toBe("barbell-outline");
  });
  it("uses one neutral fallback where there is no good icon, and for unknown or free text", () => {
    for (const v of ["steamboat", "mahjong", "padel", "something i typed", "", null, undefined]) expect(activityIcon(v)).toBe(FALLBACK_ICON);
  });
  it("gives every catalogue entry an icon or the fallback, never undefined", () => {
    for (const g of ACTIVITY_GROUPS) for (const item of g.items) expect(typeof activityIcon(item)).toBe("string");
  });
});

describe("search", () => {
  it("returns everything, grouped in order, for a blank query", () => {
    const all = searchActivities("   ");
    expect(all.map((g) => g.title)).toEqual(["Sports", "Food", "Play", "Out"]);
    expect(countResults(all)).toBe(28);
  });
  it("matches part of a word, ignoring case", () => {
    expect(searchActivities("BALL").flatMap((g) => g.items)).toEqual(["pickleball", "basketball"]);
  });
  it("matches across groups and keeps catalogue order inside them", () => {
    const r = searchActivities("o");
    expect(r.every((g) => g.items.length > 0)).toBe(true);
    expect(r[0]!.items).toEqual(["badminton", "bouldering"]);
    expect(r.map((g) => g.title)).toEqual(["Sports", "Food", "Play", "Out"]);
  });
  it("finds café from cafe and drops groups with no match", () => {
    expect(searchActivities("cafe")).toEqual([{ id: "food", title: "Food", items: ["café"] }]);
    expect(searchActivities("escape").map((g) => g.title)).toEqual(["Play"]);
  });
  it("lets a group's name pull in the whole group", () => {
    expect(searchActivities("food")[0]!.items).toHaveLength(6);
  });
  it("finds nothing for gibberish", () => {
    expect(searchActivities("zzz")).toEqual([]);
  });
  it("announces the count, singular and plural, and the empty case", () => {
    expect(resultsAnnouncement("cafe", searchActivities("cafe"))).toBe("1 activity");
    expect(resultsAnnouncement("ball", searchActivities("ball"))).toBe("2 activities");
    expect(resultsAnnouncement(" zzz ", [])).toBe("No activities match zzz. Use Something else to type your own.");
  });
  it("normalises keys", () => {
    expect(activityKey("  Café   Au Lait ")).toBe("cafe au lait");
  });
});

describe("something else", () => {
  it("trims, collapses spaces and lower-cases", () => {
    expect(checkOtherActivity("  Padel   Doubles ")).toEqual({ ok: true, value: "padel doubles" });
  });
  it("needs at least two characters after trimming", () => {
    expect(checkOtherActivity("")).toEqual({ ok: false, message: "Enter at least 2 characters." });
    expect(checkOtherActivity("  a  ")).toEqual({ ok: false, message: "Enter at least 2 characters." });
    expect(checkOtherActivity("ab")).toEqual({ ok: true, value: "ab" });
  });
  it("allows 50 characters and no more", () => {
    expect(checkOtherActivity("x".repeat(50)).ok).toBe(true);
    expect(checkOtherActivity("x".repeat(51))).toEqual({ ok: false, message: "Keep it to 50 characters or fewer." });
    // Spaces around the text do not count against it.
    expect(checkOtherActivity(`  ${"x".repeat(50)}  `).ok).toBe(true);
  });
});
