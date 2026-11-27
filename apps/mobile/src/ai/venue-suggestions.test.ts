import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SuggestionSet } from "@wibez/core";
import { clearPendingVenueGenerations, completeVenueSuggestions, withVenueDeadline } from "./venue-suggestions";
const set = { id: "set", generating_version: 1 } as SuggestionSet;
const input = { version: 1, claim: "claim", model: "gemini-test", system: "system", prompt: "public source evidence" };
beforeEach(clearPendingVenueGenerations);
describe("Firebase venue generation", () => {
  it("runs the server prompt and submits raw output for server validation", async () => {
    const ready = { ...set, generating_version: null };
    const api = { claimFirebaseGeneration: vi.fn().mockResolvedValue(input), submitFirebaseGeneration: vi.fn().mockResolvedValue(ready) };
    const generate = vi.fn().mockResolvedValue('{"suggestions":[]}');
    expect(await completeVenueSuggestions(api, set, generate)).toBe(ready);
    expect(generate).toHaveBeenCalledWith(input);
    expect(api.submitFirebaseGeneration).toHaveBeenCalledWith("set", { version: 1, claim: "claim", raw: '{"suggestions":[]}' });
  });
  it("does not run a model for an unready handoff or another tab's active claim", async () => {
    const api = { claimFirebaseGeneration: vi.fn().mockResolvedValue(null), submitFirebaseGeneration: vi.fn() };
    const generate = vi.fn();
    expect(await completeVenueSuggestions(api, set, generate)).toBe(set);
    expect(generate).not.toHaveBeenCalled();
  });
  it("reports model failure without a fake successful result", async () => {
    const api = { claimFirebaseGeneration: vi.fn().mockResolvedValue(input), submitFirebaseGeneration: vi.fn().mockResolvedValue(set) };
    await completeVenueSuggestions(api, set, vi.fn().mockRejectedValue(new Error("App Check failed")));
    expect(api.submitFirebaseGeneration).toHaveBeenCalledWith("set", { version: 1, claim: "claim", failed: true });
  });
  it("does not misreport a submission error as an inference failure", async () => {
    const api = { claimFirebaseGeneration: vi.fn().mockResolvedValue(input), submitFirebaseGeneration: vi.fn().mockRejectedValue(new Error("Network unavailable")) };
    await expect(completeVenueSuggestions(api, set, vi.fn().mockResolvedValue("raw"))).rejects.toThrow("Network unavailable");
    expect(api.submitFirebaseGeneration).toHaveBeenCalledTimes(1);
    api.submitFirebaseGeneration.mockResolvedValueOnce(set);
    const secondGenerate = vi.fn();
    await completeVenueSuggestions(api, set, secondGenerate);
    expect(secondGenerate).not.toHaveBeenCalled();
    expect(api.claimFirebaseGeneration).toHaveBeenCalledTimes(1);
  });
  it("does not run a late claim after the identity changes", async () => {
    let claim!: (value: typeof input) => void;
    const api = { claimFirebaseGeneration: vi.fn(() => new Promise<typeof input>(resolve => { claim = resolve; })), submitFirebaseGeneration: vi.fn() };
    const generate = vi.fn();
    const completion = completeVenueSuggestions(api, set, generate);
    clearPendingVenueGenerations();
    claim(input);
    await expect(completion).rejects.toMatchObject({ code: "suggestion_session_changed" });
    expect(generate).not.toHaveBeenCalled();
    expect(api.submitFirebaseGeneration).not.toHaveBeenCalled();
  });
  it("discards an in-flight model answer without submitting or caching it for the next identity", async () => {
    let finish!: (value: string) => void;
    const api = { claimFirebaseGeneration: vi.fn().mockResolvedValue(input), submitFirebaseGeneration: vi.fn().mockResolvedValue(set) };
    const generate = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    const completion = completeVenueSuggestions(api, set, generate);
    await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
    clearPendingVenueGenerations();
    finish("previous member's answer");
    await expect(completion).rejects.toMatchObject({ code: "suggestion_session_changed" });
    expect(api.submitFirebaseGeneration).not.toHaveBeenCalled();
    api.claimFirebaseGeneration.mockResolvedValueOnce(null);
    await completeVenueSuggestions(api, set, vi.fn());
    expect(api.claimFirebaseGeneration).toHaveBeenCalledTimes(2);
    expect(api.submitFirebaseGeneration).not.toHaveBeenCalled();
  });
});

it("bounds initialization plus inference, ignoring late successful output", async () => {
  vi.useFakeTimers();
  try {
    let finish!: (value: string) => void;
    const promise = withVenueDeadline(() => new Promise<string>(resolve => { finish = resolve; }), 60_000);
    const assertion = expect(promise).rejects.toThrow("Gemini timed out");
    await vi.advanceTimersByTimeAsync(60_001);
    await assertion;
    finish("late output");
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});
