/** What the admin is shown about AI advice on a change request, and what AI text may never say. */
import { describe, expect, it } from "vitest";
import {
  ChangeCheckFailedSchema, ChangeCheckSubmitSchema, DeviceCheckSchema, changeAdviceHeadline, safeAdviceText, type ChangeAdvice,
} from "../change-advice";

const advice = (over: Partial<ChangeAdvice> = {}): ChangeAdvice => ({
  suggestion_id: "00000000-0000-4000-8000-000000000001", state: "pending", error: null, reason: null, citations: [], sources: [],
  checked_at: null, device_verdict: null, device_reason: null, created_at: "2026-12-01T10:00:00.000Z", ...over,
});
const now = Date.parse("2026-12-01T10:01:00.000Z");

describe("AI text about a change", () => {
  it("never says something is possible, available or booked", () => {
    for (const text of ["It is possible", "That is impossible", "Slots are available", "No availability", "Your court is booked", "It is confirmed", "The room is reserved"]) {
      expect(safeAdviceText(text, 300), text).toBeNull();
    }
  });
  it("keeps other text, on one line and bounded", () => {
    expect(safeAdviceText("  The venue\n closes   at 9pm ", 300)).toBe("The venue closes at 9pm");
    expect(safeAdviceText("x".repeat(500), 300)).toHaveLength(300);
    expect(safeAdviceText("   ", 300)).toBeNull();
  });
});

describe("the console headline", () => {
  it("says the admin can decide while W is still checking, and gives up after ten minutes", () => {
    expect(changeAdviceHeadline(advice(), now)).toBe("W is still checking. You can decide now.");
    expect(changeAdviceHeadline(advice(), now + 10 * 60_000)).toBe("No advice: W's check did not finish.");
  });
  it("labels a concern as checked only when its quote was found, and unverified otherwise", () => {
    expect(changeAdviceHeadline(advice({ state: "concern_verified" }), now)).toBe("W (AI) raised a concern. Quote found on the source below.");
    expect(changeAdviceHeadline(advice({ state: "concern_unverified" }), now)).toBe("W (AI) raised a concern. Unverified: no source backs it.");
  });
  it("never says more than looks possible", () => {
    expect(changeAdviceHeadline(advice({ state: "looks_possible" }), now)).toBe("W (AI): looks possible. Not a confirmation.");
    for (const state of ["off", "unavailable"] as const) {
      expect(changeAdviceHeadline(advice({ state }), now)).not.toMatch(/possible|available/i);
    }
  });
});

describe("what the client may send", () => {
  const claim = "00000000-0000-4000-8000-000000000002";
  it("accepts only a cloud answer for the cloud check", () => {
    expect(ChangeCheckSubmitSchema.safeParse({ claim, raw: "{}", source: "in_cloud", model: "m" }).success).toBe(true);
    expect(ChangeCheckSubmitSchema.safeParse({ claim, raw: "{}", source: "on_device", model: "m" }).success).toBe(false);
    expect(ChangeCheckSubmitSchema.safeParse({ claim, raw: "x".repeat(20_001), source: "in_cloud", model: "m" }).success).toBe(false);
  });
  it("lets a failure be reported before anything was claimed", () => {
    expect(ChangeCheckFailedSchema.safeParse({ code: "unsupported" }).success).toBe(true);
    expect(ChangeCheckFailedSchema.safeParse({ code: "unsupported", claim }).success).toBe(true);
    expect(ChangeCheckFailedSchema.safeParse({ code: "rejected" }).success).toBe(false);
  });
  it("has no device verdict that rejects", () => {
    expect(DeviceCheckSchema.safeParse({ verdict: "concern", reason: "" }).success).toBe(true);
    expect(DeviceCheckSchema.safeParse({ verdict: "reject", reason: "" }).success).toBe(false);
  });
});
