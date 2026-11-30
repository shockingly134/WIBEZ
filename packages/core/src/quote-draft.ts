import { z } from "zod";

/** This is the complete cloud input. Private booking notes are deliberately absent. */
export const QuoteDraftSnapshotSchema = z.object({
  venue_name: z.string().trim().min(1).max(200),
  activity_type: z.string().trim().min(1).max(100),
  chosen_window: z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) }).strict(),
  headcount: z.number().int().positive().max(2_147_483_647),
  source_url: z.string().url().nullable(),
}).strict();
export type QuoteDraftSnapshot = z.infer<typeof QuoteDraftSnapshotSchema>;

export const QuotePriceBasisSchema = z.enum(["per_person", "per_booking", "per_hour"]);
export const QuoteDraftModelOutputSchema = z.object({
  lines: z.array(z.object({
    source_id: z.string().min(1).max(20),
    price_quote: z.string().trim().min(1).max(500),
    amount_cents: z.number().int().nonnegative().max(2_147_483_647),
    basis: QuotePriceBasisSchema,
  }).strict()).max(20),
  terms: z.array(z.object({
    kind: z.enum(["tax", "deposit", "cancellation", "minimum_spend", "other"]),
    source_id: z.string().min(1).max(20),
    quote: z.string().trim().min(1).max(500),
  }).strict()).max(12),
  missing_fields: z.array(z.enum(["price", "price_basis", "tax", "availability", "date_applicability", "deposit", "cancellation"])).max(7),
}).strict();
export type QuoteDraftModelOutput = z.infer<typeof QuoteDraftModelOutputSchema>;

export const QUOTE_DRAFT_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    lines: { type: "ARRAY", maxItems: 20, items: { type: "OBJECT", properties: {
      source_id: { type: "STRING" }, price_quote: { type: "STRING" }, amount_cents: { type: "INTEGER" },
      basis: { type: "STRING", enum: [...QuotePriceBasisSchema.options] },
    }, required: ["source_id", "price_quote", "amount_cents", "basis"] } },
    terms: { type: "ARRAY", maxItems: 12, items: { type: "OBJECT", properties: {
      kind: { type: "STRING", enum: ["tax", "deposit", "cancellation", "minimum_spend", "other"] },
      source_id: { type: "STRING" }, quote: { type: "STRING" },
    }, required: ["kind", "source_id", "quote"] } },
    missing_fields: { type: "ARRAY", maxItems: 7, items: { type: "STRING", enum: ["price", "price_basis", "tax", "availability", "date_applicability", "deposit", "cancellation"] } },
  }, required: ["lines", "terms", "missing_fields"],
} as const;

export const QuoteDraftModelInputSchema = z.object({
  quote_request_id: z.string().uuid(), claim: z.string().uuid(), generation_version: z.number().int().positive(),
  snapshot: QuoteDraftSnapshotSchema,
  system: z.string(), prompt: z.string(), schema: z.record(z.unknown()),
});
export type QuoteDraftModelInput = z.infer<typeof QuoteDraftModelInputSchema>;

export const QuoteDraftSubmitSchema = z.object({
  claim: z.string().uuid(), generation_version: z.number().int().positive(),
  raw: z.string().max(100_000), source: z.literal("in_cloud"), model: z.string().min(1).max(120),
}).strict();
export type QuoteDraftSubmit = z.infer<typeof QuoteDraftSubmitSchema>;
export const QuoteDraftFailureCodeSchema = z.enum(["offline", "cloud_off", "model_error", "unsupported", "unusable_answer"]);
export const QuoteDraftFailedSchema = z.object({
  claim: z.string().uuid(), generation_version: z.number().int().positive(), code: QuoteDraftFailureCodeSchema,
}).strict();
export type QuoteDraftFailed = z.infer<typeof QuoteDraftFailedSchema>;
export const QuoteDraftGenerationStateSchema = z.object({
  id: z.string().uuid(), status: z.enum(["preparing", "awaiting_model", "awaiting_admin", "approved", "rejected", "failed"]),
  error: z.string().nullable(),
});
export type QuoteDraftGenerationState = z.infer<typeof QuoteDraftGenerationStateSchema>;

/** Server-verified evidence proposals. Only the admin can see or approve these prices. */
export const GatedQuoteDraftSchema = z.object({
  line_items: z.array(z.object({
    label: z.string(), qty: z.number().int().positive(), unit_cents: z.number().int().nonnegative(),
    source_url: z.string(), price_quote: z.string(), basis: QuotePriceBasisSchema,
  })),
  terms: z.array(z.object({ kind: z.string(), source_url: z.string(), quote: z.string() })),
  warnings: z.array(z.string()),
});
export type GatedQuoteDraft = z.infer<typeof GatedQuoteDraftSchema>;
