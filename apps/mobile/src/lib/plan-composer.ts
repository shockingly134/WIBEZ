import type { CreateActivityRequest } from "@wibez/core";
import { sgCompactRange, sgCompactStart, sgInstant, sgParts } from "./format";
import { parseBudgetCents } from "./plan-budget";

/**
 * Pure logic behind the three-step plan composer: suggested times, which ones
 * are picked and in what order, what each step needs, the one-line summary and
 * the exact payloads sent to the API. Nothing here touches React or the network.
 */

export const ACTIVITIES = [
  "badminton", "bowling", "karaoke", "dining",
  "bouldering", "futsal", "board games", "kayaking",
] as const;

/* ── Limits ───────────────────────────────────────────────────────────────── */

/**
 * Each window carries a `preference` the API accepts from 0 to 2
 * (PreferredWindowSchema), and the composer sends the pick order as that number.
 * Three windows is therefore the most that can be ranked; a fourth would be
 * refused with a 400. The array itself has no length limit in the schema.
 */
export const MAX_WINDOWS = 3;
/** `headcount_requested` is a positive integer with no upper bound; two digits is what the field always allowed. */
export const MIN_HEADCOUNT = 1;
export const MAX_HEADCOUNT = 99;
export const DEFAULT_HEADCOUNT = 4;
export const TITLE_MAX = 140;

/* ── Suggested times ──────────────────────────────────────────────────────── */

export const START_HOUR = 19;
/** Same two hours the form has always used (7pm to 9pm). */
export const WINDOW_HOURS = 2;
const HOUR_MS = 3_600_000;

export type WindowOption = { id: string; start: string; end: string };

/** A time option's id is its start instant, so it stays stable across renders. */
export const windowEnd = (startIso: string) => new Date(Date.parse(startIso) + WINDOW_HOURS * HOUR_MS).toISOString();
export const optionFor = (startIso: string): WindowOption => ({ id: startIso, start: startIso, end: windowEnd(startIso) });

/**
 * Suggested times in Singapore time, soonest first: the next two Saturdays, the
 * next two Sundays and the next two Fridays, each at 7pm for two hours. Friday
 * is the weekday evening because it is the night groups most often go out and
 * the one a weekend plan is most often confused with. Today counts when 7pm is
 * still ahead; a start that has passed is never offered.
 */
