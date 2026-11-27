import { BookingReviewModelOutputSchema, TASK_CLOUD_FIELDS, type BookingModelInput, type BookingReview } from "@wibez/core";
import { runTask, type RunDeps } from "./run-task";

/**
 * The browser half of the Before we book card. The server builds the prompt
 * from the venue's public pages; this runs it on cloud Gemini (booking_review
 * is only_in_cloud, never the device) and hands the raw answer back to the
 * server gate, which decides what the card shows.
 */
export type BookingReviewApi = {
  startBookingReview: (setId: string, body: { suggestion_id: string; headcount: number }) => Promise<BookingModelInput>;
  submitBookingReview: (id: string, body: { raw: string; source: "in_cloud" | "on_device"; model: string }) => Promise<BookingReview>;
  failBookingReview: (id: string, code: "no_model" | "model_error" | "offline" | "cloud_off") => Promise<BookingReview>;
};

/** What left the device for this task, for the Privacy ledger: field names, never values. */
export const BOOKING_REVIEW_FIELDS_SENT = [...TASK_CLOUD_FIELDS.booking_review];

export async function runBookingReview(
  api: BookingReviewApi,
  input: { setId: string; suggestionId: string; headcount: number },
  deps: RunDeps,
): Promise<BookingReview> {
  const model = await api.startBookingReview(input.setId, { suggestion_id: input.suggestionId, headcount: input.headcount });
  const result = await runTask({
    task: "booking_review",
    system: model.system,
    prompt: model.prompt,
    schema: model.schema,
    parse: BookingReviewModelOutputSchema,
    fieldsSent: BOOKING_REVIEW_FIELDS_SENT,
    cloudModel: deps.config.reviewModel,
  }, deps);
  if (result.status === "ok") {
    return api.submitBookingReview(model.review_id, { raw: JSON.stringify(result.value), source: result.source, model: deps.config.reviewModel });
  }
  const code = result.route.kind === "needs_connection" ? "offline"
    : result.route.kind === "off" ? "cloud_off"
    : result.error === "model_error" ? "model_error" : "no_model";
  return api.failBookingReview(model.review_id, code);
}
