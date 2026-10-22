import { afterEach, describe, expect, it, vi } from "vitest";
import { appendDictation, clampVoiceLevel, createDictation, voiceError, type VoiceCallbacks, type VoiceCapture } from "./dictation";
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };
function fixture() {
  const events: VoiceCallbacks = { onStart: vi.fn(), onText: vi.fn(), onLevel: vi.fn(), onEnd: vi.fn(), onError: vi.fn() };
  let relay!: VoiceCallbacks;
  const capture = { stop: vi.fn(), cancel: vi.fn() };
  const adapter = vi.fn(async (callbacks: VoiceCallbacks) => { relay = callbacks; return capture; });
  const session = createDictation(adapter, events);
  return { events, capture, adapter, session, relay: () => relay };
}
afterEach(() => vi.useRealTimers());
describe("private voice drafts", () => {
  it("keeps typed text and replaces interim speech without duplicating words", () => {
    const typed = "Plan badminton";
    expect(appendDictation(typed, "on" )).toBe("Plan badminton on");
    expect(appendDictation(typed, "on Friday")).toBe("Plan badminton on Friday");
    expect(appendDictation("", "Hello")).toBe("Hello");
    expect(appendDictation("x".repeat(3999), "extra")).toHaveLength(4000);
  });
  it("clamps microphone measurements and rejects non-finite values", () => {
    expect([-1, .5, 2, NaN, Infinity].map(clampVoiceLevel)).toEqual([0, .5, 1, 0, 0]);
  });
  it("relays text and audio level only until cancelled", async () => {
    const f = fixture(); await flush();
    f.relay().onStart(); f.relay().onText("draft only"); f.relay().onLevel(2);
    expect(f.events.onText).toHaveBeenCalledWith("draft only"); expect(f.events.onLevel).toHaveBeenLastCalledWith(1);
    f.session.cancel(); f.relay().onText("old account"); f.relay().onStart(); f.relay().onError("late");
    expect(f.events.onText).toHaveBeenCalledTimes(1); expect(f.events.onStart).toHaveBeenCalledTimes(1);
    expect(f.events.onError).not.toHaveBeenCalled(); expect(f.capture.cancel).toHaveBeenCalledTimes(1); expect(f.events.onEnd).toHaveBeenCalledTimes(1);
  });
  it("cancels a permission request before its adapter can start", async () => {
    const f = fixture(); f.session.cancel(); await flush(); expect(f.adapter).not.toHaveBeenCalled();
  });
  it("closes a late capture after permissions resolve on another screen/account", async () => {
    let resolve!: (capture: VoiceCapture) => void;
    const pending = new Promise<VoiceCapture>(done => { resolve = done; });
    const events: VoiceCallbacks = { onStart: vi.fn(), onText: vi.fn(), onLevel: vi.fn(), onEnd: vi.fn(), onError: vi.fn() };
    const session = createDictation(async () => pending, events); await flush(); session.cancel();
    const capture = { stop: vi.fn(), cancel: vi.fn() }; resolve(capture); await flush();
    expect(capture.cancel).toHaveBeenCalledTimes(1); expect(events.onError).not.toHaveBeenCalled();
  });
  it("stopping permits one final transcript, then discards later callbacks", async () => {
    const f = fixture(); await flush(); f.session.stop(); expect(f.capture.stop).toHaveBeenCalledTimes(1);
    f.relay().onText("final draft"); f.relay().onEnd(); f.relay().onText("late"); f.relay().onEnd();
    expect(f.events.onText).toHaveBeenCalledTimes(1); expect(f.events.onEnd).toHaveBeenCalledTimes(1);
  });
  it("bounds capture to 60 seconds and closes a recognizer that never ends", async () => {
    vi.useFakeTimers(); const f = fixture(); await flush();
    await vi.advanceTimersByTimeAsync(60_000); expect(f.capture.stop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4000); expect(f.capture.cancel).toHaveBeenCalledTimes(1); expect(f.events.onEnd).toHaveBeenCalledTimes(1);
  });
  it("reports permission failures and releases resources", async () => {
    const f = fixture(); await flush(); f.relay().onError(voiceError("not-allowed"));
    expect(f.events.onError).toHaveBeenCalledWith("Allow microphone and speech access in your device settings.");
    expect(f.capture.cancel).toHaveBeenCalledTimes(1); expect(f.events.onLevel).toHaveBeenLastCalledWith(0);
  });
});
