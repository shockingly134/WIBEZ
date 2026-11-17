import { sgClock, sgCompactRange, sgInstant, sgParts } from "./format";

/**
 * The calendar behind the composer's "When" step: which days can be picked,
 * the time slots on a day, the limits on how many a plan may offer, and how
 * picks are ordered. Everything is Singapore wall-clock arithmetic through the
 * helpers in `format.ts`; nothing here reads the device's timezone, so every
 * result is the same on any phone. No React, no network.
 */

/* ── Limits ───────────────────────────────────────────────────────────────── */

/**
 * The API accepts at most five windows per plan and ranks them 0 to 4
 * (MAX_PREFERRED_WINDOWS in @wibez/core).
 */
export const MAX_WINDOWS = 5;
export const MAX_PER_DAY = 2;
/** Today through eight weeks ahead, both ends included. */
export const RANGE_DAYS = 56;

export const TOTAL_LIMIT_MESSAGE = `Up to ${MAX_WINDOWS} times in all`;
export const DAY_LIMIT_MESSAGE = `Up to ${MAX_PER_DAY} times on one day`;

/** Same two hours the form has always used. */
export const WINDOW_HOURS = 2;
const HOUR_MS = 3_600_000;

/** A time option's id is its start instant, so it stays stable across renders. */
export const windowEnd = (startIso: string) => new Date(Date.parse(startIso) + WINDOW_HOURS * HOUR_MS).toISOString();

/* ── Days ─────────────────────────────────────────────────────────────────── */

export type Ymd = { year: number; month: number; day: number };
/** "2026-11-21". Zero-padded, so keys sort the same as the dates they name. */
export type DayKey = string;

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = ({ year, month, day }: Ymd): DayKey => `${year}-${pad(month)}-${pad(day)}`;
export const parseDayKey = (key: DayKey): Ymd => {
  const [year, month, day] = key.split("-").map(Number);
  return { year: year!, month: month!, day: day! };
};
/** The Singapore calendar day an instant falls on. */
export const dayOf = (at: number | string | Date): Ymd => {
  const p = sgParts(at);
  return { year: p.year, month: p.month, day: p.day };
};

/** Calendar arithmetic on the proleptic Gregorian calendar, in UTC so no device zone enters. */
export function addDays(d: Ymd, n: number): Ymd {
  const x = new Date(Date.UTC(d.year, d.month - 1, d.day + n));
  return { year: x.getUTCFullYear(), month: x.getUTCMonth() + 1, day: x.getUTCDate() };
}
/** 0 is Sunday. */
export const weekdayOf = (d: Ymd) => new Date(Date.UTC(d.year, d.month - 1, d.day)).getUTCDay();
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
export const weekdayName = (weekday: number) => WEEKDAYS[weekday]!;
/** Monday first, as the calendar is laid out. */
export const WEEK_HEADERS = [1, 2, 3, 4, 5, 6, 0].map((w) => ({ full: WEEKDAYS[w]!, short: WEEKDAYS[w]!.charAt(0) }));
export const monthTitle = (year: number, month: number) => `${MONTHS[month - 1]} ${year}`;

/** "Saturday 21 November". */
export const dayName = (d: Ymd) => `${WEEKDAYS[weekdayOf(d)]} ${d.day} ${MONTHS[d.month - 1]}`;
/** "Sat 21 Nov", for the heading above a day's slots. */
export const dayShort = (d: Ymd) => `${WEEKDAYS[weekdayOf(d)]!.slice(0, 3)} ${d.day} ${MONTHS[d.month - 1]!.slice(0, 3)}`;

/* ── Time slots ───────────────────────────────────────────────────────────── */

export type Preset = { id: "morning" | "afternoon" | "evening" | "late"; name: string; startMinutes: number };
export const PRESETS: readonly Preset[] = [
  { id: "morning", name: "Morning", startMinutes: 10 * 60 },
  { id: "afternoon", name: "Afternoon", startMinutes: 14 * 60 },
  { id: "evening", name: "Evening", startMinutes: 19 * 60 },
  { id: "late", name: "Late", startMinutes: 21 * 60 },
];

/** "Other time" starts on the hour or half hour, from 6am to 9:30pm, so it always ends the same day. */
export const CUSTOM_MIN = 6 * 60;
export const CUSTOM_MAX = 21 * 60 + 30;
export const CUSTOM_STEP = 30;

