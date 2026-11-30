import { z } from "zod";

export const QUOTE_DAILY_LIMIT = 10;
export const QUOTE_REVISION_LIMIT = 3;
export const QuoteWindowSchema = z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) })
  .strict().refine(w => Date.parse(w.end) > Date.parse(w.start), "The end must follow the start");
export const RequestQuoteSchema = z.object({
  idempotency_key: z.string().uuid(),
  revision: z.object({
    chosen_window: QuoteWindowSchema,
    headcount: z.number().int().positive().max(2_147_483_647),
    note: z.string().trim().max(500).optional(),
  }).strict().optional(),
}).strict();
export type RequestQuoteInput = z.infer<typeof RequestQuoteSchema>;
export type QuoteSnapshot = {
  venue_name: string; activity_type: string; chosen_window: { start: string; end: string };
  headcount: number; source_url: string | null;
};
export type QuoteRequest = {
  id: string; request_id: string; requested_by: string; revision_number: number;
  status: "preparing" | "awaiting_model" | "awaiting_admin" | "approved" | "rejected" | "failed";
  snapshot: QuoteSnapshot; created_at: string; error: string | null; quote_id: string | null;
};
export type QuoteWorkflow = {
  usage: { limit: number; used: number; remaining: number; reset_at: string };
  revisions: { limit: number; used: number; remaining: number };
  latest: QuoteRequest | null;
};
