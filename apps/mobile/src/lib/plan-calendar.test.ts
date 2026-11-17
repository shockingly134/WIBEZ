import { afterEach, describe, expect, it } from "vitest";
import { sgInstant } from "./format";
import {
  CUSTOM_MAX, CUSTOM_MIN, DAY_LIMIT_MESSAGE, MAX_PER_DAY, MAX_WINDOWS, PRESETS, RANGE_DAYS, TOTAL_LIMIT_MESSAGE, addDays,
  blockedMessage, buildMonth, calendarRange, customFloor, customSlot, dayKey, dayLabel, dayName, dayOf, dayState, firstCustomMinutes,
  firstOpenDay, firstOpenDayIn, hitSlopFor, monthsInRange, moveDay, parseDayKey, pickSlot, picksByDay, removePick, shiftMonth,
  slotsForDay, stepCustom, windowEnd, type CalendarDay,
} from "./plan-calendar";

const at = (y: number, m: number, d: number, h = 12, min = 0) => sgInstant(y, m, d, h, min);
const iso = (y: number, m: number, d: number, h: number, min = 0) => new Date(at(y, m, d, h, min)).toISOString();
// Wednesday 18 November 2026, noon in Singapore.
const NOW = at(2026, 11, 18);
const ymd = (y: number, m: number, d: number) => ({ year: y, month: m, day: d });

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => { if (ORIGINAL_TZ === undefined) delete process.env.TZ; else process.env.TZ = ORIGINAL_TZ; });

const days = (m: ReturnType<typeof buildMonth>) => m.weeks.flat().filter((d): d is CalendarDay => d !== null);

describe("the range", () => {
  it("runs from today to eight weeks ahead, both included", () => {
    const r = calendarRange(NOW);
    expect(r.firstKey).toBe("2026-11-18");
    expect(r.lastKey).toBe("2027-01-13");
    expect(RANGE_DAYS).toBe(56);
  });

  it("lists every month it touches: November into January across the year end", () => {
    expect(monthsInRange(NOW)).toEqual([{ year: 2026, month: 11 }, { year: 2026, month: 12 }, { year: 2027, month: 1 }]);
  });

  it("is a single month early in a month with room to spare, and ends mid-month otherwise", () => {
    // 1 Feb 2027 + 56 days = 29 Mar: February, March.
    expect(monthsInRange(at(2027, 2, 1)).map((m) => `${m.year}-${m.month}`)).toEqual(["2027-2", "2027-3"]);
    // 29 Dec 2026 + 56 = 23 Feb 2027.
    expect(monthsInRange(at(2026, 12, 29)).map((m) => `${m.year}-${m.month}`)).toEqual(["2026-12", "2027-1", "2027-2"]);
  });

  it("reads today in Singapore, not UTC", () => {
    // 00:30 Thursday 19 Nov in Singapore is still Wednesday 16:30 UTC.
    expect(calendarRange(at(2026, 11, 19, 0, 30)).firstKey).toBe("2026-11-19");
    // 23:30 Wednesday in Singapore is 15:30 UTC the same day.
    expect(calendarRange(at(2026, 11, 18, 23, 30)).firstKey).toBe("2026-11-18");
  });
});