export type Slot = {
  /** The start instant, ISO; this is what a pick stores. */
  id: string;
  end: string;
  minutes: number;
  /** "Evening" for a preset, null for a time of the member's choosing. */
  name: string | null;
  /** "7pm–9pm". */
  range: string;
  /** Its start is not in the future in Singapore, so it cannot be picked. */
  past: boolean;
};

const clockOf = (minutes: number) => sgClock({ hour: Math.floor(minutes / 60), minute: minutes % 60 });
export const rangeText = (startMinutes: number) => `${clockOf(startMinutes)}–${clockOf(startMinutes + WINDOW_HOURS * 60)}`;

export const slotStart = (d: Ymd, minutes: number) => sgInstant(d.year, d.month, d.day, Math.floor(minutes / 60), minutes % 60);

function slotAt(d: Ymd, minutes: number, name: string | null, now: number): Slot {
  const start = slotStart(d, minutes);
  const id = new Date(start).toISOString();
  return { id, end: windowEnd(id), minutes, name, range: rangeText(minutes), past: start <= now };
}

/** The four presets for a day. Past ones are returned, marked, so the list never reshuffles. */
export const slotsForDay = (d: Ymd, now: number): Slot[] => PRESETS.map((p) => slotAt(d, p.startMinutes, p.name, now));
export const customSlot = (d: Ymd, minutes: number, now: number): Slot => {
  const preset = PRESETS.find((p) => p.startMinutes === minutes);
  return slotAt(d, minutes, preset?.name ?? null, now);
};

/** The earliest "Other time" start on a day: 6am, or for today the first half hour still ahead. */
export function customFloor(d: Ymd, now: number): number {
  if (slotStart(d, CUSTOM_MIN) > now) return CUSTOM_MIN;
  const p = sgParts(now);
  const next = (Math.floor((p.hour * 60 + p.minute) / CUSTOM_STEP) + 1) * CUSTOM_STEP;
  return Math.min(CUSTOM_MAX, Math.max(CUSTOM_MIN, next));
}

/** One step, earlier or later, kept between the floor and 9:30pm. */
export const stepCustom = (minutes: number, delta: 1 | -1, floor: number = CUSTOM_MIN) =>
  Math.min(CUSTOM_MAX, Math.max(floor, minutes + delta * CUSTOM_STEP));

/** Where "Other time" starts for a day: midday, or the floor when midday has gone. */
export const firstCustomMinutes = (d: Ymd, now: number) => Math.max(12 * 60, customFloor(d, now));

/* ── The calendar ─────────────────────────────────────────────────────────── */

export type DayState = "open" | "past" | "later" | "closed";
export type CalendarDay = Ymd & {
  key: DayKey;
  isToday: boolean;
  /**
   * open: has a time still ahead; past: before today; later: beyond the eight
   * weeks; closed: today, but the last start of the day has gone.
   */
  state: DayState;
};
export type CalendarMonth = {
  year: number; month: number; title: string;
  /** Monday-first rows of seven; null is a blank cell outside the month. */
  weeks: (CalendarDay | null)[][];
  hasPrev: boolean; hasNext: boolean;
};

export function calendarRange(now: number) {
  const first = dayOf(now);
  const last = addDays(first, RANGE_DAYS);
  return { first, last, firstKey: dayKey(first), lastKey: dayKey(last) };
}

export function dayState(d: Ymd, now: number): DayState {
  const { firstKey, lastKey } = calendarRange(now);
  const key = dayKey(d);
  if (key < firstKey) return "past";
  if (key > lastKey) return "later";
  return slotStart(d, CUSTOM_MAX) > now ? "open" : "closed";
}
export const isDayOpen = (d: Ymd, now: number) => dayState(d, now) === "open";

