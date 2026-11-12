export type VoiceCallbacks = {
  onStart: () => void;
  onText: (text: string) => void;
  onLevel: (level: number) => void;
  onEnd: () => void;
  onError: (message: string) => void;
};
export type VoiceCapture = { stop: () => void; cancel: () => void };
export type VoiceAdapter = (events: VoiceCallbacks, signal: AbortSignal) => Promise<VoiceCapture>;

export const clampVoiceLevel = (level: number) => Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : 0;
export const appendDictation = (draft: string, speech: string) => `${draft.trimEnd()}${draft.trim() && speech.trim() ? " " : ""}${speech}`.slice(0, 4000);
export function voiceError(code: string) {
  switch (code) {
    case "not-allowed": case "service-not-allowed": return "Allow microphone and speech access in your device settings.";
    case "audio-capture": return "Microphone unavailable. Check whether another app is using it.";
    case "network": return "Speech recognition lost its connection. Your draft is still here.";
    case "language-not-supported": return "English speech recognition is unavailable on this device.";
    case "no-speech": return "No speech detected. Tap the microphone to try again.";
    default: return "Could not transcribe speech. Type your message or try again.";
  }
}

/** Owns one capture. Late permissions/results cannot survive cancellation,
 * navigation or an account switch. Dictation never sends a message. */
export function createDictation(adapter: VoiceAdapter, events: VoiceCallbacks): VoiceCapture {
  const abort = new AbortController();
  let active = true, capture: VoiceCapture | undefined;
  let finalTimer: ReturnType<typeof setTimeout> | undefined;
  const limit = setTimeout(() => stop(), 60_000);
  const finish = () => {
    if (!active) return;
    active = false; clearTimeout(limit); clearTimeout(finalTimer);
    abort.abort(); capture?.cancel(); events.onLevel(0); events.onEnd();
  };
  const stop = () => {
    if (!active) return;
    if (!capture) { finish(); return; }
    capture.stop();
    if (active && !finalTimer) finalTimer = setTimeout(finish, 4000);
  };
  const relay: VoiceCallbacks = {
    onStart: () => { if (active) events.onStart(); },
    onText: text => { if (active) events.onText(text.slice(0, 4000)); },
    onLevel: level => { if (active) events.onLevel(clampVoiceLevel(level)); },
    onEnd: finish,
    onError: message => { if (active) { events.onError(message); finish(); } },
  };
  void Promise.resolve().then(() => active ? adapter(relay, abort.signal) : undefined).then(value => {
    if (!value) return;
    if (!active) value.cancel(); else capture = value;
  }).catch(error => {
    if (active) { events.onError(error instanceof Error ? error.message : "Voice input is unavailable."); finish(); }
  });
  return { stop, cancel: finish };
}
