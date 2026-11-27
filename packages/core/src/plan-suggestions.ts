import { z } from "zod";
import { CreateActivityRequestSchema, PreferredWindowSchema } from "./schemas/activity-request";
import type { BookingModelInput, BookingReview } from "./hybrid";

/**
 * AI-suggested plan options ("ask W for options") — the contract shared by the
 * API, the mobile screens and the model-output gate in `@wibez/ai`.
 *
 * Kept in its own file so the plan schema file next door can change without
 * touching this one. docs/PLAN-SUGGESTIONS.md is the prose version.
 */

export const SUGGESTION_TEXT_MAX = 300;
export const SUGGESTION_MAX_REFINEMENTS = 5;
/**
 * Over-fetch once: a run keeps up to eight checked options. The card shows
 * three and holds the rest for "Show more", so follow-ups need no new search.
 */
export const SUGGESTION_MAX_OPTIONS = 8;
export const SUGGESTION_TITLE_MAX = 80;
export const SUGGESTION_WHY_MAX = 240;
export const SUGGESTION_HOURS_SNIPPET_MAX = 200;

/**
 * Availability is never asserted. `hours_listed` only means the source page
 * quotes opening hours; it says nothing about whether a slot is free. There is
 * deliberately no third value.
 */
export const SuggestionAvailabilitySchema = z.enum(["not_checked", "hours_listed"]);
export const SuggestionReactionSchema = z.enum(["up", "down"]);
export const SuggestionSetStatusSchema = z.enum(["generating", "ready", "failed", "shared", "chosen"]);

// ── request bodies ───────────────────────────────────────────────────────────

/** POST /groups/:id/suggestion-sets */
export const StartSuggestionSetSchema = z.object({
  description: z.string().trim().max(SUGGESTION_TEXT_MAX).optional(),
  /** Per head, integer cents. Carried to the plan as budget_per_head_cents. */
  budget_cap_cents: z.number().int().nonnegative().max(10_000_000).optional(),
  headcount: z.number().int().positive().max(100),
  /** The times already chosen. Only their Singapore dates leave the server. */
  windows: z.array(PreferredWindowSchema).min(1).max(10),
  activity_hint: z.string().trim().max(50).optional(),
  /** Resent on retry; the same nonce returns the set the first call made. */
  client_nonce: z.string().uuid().optional(),
}).strict();

/** POST /suggestion-sets/:id/refine */
export const RefineSuggestionSetSchema = z.object({
  prompt: z.string().trim().min(1).max(SUGGESTION_TEXT_MAX),
}).strict();

/** PUT /suggestions/:id/reaction — null clears the caller's reaction. */
export const SuggestionReactionBodySchema = z.object({
  reaction: SuggestionReactionSchema.nullable(),
}).strict();

/** POST /suggestion-sets/:id/choose */
export const ChooseSuggestionSchema = z.object({
  suggestion_id: z.string().uuid(),
  windows: CreateActivityRequestSchema.shape.preferred_windows,
  headcount: CreateActivityRequestSchema.shape.headcount_requested,
  needs_booking: z.boolean(),
}).strict();

// ── model output (validated by the gate in @wibez/ai) ────────────────────────

/**
 * Exactly what the model may return. `.strict()` everywhere: an unknown key,
 * a wrong type or more than SUGGESTION_MAX_OPTIONS options fails the whole run. Prices are in
 * Singapore dollars as the model read them; the gate keeps them only when the
 * same figure appears in the cited source, and converts to integer cents.
 */
export const ModelSuggestionSchema = z.object({
  title: z.string().min(1).max(400),
  activity_type: z.string().min(1).max(80),
  venue_name: z.string().min(1).max(200),
  area: z.string().max(120).nullable().optional(),
  source_url: z.string().min(1).max(2000),
  price_min_sgd: z.number().nonnegative().max(100_000).nullable().optional(),
  price_max_sgd: z.number().nonnegative().max(100_000).nullable().optional(),
  hours_snippet: z.string().max(1000).nullable().optional(),
  why_it_fits: z.string().min(1).max(1000),
}).strict();

export const ModelSuggestionsOutputSchema = z.object({
  suggestions: z.array(ModelSuggestionSchema).max(SUGGESTION_MAX_OPTIONS),
}).strict();

export type ModelSuggestion = z.infer<typeof ModelSuggestionSchema>;