export function suggestWindows(now: number | Date = Date.now()): WindowOption[] {
  const at = new Date(now).getTime();
  const today = sgParts(at);
  const wanted = new Map<number, number>([[6, 2], [0, 2], [5, 2]]);
  const out: WindowOption[] = [];
  for (let i = 0; i <= 21 && wanted.size > 0; i++) {
    const start = sgInstant(today.year, today.month, today.day + i, START_HOUR);
    if (start <= at) continue;
    const weekday = sgParts(start).weekday;
    const left = wanted.get(weekday);
    if (left === undefined) continue;
    out.push(optionFor(new Date(start).toISOString()));
    if (left <= 1) wanted.delete(weekday); else wanted.set(weekday, left - 1);
  }
  return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/* ── Picking times in order of preference ─────────────────────────────────── */

export function toggleWindow(selected: string[], id: string, max = MAX_WINDOWS): { selected: string[]; limitReached: boolean } {
  if (selected.includes(id)) return { selected: selected.filter((x) => x !== id), limitReached: false };
  if (selected.length >= max) return { selected, limitReached: true };
  return { selected: [...selected, id], limitReached: false };
}

/** "1st", "2nd", "3rd", "4th"… */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

export const LIMIT_MESSAGE = `You can offer up to ${MAX_WINDOWS} times. Tap one you picked to swap it out.`;

/* ── State ────────────────────────────────────────────────────────────────── */

export const BUDGET_CHIPS = [1000, 1500, 2000, 3000] as const;
export type BudgetChoice = { kind: "chip"; cents: number } | { kind: "other"; text: string };

export type ComposerState = {
  activity: string | null;
  /** null follows the suggestion; a string (even blank) is the member's own. */
  name: string | null;
  /** Window ids (start instants) in order of preference. */
  selected: string[];
  headcount: number;
  budget: BudgetChoice;
  /** Today's default: the group is asking for a booking. */
  needsBooking: boolean;
};

export const initialState = (): ComposerState => ({
  activity: null, name: null, selected: [], headcount: DEFAULT_HEADCOUNT,
  budget: { kind: "chip", cents: 1500 }, needsBooking: true,
});

/** A group's current size as the starting headcount, kept within the API's bounds. */
export const defaultHeadcount = (memberCount: number | null | undefined) =>
  memberCount && Number.isFinite(memberCount) ? clampHeadcount(memberCount) : DEFAULT_HEADCOUNT;

export const clampHeadcount = (n: number) =>
  Math.min(MAX_HEADCOUNT, Math.max(MIN_HEADCOUNT, Math.trunc(n)));

export const stepHeadcount = (n: number, delta: 1 | -1) => clampHeadcount(n + delta);

/** True once the member has typed or picked something worth asking about before leaving. */
export const hasEntries = (s: ComposerState) =>
  s.activity !== null || s.selected.length > 0 || (s.name ?? "").trim() !== "";

/* ── Name ─────────────────────────────────────────────────────────────────── */

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const activityLabel = capitalise;

/** What the plan is called when the member leaves the name alone. */
export const suggestTitle = (activity: string | null) => (activity ? `${capitalise(activity)} with the group` : "");

export const titleOf = (s: ComposerState) => (s.name ?? "").trim() || suggestTitle(s.activity);

/** Typing the suggestion back in means "use the suggestion", so it keeps following the activity. */
export const withName = (s: ComposerState, text: string): ComposerState =>
  ({ ...s, name: text === suggestTitle(s.activity) ? null : text });

/* ── Money ────────────────────────────────────────────────────────────────── */

/** Integer cents behind the budget choice, or null while "Other" is blank, invalid or zero. */
export function budgetCents(choice: BudgetChoice): number | null {
  if (choice.kind === "chip") return choice.cents;
  if (choice.text.trim() === "") return null;
  const cents = parseBudgetCents(choice.text);
  return cents !== null && cents > 0 ? cents : null;
}

/** "S$15" or "S$12.50" — whole dollars lose the decimals. Integer cents in, text out. */
export function moneyShort(cents: number): string {
  const whole = Math.trunc(cents / 100);
  const rest = Math.trunc(cents % 100);
  return `S$${whole}${rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`}`;
}

/* ── Validation ───────────────────────────────────────────────────────────── */

export type ComposerStep = 1 | 2 | 3;
export type ComposerField = "activity" | "name" | "windows" | "headcount" | "budget";
export type ComposerIssue = { step: ComposerStep; field: ComposerField; message: string };

export const BUDGET_MESSAGE = "Enter an amount like 15 or 12.50.";

export function validateStep(step: ComposerStep, s: ComposerState, now: number = Date.now()): ComposerIssue | null {
  if (step === 1) {
    if (!s.activity) return { step, field: "activity", message: "Pick what you want to do." };
    if (titleOf(s).length > TITLE_MAX) return { step, field: "name", message: `Keep the name under ${TITLE_MAX} characters.` };
  }
  if (step === 2) {
    if (s.selected.length === 0) return { step, field: "windows", message: "Pick at least one time." };
    if (s.selected.length > MAX_WINDOWS) return { step, field: "windows", message: LIMIT_MESSAGE };
    if (s.selected.some((id) => !(Date.parse(id) > now))) {
      return { step, field: "windows", message: "One of those times has already passed. Pick again." };
    }
  }
  if (step === 3) {
    if (!Number.isInteger(s.headcount) || s.headcount < MIN_HEADCOUNT || s.headcount > MAX_HEADCOUNT) {
      return { step, field: "headcount", message: `Choose between ${MIN_HEADCOUNT} and ${MAX_HEADCOUNT} people.` };
    }
    if (s.needsBooking && budgetCents(s.budget) === null) return { step, field: "budget", message: BUDGET_MESSAGE };
  }
  return null;
}

/** The first problem across all steps, so a submit can send the member back to it. */
export function validateAll(s: ComposerState, now: number = Date.now()): ComposerIssue | null {
  for (const step of [1, 2, 3] as const) {
    const issue = validateStep(step, s, now);
    if (issue) return issue;
  }
  return null;
}

/* ── Summary ──────────────────────────────────────────────────────────────── */

/**
 * "Badminton · Sat 21 Nov, 7pm (+1 more) · 4 people · up to S$15 each".
 * Anything not chosen yet is named as still to pick rather than left out, so the
 * line always has the shape of what will be created.
 */
export function composerSummary(s: ComposerState): string {
  const what = s.activity ? activityLabel(s.activity) : "Pick an activity";
  const first = s.selected[0];
  const when = first === undefined ? "Pick a time"
    : `${sgCompactStart(first)}${s.selected.length > 1 ? ` (+${s.selected.length - 1} more)` : ""}`;
  const people = `${s.headcount} ${s.headcount === 1 ? "person" : "people"}`;
  const cents = budgetCents(s.budget);
  const money = !s.needsBooking ? "free, no booking" : cents === null ? "set a budget" : `up to ${moneyShort(cents)} each`;
  return [what, when, people, money].join(" · ");
}

/** A selected time's label for the list, the same format as the plan card. */
export const optionLabel = (o: WindowOption) => sgCompactRange(o.start, o.end);

/* ── API payloads ─────────────────────────────────────────────────────────── */

/** The create-plan body. Throws if the state is incomplete; validate first. */
export function createPayload(s: ComposerState, now: number = Date.now()): CreateActivityRequest {
  const issue = validateAll(s, now);
  if (issue || !s.activity) throw new Error(issue?.message ?? "The plan is incomplete.");
  const cents = budgetCents(s.budget);
  return {
    activity_type: s.activity,
    title: titleOf(s),
    // In the order the member ranked them; the position is the API's `preference`.
    preferred_windows: s.selected.map((id, preference) => ({ start: id, end: windowEnd(id), preference })),
    headcount_requested: s.headcount,
    // Integer cents, always — CLAUDE.md rule 2. A free plan carries no budget.
    ...(s.needsBooking && cents !== null ? { budget_per_head_cents: cents } : {}),
    needs_booking: s.needsBooking,
  };
}

/**
 * The creator's automatic "in": every window they picked, in preference order.
 * Windows are stored in the order sent, so their indexes are 0..n-1.
 */
export function creatorVote(request: { id: string; version: number }, s: ComposerState) {
  return {
    requestId: request.id,
    vote: "in" as const,
    windowPrefs: s.selected.map((_, i) => i),
    planVersion: request.version,
  };
}
