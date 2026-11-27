import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SuggestionSet } from "@wibez/core";
import { DEFAULT_AI_CONFIG } from "./ai-config";
import type { LedgerEntry } from "./ledger";
import { MODE } from "./router";
import type { Generate, RunDeps } from "./run-task";
import { clearPendingVenueGenerations, completeVenueSuggestions, runVenueModel, withVenueDeadline } from "./venue-suggestions";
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

describe("runVenueModel: options go through the same router, guard and ledger", () => {
  const answer = { suggestions: [{ title: "Bowling night", activity_type: "bowling", venue_name: "Superbowl", source_url: "https://example.sg", why_it_fits: "Indoor" }] };
  const setup = (over: Partial<RunDeps> = {}) => {
    const ledger: LedgerEntry[] = [];
    const generate = vi.fn<Generate>(async () => ({ text: JSON.stringify(answer), source: "in_cloud" }));
    const deps: RunDeps = { generate, config: DEFAULT_AI_CONFIG, online: true, device: "unavailable", record: (e) => ledger.push(e), ...over };
    return { ledger, generate, deps };
  };

  it("writes options with prefer_in_cloud and records only plan fields and search results", async () => {
    const { ledger, generate, deps } = setup();
    expect(JSON.parse(await runVenueModel(input, deps))).toEqual(answer);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ mode: MODE.PREFER_IN_CLOUD, cloudModel: "gemini-test" }));
    expect(ledger).toEqual([expect.objectContaining({ task: "compose_options", mode: MODE.PREFER_IN_CLOUD, source: "in_cloud", fieldsSent: ["plan fields", "search results"] })]);
  });

  it("uses only_in_cloud when the prompt is too long for the device, and for every refine", async () => {
    const long = setup();
    await runVenueModel({ ...input, prompt: "x".repeat(DEFAULT_AI_CONFIG.deviceCharBudget + 1) }, long.deps);
    expect(long.generate).toHaveBeenCalledWith(expect.objectContaining({ mode: MODE.ONLY_IN_CLOUD }));
    const refine = setup();
    await runVenueModel({ ...input, version: 2 }, refine.deps);
    expect(refine.generate).toHaveBeenCalledWith(expect.objectContaining({ mode: MODE.ONLY_IN_CLOUD }));
    expect(refine.ledger[0]).toMatchObject({ task: "refine_options" });
  });

  it("runs on the device when cloud AI is switched off and the device can, else makes no call", async () => {
    const onDevice = setup({ config: { ...DEFAULT_AI_CONFIG, cloudEnabled: false }, device: "available" });
    onDevice.generate.mockResolvedValue({ text: JSON.stringify(answer), source: "on_device" });
    await runVenueModel(input, onDevice.deps);
    expect(onDevice.generate).toHaveBeenCalledWith(expect.objectContaining({ mode: MODE.ONLY_ON_DEVICE }));
    const none = setup({ config: { ...DEFAULT_AI_CONFIG, cloudEnabled: false } });
    await expect(runVenueModel(input, none.deps)).rejects.toThrow("Cloud AI is switched off for now");
    expect(none.generate).not.toHaveBeenCalled();
  });

  it("throws after unusable answers, so the server records a failed run", async () => {
    const { generate, deps } = setup();
    generate.mockResolvedValue({ text: "{\"nope\":1}", source: "in_cloud" });
    await expect(runVenueModel(input, deps)).rejects.toThrow();
  });
});
