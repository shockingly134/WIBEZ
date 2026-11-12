import { afterEach, describe, expect, it, vi } from "vitest";
import { beginVoiceInput } from "./voice-input";
import type { VoiceCallbacks } from "./dictation";
const callbacks = (): VoiceCallbacks => ({ onStart: vi.fn(), onText: vi.fn(), onLevel: vi.fn(), onEnd: vi.fn(), onError: vi.fn() });
function browserFixture() {
  const stopTrack = vi.fn(), disconnect = vi.fn(), close = vi.fn(async () => {});
  const stream = { getTracks: () => [{ stop: stopTrack }] };
  const result = { getUserMedia: vi.fn(async () => stream), stopTrack, disconnect, close };
  class Recognition {
    static current: Recognition;
    onstart: (() => void) | null = null; onend: (() => void) | null = null;
    onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    start = vi.fn(() => this.onstart?.()); stop = vi.fn(); abort = vi.fn();
    constructor() { Recognition.current = this; }
  }
  let sample = 148;
  class Audio {
    resume = async () => {}; close = close;
    createAnalyser = () => ({ fftSize: 256, getByteTimeDomainData: (data: Uint8Array) => data.fill(sample) });
    createMediaStreamSource = () => ({ connect: vi.fn(), disconnect });
  }
  let meter: ((time: number) => void) | undefined;
  const win = { SpeechRecognition: Recognition, AudioContext: Audio, navigator: { mediaDevices: result },
    document: { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    requestAnimationFrame: vi.fn((callback: (time: number) => void) => { meter = callback; return 1; }), cancelAnimationFrame: vi.fn() };
  vi.stubGlobal("window", win);
  return { ...result, win, recognition: () => Recognition.current, measure: (time: number) => meter?.(time), silence: () => { sample = 128; } };
}
afterEach(() => vi.unstubAllGlobals());
describe("browser voice capture lifecycle", () => {
  it("meters microphone samples and returns draft text without submitting anything", async () => {
    const f = browserFixture(), events = callbacks(), abort = new AbortController();
    const capture = await beginVoiceInput(events, abort.signal);
    f.recognition().onresult?.({ results: [{ isFinal: true, 0: { transcript: "Plan badminton" } }] }); f.measure(100);
    expect(events.onStart).toHaveBeenCalledTimes(1); expect(events.onText).toHaveBeenCalledWith("Plan badminton");
    expect(events.onLevel).toHaveBeenLastCalledWith(1); f.silence(); f.measure(200); expect(events.onLevel).toHaveBeenLastCalledWith(0);
    capture.stop(); expect(f.recognition().stop).toHaveBeenCalledTimes(1);
    capture.cancel(); expect(f.stopTrack).toHaveBeenCalledTimes(1); expect(f.disconnect).toHaveBeenCalledTimes(1); expect(f.close).toHaveBeenCalledTimes(1);
  });
  it("releases a microphone granted after navigation already cancelled capture", async () => {
    const f = browserFixture(), events = callbacks(), abort = new AbortController();
    let grant!: (stream: Awaited<ReturnType<typeof f.getUserMedia>>) => void;
    f.getUserMedia.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; }));
    const capture = beginVoiceInput(events, abort.signal); abort.abort(); grant({ getTracks: () => [{ stop: f.stopTrack }] });
    await expect(capture).rejects.toThrow("cancelled"); expect(f.stopTrack).toHaveBeenCalledTimes(1); expect(events.onStart).not.toHaveBeenCalled();
  });
  it("permission denial reports a useful error without starting recognition", async () => {
    const f = browserFixture(), events = callbacks();
    f.getUserMedia.mockRejectedValueOnce(Object.assign(new Error("private browser detail"), { name: "NotAllowedError" }));
    await expect(beginVoiceInput(events, new AbortController().signal)).rejects.toThrow("Allow microphone and speech access");
    expect(f.recognition().start).not.toHaveBeenCalled();
  });
  it("cleans up tracks and audio when recognition fails", async () => {
    const f = browserFixture(), events = callbacks(); await beginVoiceInput(events, new AbortController().signal);
    f.recognition().onerror?.({ error: "network" });
    expect(f.stopTrack).toHaveBeenCalledTimes(1); expect(f.close).toHaveBeenCalledTimes(1); expect(events.onError).toHaveBeenCalledWith("Speech recognition lost its connection. Your draft is still here.");
  });
});
