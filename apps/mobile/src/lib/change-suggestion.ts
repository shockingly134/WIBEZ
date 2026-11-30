import {
  chosenTime, suggestionProblem, withDefaultEnd,
  type ChangeSuggestionInput, type SuggestionPlanFacts, type SuggestionProblem, type SuggestionStatus,
} from "@wibez/core";
import { parseQuoteTime, quoteTimeInput } from "./quote-workflow";

/** The organiser's change request form: pure parsing and copy, no React. */

export const SUGGESTION_COPY: Record<SuggestionProblem, string> = {
  suggestion_wrong_stage: "Changes can only be suggested before the quote is accepted.",
  suggestion_empty: "Change the time or the number of people, or write a note.",
  suggestion_headcount_invalid: "Enter at least one person.",
  suggestion_time_passed: "That time has already passed.",
  quote_time_too_soon: "Choose a time more than 24 hours away.",
  suggestion_unchanged: "Change the time or the number of people, or write a note.",
  quote_revision_limit: "This plan has used its three changes. Start a new plan with your group.",
};

export const SUGGESTION_STATUS_LABEL: Record<SuggestionStatus, string> = {
  awaiting_admin: "Waiting for admin",
  approved: "Approved",
  refused: "Not approved",
  withdrawn: "Withdrawn",
};

/** Shown under the note box. A claim about where the note goes, so it is pinned by a test. */
export const NOTE_PRIVACY =
  "Only you and the WIBEZ admin see your note here. Other members never see it. When W is on and you use WIBEZ on the web, "
  + "W reads your note on this device first (where Chrome supports it) and passes what it noticed to the admin, then sends your note to Gemini in the cloud (Google, through Firebase AI Logic) "
  + "to compare your change with the venue's public pages. W only advises the admin, who decides.";

export type ChangeForm = { start: string; end: string; headcount: string; note: string };

/** Prefilled with the confirmed time and number, so only an edit counts as a change. */
export function changeForm(plan: SuggestionPlanFacts): ChangeForm {
  const time = chosenTime(plan);
  const window = time ? withDefaultEnd(time) : null;
  return {
    start: window ? quoteTimeInput(new Date(window.start).toISOString()) : "",
    end: window ? quoteTimeInput(new Date(window.end).toISOString()) : "",
    headcount: String(plan.headcount_requested),
    note: "",
  };
}

/** The request to send, or what to tell the organiser. */
export function readChangeForm(
  plan: SuggestionPlanFacts, changesUsed: number, form: ChangeForm, idempotencyKey: string, now = Date.now(),
): { body?: ChangeSuggestionInput; problem?: string } {
  const initial = changeForm(plan);
  const note = form.note.trim();
  const change: { chosen_window?: { start: string; end: string }; headcount?: number } = {};
  try {
    if (form.start.trim() !== initial.start || form.end.trim() !== initial.end) {
      const start = parseQuoteTime(form.start), end = parseQuoteTime(form.end);
      if (Date.parse(end) <= Date.parse(start)) return { problem: "The end must be after the start." };
      change.chosen_window = { start, end };
    }
  } catch (e) {
    return { problem: e instanceof Error ? e.message : "Check the time." };
  }
  if (form.headcount.trim() !== initial.headcount) {
    if (!/^\d+$/.test(form.headcount.trim()) || Number(form.headcount) > 2_147_483_647) return { problem: "Enter a whole number of people." };
    change.headcount = Number(form.headcount);
  }
  // An untouched form is "unchanged", not "empty": it shows the current details.
  const checked = Object.keys(change).length === 0 && !note
    ? { chosen_window: undefined, headcount: plan.headcount_requested }
    : { ...change, note };
  const problem = suggestionProblem({ plan, latestRevision: changesUsed || null, change: checked, now });
  if (problem) return { problem: SUGGESTION_COPY[problem] };
  return { body: { idempotency_key: idempotencyKey, ...change, ...(note ? { note } : {}) } };
}
