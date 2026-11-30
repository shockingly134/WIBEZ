import { z } from "zod";

/**
 * Hybrid inference contracts (#BuildHybridAI).
 *
 * WIBEZ runs every model call through Firebase AI Logic: Gemini Nano on the
 * device, or Gemini in the cloud. Where a task may run is decided by the class
 * of data it reads, never by the model. This file holds that classification
 * and the shapes both models must return.
 *
 * Model outputs never use null. Chrome's on-device `responseConstraint` takes
 * JSON Schema and the cloud `responseSchema` takes OpenAPI-style schema; the
 * two disagree on how to say "nullable", so an absent value is the empty
 * string and code turns it into null. The same schema object then works for
 * both models.
 */

/**
 * - `private`: one member's own limits and personal note. Never leaves the device.
 * - `group_raw`: raw group chat, with names. Never leaves the device.
 * - `public`: what the organiser approved for sharing (the brief, search results).
 */
export const DataClassSchema = z.enum(["private", "group_raw", "public"]);
export type DataClass = z.infer<typeof DataClassSchema>;

export const HybridTaskSchema = z.enum([
  "draft_from_chat",
  "fit_check",
  "share_note",
  "compose_options",
  "refine_options",
  "booking_review",
  "quote_draft",
  "limits_from_note",
  "change_precheck",
  "change_check",
]);
export type HybridTask = z.infer<typeof HybridTaskSchema>;

/** The one place a task's data class is written down. */
export const TASK_DATA_CLASS: Record<HybridTask, DataClass> = {
  draft_from_chat: "group_raw",
  fit_check: "private",
  share_note: "public",
  compose_options: "public",
  refine_options: "public",
  booking_review: "public",
  quote_draft: "public",
  limits_from_note: "private",
  change_precheck: "private",
  // The organiser is told on the note box that it goes to cloud AI.
  change_check: "public",
};

/** Classes whose data may never be sent to a cloud model. */
export const DEVICE_ONLY_CLASSES: readonly DataClass[] = ["private", "group_raw"];

export const isDeviceOnly = (task: HybridTask) => DEVICE_ONLY_CLASSES.includes(TASK_DATA_CLASS[task]);

/**
 * The only fields each task may send to a cloud model, by name. The pre-call
 * field check refuses a cloud call whose declared fields are not all on this
 * list, and device-only tasks may send nothing at all. Adding a field here is
 * a privacy decision: it changes what can leave the device.
 */
export const TASK_CLOUD_FIELDS: Record<HybridTask, readonly string[]> = {
  draft_from_chat: [],
  fit_check: [],
  limits_from_note: [],
  share_note: ["option titles"],
  compose_options: ["plan fields", "search results"],
  refine_options: ["plan fields", "search results"],
  booking_review: ["venue pages", "date", "headcount"],
  quote_draft: ["venue pages", "venue", "activity", "time", "headcount"],
  change_precheck: [],
  change_check: ["venue pages", "venue", "activity", "time", "headcount", "proposed change", "change request note"],
};

/** Declared fields that are not allowed to reach the cloud for this task. Empty means the call may go. */
export const disallowedCloudFields = (task: HybridTask, fieldsSent: readonly string[]) =>
  fieldsSent.filter((f) => !TASK_CLOUD_FIELDS[task].includes(f));

// ── Draft from chat ──────────────────────────────────────────────────────────

export const BRIEF_PHRASE_MAX = 60;
export const BRIEF_DESCRIPTION_MAX = 200;
export const BRIEF_MAX_DAYS = 5;

/**
 * What the on-device model returns for "Draft from chat": phrases copied from
 * the chat, not values. Code checks each phrase really appears in the chat and
 * turns it into cents or a Singapore date ("the model points, code computes").
 * An empty string means "not mentioned".
 */
export const ChatBriefModelOutputSchema = z.object({
  activity_phrase: z.string().max(BRIEF_PHRASE_MAX),
  day_phrases: z.array(z.string().max(BRIEF_PHRASE_MAX)).max(BRIEF_MAX_DAYS),
  headcount_phrase: z.string().max(BRIEF_PHRASE_MAX),
  budget_phrase: z.string().max(BRIEF_PHRASE_MAX),
  description: z.string().max(BRIEF_DESCRIPTION_MAX),
}).strict();
export type ChatBriefModelOutput = z.infer<typeof ChatBriefModelOutputSchema>;

export const BriefSlotSchema = z.enum(["morning", "afternoon", "evening", "late"]);

/** What code makes of the model's phrases. This prefills the composer. */
export const ChatBriefSchema = z.object({
  activity_type: z.string().nullable(),
  windows: z.array(z.object({
    /** YYYY-MM-DD in Asia/Singapore. */
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    slot: BriefSlotSchema,
  })).max(BRIEF_MAX_DAYS),
  headcount: z.number().int().min(2).max(30).nullable(),
  /** Per head, integer cents (CLAUDE.md rule 2). */
  budget_cap_cents: z.number().int().positive().nullable(),
  description: z.string().max(BRIEF_DESCRIPTION_MAX).nullable(),
});
export type ChatBrief = z.infer<typeof ChatBriefSchema>;