describe("the month grid", () => {
  const nov = buildMonth(2026, 11, NOW);

  it("starts weeks on Monday: 1 November 2026 is a Sunday, so the first row has six blanks", () => {
    expect(nov.weeks[0]!.slice(0, 6).every((c) => c === null)).toBe(true);
    expect(nov.weeks[0]![6]).toMatchObject({ day: 1 });
    expect(nov.weeks.every((w) => w.length === 7)).toBe(true);
    expect(nov.title).toBe("November 2026");
  });

  it("puts a Monday first: 1 February 2027 is a Monday, with no blanks before it", () => {
    expect(buildMonth(2027, 2, at(2027, 2, 1)).weeks[0]![0]).toMatchObject({ day: 1 });
  });

  it("disables past days, marks today, and leaves the rest open", () => {
    const byDay = new Map(days(nov).map((d) => [d.day, d]));
    expect(byDay.get(17)!.state).toBe("past");
    expect(byDay.get(1)!.state).toBe("past");
    expect(byDay.get(18)).toMatchObject({ state: "open", isToday: true });
    expect(byDay.get(19)!.isToday).toBe(false);
    expect(byDay.get(30)!.state).toBe("open");
    expect(days(nov).filter((d) => d.isToday)).toHaveLength(1);
  });

  it("ends the range mid-January: later days are disabled, the 13th is the last open one", () => {
    const jan = buildMonth(2027, 1, NOW);
    const byDay = new Map(days(jan).map((d) => [d.day, d]));
    expect(byDay.get(13)!.state).toBe("open");
    expect(byDay.get(14)!.state).toBe("later");
    expect(byDay.get(31)!.state).toBe("later");
    expect(jan.weeks[0]!.filter((c) => c === null)).toHaveLength(4); // 1 Jan 2027 is a Friday
  });

  it("has the right number of days in each month, leap years included", () => {
    expect(days(buildMonth(2028, 2, at(2028, 2, 1)))).toHaveLength(29);
    expect(days(buildMonth(2027, 2, at(2027, 2, 1)))).toHaveLength(28);
    expect(days(buildMonth(2026, 12, NOW))).toHaveLength(31);
  });

  it("can page between months only within the range", () => {
    expect(nov).toMatchObject({ hasPrev: false, hasNext: true });
    expect(buildMonth(2026, 12, NOW)).toMatchObject({ hasPrev: true, hasNext: true });
    expect(buildMonth(2027, 1, NOW)).toMatchObject({ hasPrev: true, hasNext: false });
    expect(shiftMonth({ year: 2026, month: 12 }, 1, NOW)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2027, month: 1 }, 1, NOW)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth({ year: 2026, month: 11 }, -1, NOW)).toEqual({ year: 2026, month: 11 });
  });

  it("closes today once the last possible start has gone", () => {
    expect(dayState(ymd(2026, 11, 18), at(2026, 11, 18, 21, 29))).toBe("open");
    expect(dayState(ymd(2026, 11, 18), at(2026, 11, 18, 21, 30))).toBe("closed");
    expect(dayState(ymd(2026, 11, 18), at(2026, 11, 18, 23, 0))).toBe("closed");
    expect(dayState(ymd(2026, 11, 19), at(2026, 11, 18, 23, 0))).toBe("open");
    expect(firstOpenDay(at(2026, 11, 18, 23, 0))).toBe("2026-11-19");
    expect(firstOpenDay(NOW)).toBe("2026-11-18");
  });

  it("names the first open day of a month for keyboard focus", () => {
    expect(firstOpenDayIn(nov)).toBe("2026-11-18");
    expect(firstOpenDayIn(buildMonth(2026, 12, NOW))).toBe("2026-12-01");
  });
});

describe("day labels", () => {
  const nov = buildMonth(2026, 11, NOW);
  const find = (d: number) => days(nov).find((x) => x.day === d)!;

  it("reads in full, with the picks", () => {
    expect(dayLabel(find(21), 0)).toBe("Saturday 21 November");
    expect(dayLabel(find(21), 1)).toBe("Saturday 21 November, 1 time picked");
    expect(dayLabel(find(21), 2)).toBe("Saturday 21 November, 2 times picked");
  });
  it("says unavailable for a past day, and so for any day that cannot be picked", () => {
    expect(dayLabel(find(20 - 5), 0)).toBe("Sunday 15 November, unavailable");
    expect(dayLabel(days(buildMonth(2027, 1, NOW)).find((x) => x.day === 20)!, 0)).toBe("Wednesday 20 January, unavailable");
  });
  it("says today", () => {
    expect(dayLabel(find(18), 0)).toBe("Wednesday 18 November, today");
    expect(dayLabel(find(18), 1)).toBe("Wednesday 18 November, today, 1 time picked");
  });
  it("names days from the calendar, not a locale", () => {
    expect(dayName(ymd(2026, 12, 31))).toBe("Thursday 31 December");
  });
});

describe("keyboard movement", () => {
  it("moves a day or a week at a time and crosses month ends", () => {
    expect(moveDay("2026-11-21", 1, NOW)).toBe("2026-11-22");
    expect(moveDay("2026-11-21", 7, NOW)).toBe("2026-11-28");
    expect(moveDay("2026-11-30", 1, NOW)).toBe("2026-12-01");
    expect(moveDay("2026-12-31", 1, NOW)).toBe("2027-01-01");
  });
  it("stops at today and at the end of the range", () => {
    expect(moveDay("2026-11-18", -1, NOW)).toBeNull();
    expect(moveDay("2026-11-20", -7, NOW)).toBeNull();
    expect(moveDay("2027-01-13", 1, NOW)).toBeNull();
    expect(moveDay("2027-01-10", 7, NOW)).toBeNull();
  });
  it("steps over today when its last start has gone", () => {
    expect(moveDay("2026-11-19", -1, at(2026, 11, 18, 22))).toBeNull();
  });
});