// Browser inference wire format: no nullable/optional fields, for Nano too.
const browserFields = {
  title: z.string().min(1).max(400),
  activity_type: z.string().min(1).max(80),
  venue_name: z.string().min(1).max(200),
  area: z.string().max(120),
  source_url: z.string().min(1).max(2000),
  price_min_sgd: z.string().max(12),
  price_max_sgd: z.string().max(12),
  hours_snippet: z.string().max(1000),
  why_it_fits: z.string().min(1).max(1000),
};
export const BrowserModelSuggestionsSchema = z.object({
  suggestions: z.array(z.object(browserFields).strict()).max(SUGGESTION_MAX_OPTIONS),
}).strict();

/** Standard JSON Schema; use as Chrome responseConstraint (no Firebase import). */
export const SUGGESTIONS_RESPONSE_SCHEMA = {
  type: "object", additionalProperties: false, required: ["suggestions"],
  properties: { suggestions: { type: "array", maxItems: SUGGESTION_MAX_OPTIONS, items: {
    type: "object", additionalProperties: false, required: Object.keys(browserFields),
    properties: Object.fromEntries(Object.entries(browserFields).map(([key, value]) => [key, {
      type: "string", minLength: value.minLength ?? 0, maxLength: value.maxLength!,
    }])),
  } } },
};
export const ModelInputSchema = z.object({
  version: z.number().int().positive(), system: z.string(), prompt: z.string(),
  schema: z.record(z.unknown()),
}).strict();
export const ModelOutputBodySchema = z.object({
  version: z.number().int().positive(), raw: z.string().min(1).max(20_000),
  source: z.enum(["ON_DEVICE", "IN_CLOUD"]), model: z.string().trim().min(1).max(80),
}).strict();
export const ModelFailedBodySchema = z.object({
  version: z.number().int().positive(), code: z.enum(["no_model", "model_error"]),
}).strict();
export type ModelInput = z.infer<typeof ModelInputSchema>;
export type ModelOutputBody = z.infer<typeof ModelOutputBodySchema>;
export type ModelFailedBody = z.infer<typeof ModelFailedBodySchema>;

// ── responses ────────────────────────────────────────────────────────────────

export const SuggestionSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  position: z.number().int().nonnegative(),
  title: z.string(),
  activity_type: z.string(),
  venue_name: z.string(),
  area: z.string().nullable(),
  /** Both null means "price not found" in the source. Integer cents. */
  price_min_cents: z.number().int().nonnegative().nullable(),
  price_max_cents: z.number().int().nonnegative().nullable(),
  over_budget: z.boolean(),
  availability: SuggestionAvailabilitySchema,
  hours_snippet: z.string().nullable(),
  source_url: z.string(),
  source_title: z.string().nullable(),
  checked_at: z.string(),
  why_it_fits: z.string(),
  removed: z.boolean(),
  reactions: z.object({ up: z.number().int().nonnegative(), down: z.number().int().nonnegative() }),
  my_reaction: SuggestionReactionSchema.nullable(),
});

export const SuggestionSetSchema = z.object({
  id: z.string().uuid(),
  group_id: z.string().uuid(),
  created_by: z.string().uuid(),
  status: SuggestionSetStatusSchema,
  /** The version shown; 0 until the first run succeeds. */
  current_version: z.number().int().nonnegative(),
  /** Non-null while a run (first or refine) is in flight. */
  generating_version: z.number().int().positive().nullable(),
  refinements_used: z.number().int().nonnegative(),
  refinements_left: z.number().int().nonnegative(),
  /** The creator's own words. Only the creator ever receives them. */
  description: z.string().nullable(),
  budget_cap_cents: z.number().int().nonnegative().nullable(),
  headcount: z.number().int().positive(),
  candidate_dates: z.array(z.string()),
  activity_hint: z.string().nullable(),
  failure_reason: z.string().nullable(),
  /** A refine that failed leaves the previous version in place and says why here. */
  last_error: z.string().nullable(),
  shared_at: z.string().nullable(),
  shared_message_id: z.string().uuid().nullable(),
  request_id: z.string().uuid().nullable(),
  chosen_suggestion_id: z.string().uuid().nullable(),
  is_creator: z.boolean(),
  needs_model: z.boolean(),
  /** What leaves WIBEZ for the search and model providers, for the disclosure line. */
  sent_to_providers: z.array(z.string()),
  created_at: z.string(),
  updated_at: z.string(),
  suggestions: z.array(SuggestionSchema),
});

