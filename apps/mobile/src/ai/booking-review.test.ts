import { describe, expect, it, vi } from "vitest";
import type { BookingReview } from "@wibez/core";
import { DEFAULT_AI_CONFIG } from "./ai-config";
import { runBookingReview, type BookingReviewApi } from "./booking-review";
import { MODE } from "./router";
import type { Generate } from "./run-task";

const answer = { listed_price: { quote: "$40++", source_url: "https://x.sg" }, service_and_tax: { quote: "", source_url: "" },
  deposit: { quote: "", source_url: "" }, cancellation: { quote: "", source_url: "" }, minimum_spend: { quote: "", source_url: "" },
  time_limit: { quote: "", source_url: "" }, other_terms: [] };
const review = { id: "r1", status: "ready" } as unknown as BookingReview;

function api(): BookingReviewApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    startBookingReview: vi.fn(async () => { calls.push("start"); return { review_id: "r1", system: "s", prompt: "p", schema: {} }; }),
    submitBookingReview: vi.fn(async () => { calls.push("submit"); return review; }),
    failBookingReview: vi.fn(async (_id, code) => { calls.push(`fail:${code}`); return review; }),
  };
}

describe("runBookingReview", () => {
  it("runs only in the cloud, on the review model, and sends the raw answer to the server gate", async () => {
    const gen = vi.fn<Generate>(async () => ({ text: JSON.stringify(answer), source: "in_cloud" }));
    const a = api();
    await runBookingReview(a, { setId: "s1", suggestionId: "o1", headcount: 4 }, { generate: gen, config: DEFAULT_AI_CONFIG, online: true, device: "available", record: () => {} });
    expect(gen).toHaveBeenCalledWith(expect.objectContaining({ mode: MODE.ONLY_IN_CLOUD, cloudModel: "gemini-3.8-flash" }));
    expect(a.submitBookingReview).toHaveBeenCalledWith("r1", { raw: JSON.stringify(answer), source: "in_cloud", model: "gemini-3.8-flash" });
  });

  it("never falls back to the device when offline, and tells the server at once", async () => {
    const gen = vi.fn<Generate>();
    const a = api();
    await runBookingReview(a, { setId: "s1", suggestionId: "o1", headcount: 4 }, { generate: gen, config: DEFAULT_AI_CONFIG, online: false, device: "available", record: () => {} });
    expect(gen).not.toHaveBeenCalled();
    expect(a.calls).toEqual(["start", "fail:offline"]);
  });

  it("reports a model error as a failed check", async () => {
    const gen = vi.fn<Generate>(async () => { throw new Error("403 App Check"); });
    const a = api();
    await runBookingReview(a, { setId: "s1", suggestionId: "o1", headcount: 4 }, { generate: gen, config: DEFAULT_AI_CONFIG, online: true, device: "unavailable", record: () => {} });
    expect(a.calls).toEqual(["start", "fail:model_error"]);
  });
});
