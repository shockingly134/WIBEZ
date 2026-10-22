import { requireOptionalNativeModule } from "expo";
import type { ExpoSpeechRecognitionModule } from "expo-speech-recognition";
import { voiceError, type VoiceAdapter } from "./dictation";

const speechModule = () => requireOptionalNativeModule<typeof ExpoSpeechRecognitionModule>("ExpoSpeechRecognition");
export const voiceInputAvailable = () => { try { return speechModule()?.isRecognitionAvailable() ?? false; } catch { return false; } };
export const beginVoiceInput: VoiceAdapter = async (events, signal) => {
  const recognizer = speechModule();
  if (!recognizer) throw Error("Voice input needs a WIBEZ development or release build. It is unavailable in Expo Go.");
  if (!recognizer.isRecognitionAvailable()) throw Error("Speech recognition is unavailable. Check your device’s speech settings.");
  const permission = await recognizer.requestPermissionsAsync();
  if (signal.aborted) throw Error("Voice input cancelled.");
  if (!permission.granted) throw Error(voiceError("not-allowed"));
  const listeners = [
    recognizer.addListener("start", events.onStart),
    recognizer.addListener("result", event => events.onText(event.results[0]?.transcript ?? "")),
    recognizer.addListener("volumechange", event => events.onLevel(Math.max(0, event.value) / 10)),
    recognizer.addListener("end", events.onEnd),
    recognizer.addListener("error", event => { if (event.error !== "aborted") events.onError(voiceError(event.error)); }),
  ];
  let closed = false;
  const cancel = () => {
    if (closed) return; closed = true;
    listeners.forEach(listener => listener.remove());
    signal.removeEventListener("abort", cancel);
    try { recognizer.abort(); } catch { /* Capture may already be closed by the OS. */ }
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    recognizer.start({ lang: "en-SG", interimResults: true, continuous: false, maxAlternatives: 1,
      recordingOptions: { persist: false }, volumeChangeEventOptions: { enabled: true, intervalMillis: 100 } });
  } catch (error) { cancel(); throw error; }
  return { stop: () => recognizer.stop(), cancel };
};