export const SuggestionSetSummarySchema = SuggestionSetSchema.omit({ suggestions: true, description: true }).extend({
  option_count: z.number().int().nonnegative(),
});

/**
 * `dev_messages.meta` on the ONE chat message a share posts (kind "host").
 * The card renders from GET /suggestion-sets/:set_id; `version` only tells a
 * client that a refine has replaced the options since it last fetched.
 */
export const SuggestionCardMetaSchema = z.object({
  card: z.literal("plan_suggestions"),
  set_id: z.string().uuid(),
  version: z.number().int().positive(),
  option_count: z.number().int().nonnegative(),
});

export type StartSuggestionSet = z.input<typeof StartSuggestionSetSchema>;
export type ChooseSuggestion = z.input<typeof ChooseSuggestionSchema>;
export type SuggestionReaction = z.infer<typeof SuggestionReactionSchema>;
export type SuggestionAvailability = z.infer<typeof SuggestionAvailabilitySchema>;
export type SuggestionSetStatus = z.infer<typeof SuggestionSetStatusSchema>;
export type Suggestion = z.infer<typeof SuggestionSchema>;
export type SuggestionSet = z.infer<typeof SuggestionSetSchema>;
export type SuggestionSetSummary = z.infer<typeof SuggestionSetSummarySchema>;
export type SuggestionCardMeta = z.infer<typeof SuggestionCardMetaSchema>;

export type SuggestionRequest = <T>(method: string, path: string, body?: unknown) => Promise<T>;

/** Typed client methods; spread into the main client in client.ts. */
export function createPlanSuggestionsClient(request: SuggestionRequest) {
  return {
    startSuggestionSet: (groupId: string, body: StartSuggestionSet) =>
      request<SuggestionSet>("POST", `/groups/${groupId}/suggestion-sets`, body),
    getSuggestionSet: (id: string) =>
      request<SuggestionSet>("GET", `/suggestion-sets/${id}`),
    refineSuggestionSet: (id: string, prompt: string) =>
      request<SuggestionSet>("POST", `/suggestion-sets/${id}/refine`, { prompt }),
    getModelInput: (id: string) => request<ModelInput>("GET", `/suggestion-sets/${id}/model-input`),
    submitModelOutput: (id: string, body: ModelOutputBody) =>
      request<SuggestionSet>("POST", `/suggestion-sets/${id}/model-output`, body),
    failModel: (id: string, body: ModelFailedBody) =>
      request<SuggestionSet>("POST", `/suggestion-sets/${id}/model-failed`, body),
    removeSuggestion: (setId: string, suggestionId: string) =>
      request<SuggestionSet>("DELETE", `/suggestion-sets/${setId}/suggestions/${suggestionId}`),
    shareSuggestionSet: (id: string, note?: string) =>
      request<SuggestionSet>("POST", `/suggestion-sets/${id}/share`, note ? { note } : {}),
    reactToSuggestion: (suggestionId: string, reaction: SuggestionReaction | null) =>
      request<{ suggestion_id: string; reaction: SuggestionReaction | null; reactions: { up: number; down: number } }>(
        "PUT", `/suggestions/${suggestionId}/reaction`, { reaction }),
    chooseSuggestion: (setId: string, body: ChooseSuggestion) =>
      request<{ set: SuggestionSet; request: Record<string, unknown> & { id: string; version: number } }>(
        "POST", `/suggestion-sets/${setId}/choose`, body),
    listSuggestionSets: (groupId: string) =>
      request<SuggestionSetSummary[]>("GET", `/groups/${groupId}/suggestion-sets`),
    getRanking: (setId: string) =>
      request<SuggestionRanking>("GET", `/suggestion-sets/${setId}/ranking`),
    claimFirebaseGeneration: (id: string) => request<FirebaseSuggestionGeneration | null>("POST", `/suggestion-sets/${id}/generation`),
    submitFirebaseGeneration: (id: string, body: { version: number; claim: string; raw?: string; failed?: boolean }) => request<SuggestionSet>("POST", `/suggestion-sets/${id}/generation/output`, body),
    startBookingReview: (setId: string, body: { suggestion_id: string; headcount: number }) =>
      request<BookingModelInput>("POST", `/suggestion-sets/${setId}/booking-reviews`, body),
    getBookingReview: (id: string) =>
      request<BookingReview>("GET", `/booking-reviews/${id}`),
    submitBookingReview: (id: string, body: { raw: string; source: "in_cloud" | "on_device"; model: string }) =>
      request<BookingReview>("POST", `/booking-reviews/${id}/output`, body),
    failBookingReview: (id: string, code: "no_model" | "model_error" | "offline" | "cloud_off") =>
      request<BookingReview>("POST", `/booking-reviews/${id}/failed`, { code }),
    confirmBookingReview: (id: string, body: ConfirmBookingReview) =>
      request<{ review: BookingReview; request: Record<string, unknown> & { id: string; version: number } }>(
        "POST", `/booking-reviews/${id}/confirm`, body),
  };
}

