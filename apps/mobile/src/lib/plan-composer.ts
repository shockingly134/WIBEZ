import type { CreateActivityRequest } from "@wibez/core";
import { sgCompactStart } from "./format";
import { activityLabel, checkOtherActivity } from "./plan-activities";
import { DAY_LIMIT_MESSAGE, MAX_PER_DAY, MAX_WINDOWS, TOTAL_LIMIT_MESSAGE, keyOfPick, pickRange, windowEnd } from "./plan-calendar";
import { parseBudgetCents } from "./plan-budget";

export { MAX_PER_DAY, MAX_WINDOWS, windowEnd } from "./plan-calendar";
export { activityLabel } from "./plan-activities";

/**
 * Pure logic behind the three-step plan composer: which activity and times are
 * picked and in what order, what each step needs, the one-line summary and the
 * exact payloads sent to the API. The calendar and the time slots live in
 * `plan-calendar.ts`, the activity catalogue in `plan-activities.ts`. Nothing
 * here touches React or the network.
 */

/* ── Limits ───────────────────────────────────────────────────────────────── */

/** `headcount_requested` is a positive integer with no upper bound; two digits is what the field always allowed. */
export const MIN_HEADCOUNT = 1;
export const MAX_HEADCOUNT = 99;
export const DEFAULT_HEADCOUNT = 4;
export const TITLE_MAX = 140;

/* ── Time options, in order of preference ─────────────────────────────────── */

/** "1st", "2nd", "3rd", "4th"… */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** The message for too many times in all; the per-day one is DAY_LIMIT_MESSAGE. */
export const LIMIT_MESSAGE = TOTAL_LIMIT_MESSAGE;

/** A chosen time as a chip reads: "1st · Sat 21 Nov, 7pm–9pm". `index` is its place in the picks, from 0. */
export const pickChipLabel = (index: number, id: string) => `${ordinal(index + 1)} · ${pickRange(id)}`;

/* ── State ────────────────────────────────────────────────────────────────── */

export const BUDGET_CHIPS = [1000, 1500, 2000, 3000] as const;
export type BudgetChoice = { kind: "chip"; cents: number } | { kind: "other"; text: string };

export type ComposerState = {
  /** What is stored as `activity_type`: a catalogue value or the member's own text, lower-cased. */
  activity: string | null;
  /** "other" while the member types their own; `activity` then follows `otherText` once it is valid. */
  activityMode: "list" | "other";
  otherText: string;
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
  activity: null, activityMode: "list", otherText: "", name: null, selected: [], headcount: DEFAULT_HEADCOUNT,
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
  s.activity !== null || s.otherText.trim() !== "" || s.selected.length > 0 || (s.name ?? "").trim() !== "";

/* ── Activity ─────────────────────────────────────────────────────────────── */

/** Picks a catalogue activity: a tile, or a row in the longer list. */
export const chooseActivity = (s: ComposerState, activity: string): ComposerState =>
  ({ ...s, activity, activityMode: "list", otherText: "" });

/** The member's own text. Nothing is chosen until it is valid; then `activity` is the lower-cased text. */
export function withOtherText(s: ComposerState, text: string): ComposerState {
  const check = checkOtherActivity(text);
  return { ...s, activityMode: "other", otherText: text, activity: check.ok ? check.value : null };
}

/** "Something else": switches to typing, keeping whatever was already typed. */
export const chooseOther = (s: ComposerState): ComposerState => withOtherText(s, s.otherText);

/* ── Name ─────────────────────────────────────────────────────────────────── */

/** What the plan is called when the member leaves the name alone. */
export const suggestTitle = (activity: string | null) => (activity ? `${activityLabel(activity)} with the group` : "");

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
    if (s.activityMode === "other") {
      const check = checkOtherActivity(s.otherText);
      if (!check.ok) return { step, field: "activity", message: check.message };
    }
    if (!s.activity) return { step, field: "activity", message: "Pick what you want to do." };
    if (titleOf(s).length > TITLE_MAX) return { step, field: "name", message: `Keep the name under ${TITLE_MAX} characters.` };
  }
  if (step === 2) {
    if (s.selected.length === 0) return { step, field: "windows", message: "Pick at least one time." };
    if (s.selected.length > MAX_WINDOWS) return { step, field: "windows", message: TOTAL_LIMIT_MESSAGE };
    const perDay = new Map<string, number>();
    for (const id of s.selected) perDay.set(keyOfPick(id), (perDay.get(keyOfPick(id)) ?? 0) + 1);
    if ([...perDay.values()].some((n) => n > MAX_PER_DAY)) return { step, field: "windows", message: DAY_LIMIT_MESSAGE };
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
 * "Badminton · Sat 21 Nov, 7pm (+4 more) · 5 people · up to S$15 each".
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

/* ── API payloads ─────────────────────────────────────────────────────────── */

/** The create-plan body. Throws if the state is incomplete; validate first. */
export function createPayload(s: ComposerState, now: number = Date.now()): CreateActivityRequest {
  const issue = validateAll(s, now);
  if (issue || !s.activity) throw new Error(issue?.message ?? "The plan is incomplete.");
  const cents = budgetCents(s.budget);
  return {
    activity_type: s.activity,
    title: titleOf(s),
    // In the order the member ranked them; the position is the API's `preference` (0 to 4).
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
