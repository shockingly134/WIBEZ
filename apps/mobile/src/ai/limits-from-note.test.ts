import { describe, expect, it } from "vitest";
import { LimitsNoteModelOutputSchema, type LimitsNoteModelOutput } from "@wibez/core";
import { DEFAULT_LIMITS_FORM, toPayload } from "@/lib/planning-limits";
import { guardCall, routeTask, MODE } from "./router";
import { LIMITS_SYSTEM_PROMPT, limitsPrompt, minutesFromPhrase, resolveLimits, snapTravel } from "./limits-from-note";

const out = (o: Partial<LimitsNoteModelOutput>): LimitsNoteModelOutput =>
  ({ ceiling_phrase: "", comfort_phrase: "", halal_phrase: "", travel_phrase: "", ...o });
const form = { ...DEFAULT_LIMITS_FORM };

describe("limits from a note", () => {
  it("fills ceiling, comfort, halal and travel from the member's own words", () => {
    const note = "Knee still bad. Keep it under $25, ideally $15. I only eat halal. 30 min max travel pls";
    const r = resolveLimits(out({ ceiling_phrase: "under $25", comfort_phrase: "ideally $15", halal_phrase: "I only eat halal", travel_phrase: "30 min max" }), note, form);
    expect(r.patch).toEqual({ ceiling: "25", comfort: "15", halal: true, travelMin: 30 });
    expect(r.filled.map((f) => f.label)).toEqual(["Ceiling S$25", "Comfortable S$15", "Needs halal food", "Travel up to 30 min"]);
    expect(toPayload({ ...form, ...r.patch })).toMatchObject({ ok: true, payload: { budget_limit_cents: 2500, budget_comfort_cents: 1500, halal_required: true, travel_comfort_min: 30 } });
  });

  it("drops any phrase that is not in the note, so the model can point but never invent", () => {
    const r = resolveLimits(out({ ceiling_phrase: "under $90", halal_phrase: "halal only", travel_phrase: "an hour" }), "cheap please, I'm broke", form);
    expect(r.patch).toEqual({});
    expect(r.filled).toEqual([]);
  });

  it("never switches halal on from a negation", () => {
    for (const phrase of ["no need halal", "don't need halal", "not halal"]) {
      expect(resolveLimits(out({ halal_phrase: phrase }), `${phrase} lah`, form).patch.halal).toBeUndefined();
    }
  });

  it("keeps cents exact and refuses a comfortable budget above the ceiling", () => {
    expect(resolveLimits(out({ ceiling_phrase: "S$12.50 max" }), "S$12.50 max", form).patch.ceiling).toBe("12.50");
    const r = resolveLimits(out({ ceiling_phrase: "max $20", comfort_phrase: "around $30" }), "max $20, around $30 ok", form);
    expect(r.patch).toEqual({ ceiling: "20" });
    // Against a ceiling already in the form, too.
    expect(resolveLimits(out({ comfort_phrase: "around $30" }), "around $30", { ...form, ceiling: "20" }).patch).toEqual({});
  });

  it("does not repeat the ceiling as the comfortable budget", () => {
    expect(resolveLimits(out({ ceiling_phrase: "under $25", comfort_phrase: "under $25" }), "under $25", form).patch).toEqual({ ceiling: "25" });
  });

  it("ignores amounts over the planning cap", () => {
    expect(resolveLimits(out({ ceiling_phrase: "$99999" }), "$99999", form).patch).toEqual({});
  });

  it("reads travel time in minutes or hours and only ever snaps down", () => {
    expect(minutesFromPhrase("30 min max")).toBe(30);
    expect(minutesFromPhrase("half an hour")).toBe(30);
    expect(minutesFromPhrase("not more than an hour")).toBe(60);
    expect(minutesFromPhrase("1.5 hours")).toBe(90);
    expect(minutesFromPhrase("far")).toBeNull();
    expect(snapTravel(25)).toBe(20);
    expect(snapTravel(90)).toBe(60);
    expect(snapTravel(5)).toBe(15);
  });

  it("asks for phrases in the task's schema, with the note as the prompt", () => {
    expect(LimitsNoteModelOutputSchema.safeParse(out({})).success).toBe(true);
    expect(LimitsNoteModelOutputSchema.safeParse({ ...out({}), budget_cents: 2500 }).success).toBe(false);
    expect(LIMITS_SYSTEM_PROMPT).toContain("EXACTLY");
    expect(limitsPrompt("  under $25 ")).toBe("My note: under $25");
  });
});

describe("limits_from_note routing (the note never leaves the device)", () => {
  const config = { aiEnabled: true, cloudEnabled: true, deviceCharBudget: 18_000 };
  it("runs on the device or not at all", () => {
    expect(routeTask({ task: "limits_from_note", online: true, device: "available", promptChars: 50, config })).toMatchObject({ kind: "model", mode: MODE.ONLY_ON_DEVICE });
    expect(routeTask({ task: "limits_from_note", online: true, device: "unavailable", promptChars: 50, config }).kind).toBe("manual");
    expect(routeTask({ task: "limits_from_note", online: true, device: "downloadable", promptChars: 50, config }).kind).toBe("needs_setup");
  });
  it("is forced back on the device by the pre-call guard", () => {
    expect(guardCall({ task: "limits_from_note", mode: MODE.PREFER_IN_CLOUD, device: "available" })).toEqual({ action: "call", mode: MODE.ONLY_ON_DEVICE, corrected: true });
    expect(guardCall({ task: "limits_from_note", mode: MODE.ONLY_ON_DEVICE, device: "unavailable" }).action).toBe("stop");
  });
});
