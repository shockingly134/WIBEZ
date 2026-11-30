import { describe, expect, it } from "vitest";
import { activityCoverKey, dateTile, goingLabel, stripPlans, upcomingWhen } from "./upcoming-plans";

// 10:00 Singapore time on Tue 1 Dec 2026.
const NOW = Date.parse("2026-12-01T02:00:00Z");

describe("when an upcoming plan happens, in Singapore days", () => {
  it("says Today, Tomorrow or In N days, then the time", () => {
    expect(upcomingWhen({ start: "2026-12-01T11:00:00Z", end: "2026-12-01T13:00:00Z" }, NOW).relative).toBe("Today");
    expect(upcomingWhen({ start: "2026-12-01T17:00:00Z", end: "2026-12-01T19:00:00Z" }, NOW).relative).toBe("Tomorrow"); // 1am SGT on the 2nd
    expect(upcomingWhen({ start: "2026-12-05T11:00:00Z", end: "2026-12-05T13:00:00Z" }, NOW).relative).toBe("In 4 days");
  });

  it("uses Singapore's date, not the device's, across midnight UTC", () => {
    // 23:30 SGT on the 1st is still today in Singapore, though it is the 1st 15:30 UTC.
    expect(upcomingWhen({ start: "2026-12-01T15:30:00Z", end: "2026-12-01T17:00:00Z" }, NOW).relative).toBe("Today");
  });

  it("gives the time range in Singapore time", () => {
    expect(upcomingWhen({ start: "2026-12-05T11:00:00Z", end: "2026-12-05T13:00:00Z" }, NOW).range).toMatch(/7pm.*9pm/);
  });
});

describe("plans behind the chat's Active plans button", () => {
  const windows = (start: string, end: string) => [{ start, end, preference: 0 }];
  const base = { selected_window_index: 0, decided_at: null as string | null };
  const p = (id: string, status: string, start: string, end: string) => ({ id, status, preferred_windows: windows(start, end), ...base });

  it("lists upcoming plans first, soonest first, then plans still being organised in their order", () => {
    const plans = [
      p("voting", "voting", "2026-12-10T11:00:00Z", "2026-12-10T13:00:00Z"),
      p("later", "booked", "2026-12-09T11:00:00Z", "2026-12-09T13:00:00Z"),
      p("quote", "quoted", "2026-12-08T11:00:00Z", "2026-12-08T13:00:00Z"),
      p("sooner", "self_serve", "2026-12-03T11:00:00Z", "2026-12-03T13:00:00Z"),
    ];
    expect(stripPlans(plans, NOW).map((x) => x.id)).toEqual(["sooner", "later", "voting", "quote"]);
  });

  it("leaves out closed plans and plans whose time has ended", () => {
    const plans = [
      p("cancelled", "cancelled", "2026-12-10T11:00:00Z", "2026-12-10T13:00:00Z"),
      p("done", "booked", "2026-11-20T11:00:00Z", "2026-11-20T13:00:00Z"),
    ];
    expect(stripPlans(plans, NOW)).toEqual([]);
  });
});

describe("the Upcoming card", () => {
  it("shows the Singapore date as a month and day tile, and the weekday with the times", () => {
    // 23:30 SGT on Sat 5 Dec is still the 5th, though it is the 5th 15:30 UTC.
    expect(dateTile({ start: "2026-12-05T15:30:00Z", end: "2026-12-05T17:30:00Z" }))
      .toEqual({ month: "Dec", day: 5, when: "Sat, 11:30pm–1:30am" });
    expect(dateTile({ start: "2026-12-05T11:00:00Z", end: "2026-12-05T13:00:00Z" }).when).toBe("Sat, 7pm–9pm");
  });

  it("picks a cover only when one of the activity photos really fits", () => {
    expect(activityCoverKey("Bowling on Saturday", "bowling")).toBe("bowling");
    expect(activityCoverKey("Board games night", "board_games")).toBe("cafe");
    expect(activityCoverKey("Friday dinner", "food")).toBe("dinner");
    expect(activityCoverKey("KTV after work", "karaoke")).toBe("karaoke");
    expect(activityCoverKey("Cycling on Saturday", "cycling")).toBeNull();
    expect(activityCoverKey("Badminton", "badminton")).toBeNull();
  });

  it("says who is going in words", () => {
    expect(goingLabel(1)).toBe("1 going");
    expect(goingLabel(4)).toBe("4 going");
  });
});