/** Every month the range touches, in order. */
export function monthsInRange(now: number): { year: number; month: number }[] {
  const { first, last } = calendarRange(now);
  const out: { year: number; month: number }[] = [];
  let year = first.year, month = first.month;
  while (year < last.year || (year === last.year && month <= last.month)) {
    out.push({ year, month });
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return out;
}

export function buildMonth(year: number, month: number, now: number): CalendarMonth {
  const months = monthsInRange(now);
  const at = months.findIndex((m) => m.year === year && m.month === month);
  const todayKey = dayKey(dayOf(now));
  const lead = (weekdayOf({ year, month, day: 1 }) + 6) % 7;
  const cells: (CalendarDay | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysInMonth(year, month); day++) {
    const d = { year, month, day };
    const key = dayKey(d);
    cells.push({ ...d, key, isToday: key === todayKey, state: dayState(d, now) });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (CalendarDay | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return { year, month, title: monthTitle(year, month), weeks, hasPrev: at > 0, hasNext: at >= 0 && at < months.length - 1 };
}

/** The month before or after, or the same one when the range stops there. */
export function shiftMonth(ym: { year: number; month: number }, delta: 1 | -1, now: number) {
  const months = monthsInRange(now);
  const at = months.findIndex((m) => m.year === ym.year && m.month === ym.month);
  return months[Math.min(months.length - 1, Math.max(0, (at < 0 ? 0 : at) + delta))]!;
}

/** The first day that can be picked: today, or tomorrow once today's last start has gone. */
export function firstOpenDay(now: number): DayKey | null {
  const { first, firstKey } = calendarRange(now);
  return isDayOpen(first, now) ? firstKey : moveDay(firstKey, 1, now);
}

/** The first pickable day in a month, which is where keyboard focus rests until a day is chosen. */
export function firstOpenDayIn(month: CalendarMonth): DayKey | null {
  for (const week of month.weeks) for (const d of week) if (d && d.state === "open") return d.key;
  return null;
}

/** The day a keyboard move lands on, skipping days that cannot be picked; null at the edge of the range. */
export function moveDay(from: DayKey, deltaDays: number, now: number): DayKey | null {
  let d = parseDayKey(from);
  for (let i = 0; i < RANGE_DAYS + 2; i++) {
    d = addDays(d, deltaDays);
    const state = dayState(d, now);
    if (state === "open") return dayKey(d);
    if (state === "later" && deltaDays > 0) return null;
    if (state === "past" && deltaDays < 0) return null;
  }
  return null;
}

/** A day button's accessible name: the full date, then what is true of it. */
export function dayLabel(day: CalendarDay, picks: number): string {
  const name = dayName(day);
  if (day.state !== "open") return `${name}, unavailable`;
  const parts = [name];
  if (day.isToday) parts.push("today");
  if (picks > 0) parts.push(`${picks} ${picks === 1 ? "time" : "times"} picked`);
  return parts.join(", ");
}

/**
 * Columns narrower than 48 points are made up for with extra reach on each
 * side, so the touch target is never smaller than the minimum.
 */
export const MIN_TARGET = 48;
export const hitSlopFor = (columnWidth: number) => Math.max(0, Math.ceil((MIN_TARGET - columnWidth) / 2));

/* ── Picks ────────────────────────────────────────────────────────────────── */

export const keyOfPick = (id: string): DayKey => dayKey(dayOf(id));

export function picksByDay(selected: readonly string[]): Record<DayKey, number> {
  const out: Record<DayKey, number> = {};
  for (const id of selected) out[keyOfPick(id)] = (out[keyOfPick(id)] ?? 0) + 1;
  return out;
}

export type Blocked = "day" | "total" | "past";
export type PickResult = { selected: string[]; blocked: Blocked | null };

/**
 * Taps a slot: picking it adds it last, picking it again removes it. A pick
 * that would break a limit changes nothing and says which limit, so the screen
 * can tell the member rather than ignore the tap.
 */
export function pickSlot(selected: readonly string[], id: string, now: number): PickResult {
  if (selected.includes(id)) return { selected: selected.filter((x) => x !== id), blocked: null };
  if (!(Date.parse(id) > now)) return { selected: [...selected], blocked: "past" };
  const key = keyOfPick(id);
  if (selected.filter((x) => keyOfPick(x) === key).length >= MAX_PER_DAY) return { selected: [...selected], blocked: "day" };
  if (selected.length >= MAX_WINDOWS) return { selected: [...selected], blocked: "total" };
  return { selected: [...selected, id], blocked: null };
}

/** Removes one pick; the rest keep their order and so are renumbered. */
export const removePick = (selected: readonly string[], index: number) => selected.filter((_, i) => i !== index);

export const blockedMessage = (b: Blocked) =>
  b === "day" ? DAY_LIMIT_MESSAGE : b === "total" ? TOTAL_LIMIT_MESSAGE : "That time has already passed.";

/** "Sat 21 Nov, 7pm–9pm": a pick's date and range. */
export const pickRange = (id: string) => sgCompactRange(id, windowEnd(id));

/** Minutes after Singapore midnight at which a pick starts. */
export const minutesOf = (id: string) => { const p = sgParts(id); return p.hour * 60 + p.minute; };