// ── ranking and booking review (ranking engine and booking review plan) ──────

/** GET /suggestion-sets/:id/ranking. The engine trace never leaves the server. */
export const SuggestionRankingSchema = z.object({
  set_id: z.string().uuid(),
  /** Released only in the "full" view; null whenever the gate holds it back. */
  mode: z.enum(["include", "majority", "insufficient_options", "too_few_members"]).nullable(),
  /** Option ids, best first. */
  order: z.array(z.string().uuid()),
  top: z.string().uuid().nullable(),
  top_attend_count: z.number().int().nullable(),
  member_count: z.number().int(),
  travel_checked: z.boolean(),
  params_version: z.number().int(),
  /** What the attribution gate released. "none" keeps the original order and no top pick. */
  release_view: z.enum(["full", "chosen_and_shortlist", "chosen_only", "shortlist_set", "none"]),
});
export type SuggestionRanking = z.infer<typeof SuggestionRankingSchema>;

/** POST /suggestion-sets/:id/booking-reviews */
export const StartBookingReviewSchema = z.object({
  suggestion_id: z.string().uuid(),
  headcount: CreateActivityRequestSchema.shape.headcount_requested,
}).strict();

export const BOOKING_RAW_MAX = 20_000;

/** POST /booking-reviews/:id/output: the browser's raw Gemini answer, checked by the server gate. */
export const BookingReviewOutputBodySchema = z.object({
  raw: z.string().max(BOOKING_RAW_MAX),
  source: z.enum(["in_cloud", "on_device"]),
  model: z.string().max(100),
}).strict();

/** POST /booking-reviews/:id/failed */
export const BookingReviewFailedBodySchema = z.object({
  code: z.enum(["no_model", "model_error", "offline", "cloud_off"]),
}).strict();

/**
 * POST /booking-reviews/:id/confirm — the host's second confirm. The total
 * they saw must still be the total on the card, or the request is refused.
 */
export const ConfirmBookingReviewSchema = z.object({
  acknowledged_total_cents: z.number().int().nonnegative().nullable(),
  windows: CreateActivityRequestSchema.shape.preferred_windows,
  headcount: CreateActivityRequestSchema.shape.headcount_requested,
}).strict();

/** `dev_messages.meta` on the Before we book card. */
export const BookingReviewCardMetaSchema = z.object({
  card: z.literal("booking_review"),
  review_id: z.string().uuid(),
  set_id: z.string().uuid(),
});
export type BookingReviewCardMeta = z.infer<typeof BookingReviewCardMetaSchema>;
export type ConfirmBookingReview = z.input<typeof ConfirmBookingReviewSchema>;

export type FirebaseSuggestionGeneration = { version: number; claim: string; model: string; system: string; prompt: string };

/** POST /suggestion-sets/:id/share — an optional one-line note from the sharer (written on their device). */
export const SHARE_NOTE_MAX = 140;
export const ShareSuggestionSetSchema = z.object({ note: z.string().max(SHARE_NOTE_MAX * 2).optional() }).strict();

/**
 * The line "Write it" puts in when no model can run (offline with no on-device
 * model, AI switched off, or no usable answer). Fixed text, so it needs no
 * model and carries no number, name or booking word. The sharer can edit it.
 */
export const SHARE_NOTE_TEMPLATE = "Here are a few options for us. Vote for the one you like!";

/**
 * Rule 8: generated copy carries no numbers. Removes digits, currency signs and
 * booking words, so a share note can never state a price, time or booking.
 */
export function cleanShareNote(text: string): string {
  return text
    .replace(/(s\$|sgd|\$|usd)/gi, "")
    .replace(/[0-9]+/g, "")
    .replace(/\b(booked|reserved|confirmed|available|availability)\b/gi, "")
    .replace(/\s+([,.!?])/g, "$1").replace(/\s+/g, " ").trim()
    .slice(0, SHARE_NOTE_MAX);
}