describe("slots on a day", () => {
  const d = ymd(2026, 11, 21);

  it("offers the four presets with their ranges", () => {
    const slots = slotsForDay(d, NOW);
    expect(slots.map((s) => [s.name, s.range])).toEqual([
      ["Morning", "10am–12pm"], ["Afternoon", "2pm–4pm"], ["Evening", "7pm–9pm"], ["Late", "9pm–11pm"],
    ]);
    expect(slots.map((s) => s.id)).toEqual([
      "2026-11-21T02:00:00.000Z", "2026-11-21T06:00:00.000Z", "2026-11-21T11:00:00.000Z", "2026-11-21T13:00:00.000Z",
    ]);
    for (const s of slots) expect(Date.parse(s.end) - Date.parse(s.id)).toBe(2 * 3_600_000);
    expect(slots.every((s) => !s.past)).toBe(true);
    expect(PRESETS).toHaveLength(4);
  });

  it("marks slots whose start has passed in Singapore, strictly", () => {
    const today = ymd(2026, 11, 18);
    const late = (h: number, min = 0) => slotsForDay(today, at(2026, 11, 18, h, min)).map((s) => s.past);
    expect(late(9, 59)).toEqual([false, false, false, false]);
    expect(late(10, 0)).toEqual([true, false, false, false]);
    expect(late(15)).toEqual([true, true, false, false]);
    expect(late(19, 1)).toEqual([true, true, true, false]);
    expect(late(21, 0)).toEqual([true, true, true, true]);
  });

  it("leaves only Other time when it is late in the evening: today's slots are all disabled", () => {
    const now = at(2026, 11, 18, 21, 10);
    expect(slotsForDay(ymd(2026, 11, 18), now).every((s) => s.past)).toBe(true);
    expect(dayState(ymd(2026, 11, 18), now)).toBe("open");
    expect(customFloor(ymd(2026, 11, 18), now)).toBe(21 * 60 + 30);
    expect(customSlot(ymd(2026, 11, 18), CUSTOM_MAX, now).past).toBe(false);
  });

  it("builds an other time on the half hour, ending two hours later", () => {
    const s = customSlot(d, 13 * 60 + 30, NOW);
    expect(s).toMatchObject({ id: "2026-11-21T05:30:00.000Z", end: "2026-11-21T07:30:00.000Z", name: null, range: "1:30pm–3:30pm" });
    expect(windowEnd(s.id)).toBe(s.end);
  });

  it("calls an other time that matches a preset by its preset name", () => {
    expect(customSlot(d, 19 * 60, NOW).name).toBe("Evening");
  });

  it("steps in half hours between 6am and 9:30pm", () => {
    expect(stepCustom(12 * 60, 1)).toBe(12 * 60 + 30);
    expect(stepCustom(12 * 60, -1)).toBe(11 * 60 + 30);
    expect(stepCustom(CUSTOM_MIN, -1)).toBe(CUSTOM_MIN);
    expect(stepCustom(CUSTOM_MAX, 1)).toBe(CUSTOM_MAX);
    expect(stepCustom(13 * 60, -1, 13 * 60)).toBe(13 * 60);
  });

  it("starts at midday, or at the first half hour still ahead today", () => {
    expect(firstCustomMinutes(d, NOW)).toBe(12 * 60);
    expect(firstCustomMinutes(ymd(2026, 11, 18), at(2026, 11, 18, 9))).toBe(12 * 60);
    expect(firstCustomMinutes(ymd(2026, 11, 18), at(2026, 11, 18, 14, 10))).toBe(14 * 60 + 30);
    expect(firstCustomMinutes(ymd(2026, 11, 18), at(2026, 11, 18, 14, 30))).toBe(15 * 60);
    expect(customFloor(ymd(2026, 11, 18), at(2026, 11, 18, 5, 0))).toBe(CUSTOM_MIN);
    expect(customFloor(ymd(2026, 11, 19), NOW)).toBe(CUSTOM_MIN);
  });
});

