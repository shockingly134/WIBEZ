/**
 * Change requests from a plan's organiser to the admin, and the private
 * conversation around them (docs/PLAN-LIFECYCLE.md, "Change suggestions").
 *
 * The checks here are code, not AI: they refuse what is impossible on its face.
 * The API runs them on submit and again on approval; the app runs them before
 * sending, so a form can say what is wrong straight away.
 */
import { z } from "zod";
import { chosenTime, withDefaultEnd, type PlanFacts } from "./plan-policy";
import { QUOTE_REVISION_LIMIT, QuoteWindowSchema, type QuoteRequest } from "./quote-workflow";

/** A change can be asked for from Review until the quote is accepted. */
export const SUGGESTION_PLAN_STATUSES: ReadonlySet<string> = new Set(["queued", "under_review", "info_needed", "held", "quoted"]);
export const SUGGESTION_NOTE_MAX = 500;
export const PLAN_MESSAGE_MAX = 2000;
/** The same notice period a quote needs. */
const NOTICE_MS = 24 * 60 * 60_000;

export const ChangeSuggestionInputSchema = z.object({
  idempotency_key: z.string().uuid(),
  chosen_window: QuoteWindowSchema.optional(),
  /** Zero and negative numbers pass the shape so the checks can name the problem. */
  headcount: z.number().int().max(2_147_483_647).optional(),
  note: z.string().trim().max(SUGGESTION_NOTE_MAX).optional(),
}).strict();
export type ChangeSuggestionInput = z.infer<typeof ChangeSuggestionInputSchema>;

/** `needs_new_price` is the admin's explicit choice for a request that is only a note. */
export const ApproveSuggestionSchema = z.object({ needs_new_price: z.boolean().optional() }).strict();
export const RefuseSuggestionSchema = z.object({ reason: z.string().trim().min(1).max(SUGGESTION_NOTE_MAX) }).strict();
export const PlanMessageInputSchema = z.object({ body: z.string().trim().min(1).max(PLAN_MESSAGE_MAX) }).strict();

export type SuggestionProblem =
  | "suggestion_wrong_stage" | "suggestion_empty" | "suggestion_headcount_invalid"
  | "suggestion_time_passed" | "quote_time_too_soon" | "suggestion_unchanged" | "quote_revision_limit";

export type SuggestionPlanFacts = PlanFacts & { needs_booking: boolean; headcount_requested: number };
export type SuggestionChange = { chosen_window?: { start: string; end: string }; headcount?: number; note?: string | null };

/** The plan's one confirmed time, with the default end filled in. */
function currentWindow(plan: SuggestionPlanFacts) {
  const time = chosenTime(plan);
  return time ? withDefaultEnd(time) : null;
}

/** Only what actually differs from the plan: repeating the current time or number is not a change. */
export function suggestionChanges(plan: SuggestionPlanFacts, change: SuggestionChange) {
  const now = currentWindow(plan);
  const result: { chosen_window?: { start: string; end: string }; headcount?: number } = {};
  const window = change.chosen_window;
  if (window && (!now || Date.parse(window.start) !== now.start || Date.parse(window.end) !== now.end)) {
    result.chosen_window = { start: new Date(window.start).toISOString(), end: new Date(window.end).toISOString() };
  }
  if (change.headcount !== undefined && change.headcount !== plan.headcount_requested) result.headcount = change.headcount;
  return result;
}

const timeProblem = (start: number, now: number): SuggestionProblem | null =>
  start <= now ? "suggestion_time_passed" : start <= now + NOTICE_MS ? "quote_time_too_soon" : null;

/**
 * What stops this request, or null. A note on its own is a valid request and
 * never counts against the three changes unless the admin says it needs a new
 * price (`needsNewPrice`), which then follows the same rules as a change.
 */
export function suggestionProblem({ plan, latestRevision, change, now, needsNewPrice = false }: {
  plan: SuggestionPlanFacts;
  /** Highest quote request revision for the plan, or null when it was never priced. */
  latestRevision: number | null;
  change: SuggestionChange;
  now: number;
  needsNewPrice?: boolean;
}): SuggestionProblem | null {
  if (!SUGGESTION_PLAN_STATUSES.has(plan.status) || !plan.decided_at || !plan.needs_booking) return "suggestion_wrong_stage";
  const noted = !!change.note?.trim();
  const given = change.chosen_window !== undefined || change.headcount !== undefined;
  if (!given && !noted) return "suggestion_empty";
  if (change.headcount !== undefined && change.headcount < 1) return "suggestion_headcount_invalid";
  const differs = suggestionChanges(plan, change);
  const material = differs.chosen_window !== undefined || differs.headcount !== undefined;
  if (differs.chosen_window) {
    const problem = timeProblem(Date.parse(differs.chosen_window.start), now);
    if (problem) return problem;
  }
  if (!material && !noted) return "suggestion_unchanged";
  if (!material && !needsNewPrice) return null;
  if (!differs.chosen_window && needsNewPrice) {
    const current = currentWindow(plan);
    const problem = current ? timeProblem(current.start, now) : "suggestion_wrong_stage";
    if (problem) return problem;
  }
  return latestRevision !== null && latestRevision >= QUOTE_REVISION_LIMIT ? "quote_revision_limit" : null;
}

export type SuggestionStatus = "awaiting_admin" | "approved" | "refused" | "withdrawn";

export type ChangeSuggestion = {
  id: string; request_id: string; author_id: string; status: SuggestionStatus;
  proposed_window: { start: string; end: string } | null;
  proposed_headcount: number | null;
  note: string | null;
  /** The plan as it was when the request was sent. */
  base: { chosen_window: { start: string; end: string } | null; headcount: number; plan_status: string; quote_id: string | null; revision_number: number | null };
  needs_new_price: boolean | null;
  admin_reason: string | null;
  decided_at: string | null;
  quote_request_id: string | null;
  created_at: string;
};

export type PlanMessage = {
  id: string; author_role: "organiser" | "admin" | "system"; author_name: string | null;
  kind: "message" | "suggestion" | "decision" | "system";
  body: string; suggestion_id: string | null; redacted: boolean; created_at: string;
};

export type PlanConversationState = { status: "open" | "closed"; opened_at: string | null; closed_at: string | null };

export type PlanConversation = {
  conversation: PlanConversationState | null;
  messages: PlanMessage[];
  suggestions: ChangeSuggestion[];
  can_message: boolean;
  can_suggest: boolean;
  requotes: { used: number; limit: number; remaining: number };
};

export type SuggestionApproval = { suggestion: ChangeSuggestion; request: Record<string, unknown>; quote_request: QuoteRequest | null };