// ── Would this work for me? ──────────────────────────────────────────────────

export const FitVerdictSchema = z.enum(["fits", "stretch", "clash", "unknown"]);
export type FitVerdict = z.infer<typeof FitVerdictSchema>;

export const FIT_REASON_MAX = 140;
export const FIT_QUOTE_MAX = 160;

/** What the on-device model returns for the private check. Shown only to this member. */
export const FitVerdictModelOutputSchema = z.object({
  verdict: FitVerdictSchema,
  reason: z.string().max(FIT_REASON_MAX),
  /** Must appear in the venue facts or the personal note; "" when none. */
  evidence_quote: z.string().max(FIT_QUOTE_MAX),
}).strict();
export type FitVerdictModelOutput = z.infer<typeof FitVerdictModelOutputSchema>;

// ── Limits from a note ───────────────────────────────────────────────────────

export const LIMITS_PHRASE_MAX = 80;
export const LIMITS_NOTE_MAX = 300;

/**
 * What the on-device model returns for "Fill from my words": phrases copied
 * from the member's own note, never values. Code checks each phrase is in the
 * note and turns it into cents, minutes or a yes. The member then reviews the
 * form and saves it themselves. "" means "not mentioned".
 */
export const LimitsNoteModelOutputSchema = z.object({
  ceiling_phrase: z.string().max(LIMITS_PHRASE_MAX),
  comfort_phrase: z.string().max(LIMITS_PHRASE_MAX),
  halal_phrase: z.string().max(LIMITS_PHRASE_MAX),
  travel_phrase: z.string().max(LIMITS_PHRASE_MAX),
}).strict();
export type LimitsNoteModelOutput = z.infer<typeof LimitsNoteModelOutputSchema>;

// ── Schemas handed to the models ─────────────────────────────────────────────

/**
 * Plain schema objects accepted by both Firebase `responseSchema` (cloud) and
 * Chrome `responseConstraint` (device). Only `type`, `properties`, `required`,
 * `items` and `enum` are used, because both sides understand those. Lengths
 * are enforced afterwards by the Zod twins above; a parity test keeps the two
 * in step.
 */
export const CHAT_BRIEF_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    activity_phrase: { type: "string" },
    day_phrases: { type: "array", items: { type: "string" } },
    headcount_phrase: { type: "string" },
    budget_phrase: { type: "string" },
    description: { type: "string" },
  },
  required: ["activity_phrase", "day_phrases", "headcount_phrase", "budget_phrase", "description"],
} as const;

export const LIMITS_NOTE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    ceiling_phrase: { type: "string" },
    comfort_phrase: { type: "string" },
    halal_phrase: { type: "string" },
    travel_phrase: { type: "string" },
  },
  required: ["ceiling_phrase", "comfort_phrase", "halal_phrase", "travel_phrase"],
} as const;

export const FIT_VERDICT_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: [...FitVerdictSchema.options] },
    reason: { type: "string" },
    evidence_quote: { type: "string" },
  },
  required: ["verdict", "reason", "evidence_quote"],
} as const;

// ── Booking review ───────────────────────────────────────────────────────────

export const BOOKING_QUOTE_MAX = 300;
export const BOOKING_OTHER_TERMS_MAX = 6;

/**
 * The fixed checklist the cloud model must fill before any booking request.
 * Every key is required, so an answer that skips one fails the schema: a
 * missing term shows as "Not stated" and can never silently drop off the card.
 */
export const BOOKING_TERM_KEYS = ["listed_price", "service_and_tax", "deposit", "cancellation", "minimum_spend", "time_limit"] as const;
export type BookingTermKey = (typeof BOOKING_TERM_KEYS)[number];

export const BOOKING_TERM_LABELS: Record<BookingTermKey, string> = {
  listed_price: "Price",
  service_and_tax: "Service charge and GST",
  deposit: "Deposit",
  cancellation: "Cancellation and refunds",
  minimum_spend: "Minimum spend",
  time_limit: "Time limit",
};

/** An exact quote from one page, or "" and "" when the pages do not say. */
const BookingQuoteSchema = z.object({
  quote: z.string().max(BOOKING_QUOTE_MAX),
  source_url: z.string().max(2000),
}).strict();

export const BookingReviewModelOutputSchema = z.object({
  listed_price: BookingQuoteSchema,
  service_and_tax: BookingQuoteSchema,
  deposit: BookingQuoteSchema,
  cancellation: BookingQuoteSchema,
  minimum_spend: BookingQuoteSchema,
  time_limit: BookingQuoteSchema,
  other_terms: z.array(BookingQuoteSchema.extend({ label: z.string().max(40) }).strict()).max(BOOKING_OTHER_TERMS_MAX),
}).strict();
export type BookingReviewModelOutput = z.infer<typeof BookingReviewModelOutputSchema>;

const quoteJson = {
  type: "object",
  properties: { quote: { type: "string" }, source_url: { type: "string" } },
  required: ["quote", "source_url"],
} as const;