describe("picking within the limits", () => {
  const sat = slotsForDay(ymd(2026, 11, 21), NOW).map((s) => s.id);
  const sun = slotsForDay(ymd(2026, 11, 22), NOW).map((s) => s.id);
  const fri = slotsForDay(ymd(2026, 11, 20), NOW).map((s) => s.id);

  it("adds in the order tapped, and tapping again removes", () => {
    let sel: string[] = [];
    for (const id of [sat[2]!, sun[0]!, sat[0]!]) sel = pickSlot(sel, id, NOW).selected;
    expect(sel).toEqual([sat[2], sun[0], sat[0]]);
    expect(pickSlot(sel, sun[0]!, NOW)).toEqual({ selected: [sat[2], sat[0]], blocked: null });
  });

  it("allows two a day and says so when a third is tapped, changing nothing", () => {
    const two = [sat[0]!, sat[2]!];
    const r = pickSlot(two, sat[3]!, NOW);
    expect(r).toEqual({ selected: two, blocked: "day" });
    expect(blockedMessage("day")).toBe("Up to 2 times on one day");
    expect(DAY_LIMIT_MESSAGE).toBe("Up to 2 times on one day");
    expect(MAX_PER_DAY).toBe(2);
  });

  it("allows five in all and says so on a sixth", () => {
    const five = [fri[0]!, fri[2]!, sat[0]!, sat[2]!, sun[0]!];
    expect(five).toHaveLength(MAX_WINDOWS);
    expect(pickSlot(five, sun[2]!, NOW)).toEqual({ selected: five, blocked: "total" });
    expect(blockedMessage("total")).toBe("Up to 5 times in all");
    expect(TOTAL_LIMIT_MESSAGE).toBe("Up to 5 times in all");
  });

  it("names the day limit first when both apply", () => {
    const five = [sat[0]!, sat[2]!, sun[0]!, sun[2]!, fri[0]!];
    expect(pickSlot(five, sat[3]!, NOW).blocked).toBe("day");
  });

  it("removing one frees the limit, and the rest keep their order", () => {
    const five = [fri[0]!, fri[2]!, sat[0]!, sat[2]!, sun[0]!];
    const four = removePick(five, 1);
    expect(four).toEqual([fri[0], sat[0], sat[2], sun[0]]);
    expect(pickSlot(four, sun[2]!, NOW).selected).toEqual([...four, sun[2]]);
  });

  it("refuses a start that has already passed, but always lets a pick be removed", () => {
    const today = slotsForDay(ymd(2026, 11, 18), NOW).map((s) => s.id)[0]!; // 10am, already gone at noon
    expect(pickSlot([], today, NOW)).toEqual({ selected: [], blocked: "past" });
    expect(pickSlot([today], today, NOW)).toEqual({ selected: [], blocked: null });
  });

  it("counts picks per Singapore day, even across the UTC date line", () => {
    // 1am Saturday in Singapore is 5pm Friday UTC.
    const early = iso(2026, 11, 21, 1);
    expect(early.startsWith("2026-11-20")).toBe(true);
    expect(picksByDay([early, sat[2]!, sun[0]!])).toEqual({ "2026-11-21": 2, "2026-11-22": 1 });
  });
});

describe("touch targets", () => {
  it("adds reach on each side when a column is narrower than 48", () => {
    expect(hitSlopFor(49)).toBe(0);
    expect(hitSlopFor(48)).toBe(0);
    expect(hitSlopFor(46.9)).toBe(1); // 360 px phone
    expect(hitSlopFor(41)).toBe(4);   // 320 px phone
  });
});

describe("day arithmetic", () => {
  it("adds days across month and year ends", () => {
    expect(addDays(ymd(2026, 12, 31), 1)).toEqual(ymd(2027, 1, 1));
    expect(addDays(ymd(2028, 2, 28), 1)).toEqual(ymd(2028, 2, 29));
    expect(addDays(ymd(2026, 11, 18), -18)).toEqual(ymd(2026, 10, 31));
  });
  it("round-trips keys", () => {
    expect(parseDayKey(dayKey(ymd(2026, 3, 5)))).toEqual(ymd(2026, 3, 5));
    expect(dayKey(ymd(2026, 3, 5))).toBe("2026-03-05");
    expect(dayOf(at(2026, 11, 18, 0, 5))).toEqual(ymd(2026, 11, 18));
  });
});

describe("the same result in any device timezone", () => {
  it.each(["UTC", "America/Los_Angeles", "Asia/Tokyo", "Pacific/Kiritimati", "Pacific/Pago_Pago"])("%s", (zone) => {
    process.env.TZ = zone;
    // Prove the process zone really changed, so the assertions mean something.
    expect(new Date(2026, 10, 18, 12).getTimezoneOffset()).toBe(
      { UTC: 0, "America/Los_Angeles": 480, "Asia/Tokyo": -540, "Pacific/Kiritimati": -840, "Pacific/Pago_Pago": 660 }[zone],
    );
    expect(monthsInRange(NOW)).toHaveLength(3);
    const month = buildMonth(2026, 11, NOW);
    expect(days(month).find((x) => x.isToday)!.day).toBe(18);
    expect(days(month).filter((x) => x.state === "past")).toHaveLength(17);
    expect(slotsForDay(ymd(2026, 11, 21), NOW).map((s) => s.id)).toEqual([
      "2026-11-21T02:00:00.000Z", "2026-11-21T06:00:00.000Z", "2026-11-21T11:00:00.000Z", "2026-11-21T13:00:00.000Z",
    ]);
    expect(customSlot(ymd(2026, 11, 21), 19 * 60 + 30, NOW).id).toBe("2026-11-21T11:30:00.000Z");
    expect(slotsForDay(ymd(2026, 11, 18), at(2026, 11, 18, 15)).map((s) => s.past)).toEqual([true, true, false, false]);
    expect(picksByDay(["2026-11-20T17:00:00.000Z"])).toEqual({ "2026-11-21": 1 });
    expect(firstOpenDay(at(2026, 11, 18, 23, 0))).toBe("2026-11-19");
  });
});