export const BOOKING_REVIEW_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    listed_price: quoteJson,
    service_and_tax: quoteJson,
    deposit: quoteJson,
    cancellation: quoteJson,
    minimum_spend: quoteJson,
    time_limit: quoteJson,
    other_terms: {
      type: "array",
      items: {
        type: "object",
        properties: { label: { type: "string" }, quote: { type: "string" }, source_url: { type: "string" } },
        required: ["label", "quote", "source_url"],
      },
    },
  },
  required: [...BOOKING_TERM_KEYS, "other_terms"],
} as const;

/** One line of the Before we book card. Quotes are verbatim from the venue's pages. */
export const BookingTermSchema = z.object({
  key: z.string(),
  label: z.string(),
  status: z.enum(["stated", "not_stated"]),
  quote: z.string().nullable(),
  source_url: z.string().nullable(),
});
export type BookingTerm = z.infer<typeof BookingTermSchema>;

/** Every figure is integer cents computed in code (CLAUDE.md rules 2 and 8). */
export const BookingMoneySchema = z.object({
  listed_cents: z.number().int().nullable(),
  taxes: z.enum(["plus_plus", "nett", "not_stated"]),
  per_head_cents: z.number().int().nullable(),
  headcount: z.number().int().positive(),
  group_total_cents: z.number().int().nullable(),
  deposit_cents: z.number().int().nullable(),
  minimum_spend_cents: z.number().int().nullable(),
});
export type BookingMoney = z.infer<typeof BookingMoneySchema>;

export const BookingReviewSchema = z.object({
  id: z.string().uuid(),
  group_id: z.string().uuid(),
  set_id: z.string().uuid(),
  suggestion_id: z.string().uuid(),
  venue_name: z.string(),
  headcount: z.number().int().positive(),
  /** The host's own review: only they can confirm it. */
  is_host: z.boolean(),
  /** True once the host's second confirm sent the booking request. Never "booked". */
  request_sent: z.boolean(),
  status: z.enum(["awaiting_model", "ready", "failed"]),
  terms: z.array(BookingTermSchema),
  money: BookingMoneySchema.nullable(),
  sources: z.array(z.object({ url: z.string(), title: z.string() })),
  checked_at: z.string(),
  failure_reason: z.string().nullable(),
  /** Up and down reactions on this option right now, for the second confirm. */
  reactions: z.object({ up: z.number().int(), down: z.number().int() }),
});
export type BookingReview = z.infer<typeof BookingReviewSchema>;

/** What the browser sends to Gemini for a booking review; built by the server. */
export const BookingModelInputSchema = z.object({
  review_id: z.string().uuid(),
  system: z.string(),
  prompt: z.string(),
  schema: z.record(z.unknown()),
});
export type BookingModelInput = z.infer<typeof BookingModelInputSchema>;

// ── Advice on a change request ───────────────────────────────────────────────

/**
 * Neither model may reject: the verdict only advises the admin, and "concern"
 * is the strongest thing it can say.
 */
export const ChangeAdviceVerdictSchema = z.enum(["looks_possible", "concern"]);
export type ChangeAdviceVerdict = z.infer<typeof ChangeAdviceVerdictSchema>;

export const CHANGE_DEVICE_REASON_MAX = 140;
export const CHANGE_REASON_MAX = 300;
export const CHANGE_QUOTE_MAX = 300;
export const CHANGE_CITATIONS_MAX = 3;

/** The on-device first read of the organiser's change. */
export const ChangePrecheckModelOutputSchema = z.object({
  verdict: ChangeAdviceVerdictSchema,
  reason: z.string().max(CHANGE_DEVICE_REASON_MAX),
}).strict();
export type ChangePrecheckModelOutput = z.infer<typeof ChangePrecheckModelOutputSchema>;

export const CHANGE_PRECHECK_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: [...ChangeAdviceVerdictSchema.options] },
    reason: { type: "string" },
  },
  required: ["verdict", "reason"],
} as const;

/** The cloud step. A citation is a page quote (source_id) or a plan fact (plan_field); unused strings are "". */
export const ChangeCheckModelOutputSchema = z.object({
  verdict: ChangeAdviceVerdictSchema,
  reason: z.string().max(CHANGE_REASON_MAX),
  citations: z.array(z.object({
    kind: z.enum(["source", "plan"]),
    source_id: z.string().max(40),
    quote: z.string().max(CHANGE_QUOTE_MAX),
    plan_field: z.string().max(40),
  }).strict()).max(CHANGE_CITATIONS_MAX),
}).strict();
export type ChangeCheckModelOutput = z.infer<typeof ChangeCheckModelOutputSchema>;

export const CHANGE_CHECK_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: [...ChangeAdviceVerdictSchema.options] },
    reason: { type: "string" },
    citations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["source", "plan"] },
          source_id: { type: "string" },
          quote: { type: "string" },
          // No enum: Gemini refuses "" as an enum value, and the gate checks the name.
          plan_field: { type: "string" },
        },
        required: ["kind", "source_id", "quote", "plan_field"],
      },
    },
  },
  required: ["verdict", "reason", "citations"],
} as const;
