import { voiceError, type VoiceAdapter } from "./dictation";

type RecognitionResult = { isFinal: boolean; [index: number]: { transcript: string } };
type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onstart: (() => void) | null; onend: (() => void) | null;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
type VoiceWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition; AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
const browser = () => typeof window === "undefined" ? undefined : window as VoiceWindow;
export const voiceInputAvailable = () => Boolean(browser()?.SpeechRecognition || browser()?.webkitSpeechRecognition);

/** Web Speech handles transcription; a separate, local Web Audio analyser
 * measures the same microphone. No recording or audio upload is made by WIBEZ. */
export const beginVoiceInput: VoiceAdapter = async (events, signal) => {
  const target = browser(), SpeechRecognition = target?.SpeechRecognition ?? target?.webkitSpeechRecognition;
  if (!SpeechRecognition || !target?.navigator.mediaDevices?.getUserMedia) throw Error("Voice input is unavailable in this browser. Use Safari, Chrome or the mobile app.");
  const recognizer = new SpeechRecognition();
  let stream: MediaStream | undefined, audio: AudioContext | undefined, source: MediaStreamAudioSourceNode | undefined;
  let frame = 0, closed = false, last = 0;
  const cancel = () => {
    if (closed) return; closed = true;
    recognizer.onstart = null; recognizer.onresult = null; recognizer.onend = null; recognizer.onerror = null;
    try { recognizer.abort(); } catch { /* Some browsers reject abort before start. */ }
    target.cancelAnimationFrame(frame); source?.disconnect();
    stream?.getTracks().forEach(track => track.stop()); void audio?.close().catch(() => {});
    signal.removeEventListener("abort", cancel); target.document.removeEventListener("visibilitychange", hide);
  };
  const hide = () => { if (target.document.hidden) { cancel(); events.onEnd(); } };
  signal.addEventListener("abort", cancel, { once: true });
  target.document.addEventListener("visibilitychange", hide);
  try {
    stream = await target.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false });
    if (closed || signal.aborted) { stream.getTracks().forEach(track => track.stop()); throw Error("Voice input cancelled."); }
    const Audio = target.AudioContext ?? target.webkitAudioContext;
    if (Audio) {
      try {
        const context = new Audio(); audio = context; await context.resume();
        if (closed || signal.aborted) { void context.close(); throw Error("Voice input cancelled."); }
        const analyser = context.createAnalyser(); analyser.fftSize = 256;
        source = context.createMediaStreamSource(stream); source.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        const meter = (time: number) => {
          if (closed) return;
          if (time - last >= 80) {
            analyser.getByteTimeDomainData(data);
            const rms = Math.sqrt(data.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0) / data.length);
            events.onLevel(Math.min(1, Math.max(0, (rms - .008) * 7))); last = time;
          }
          frame = target.requestAnimationFrame(meter);
        };
        frame = target.requestAnimationFrame(meter);
      } catch { if (closed || signal.aborted) throw Error("Voice input cancelled."); /* Dictation can work without a Web Audio meter. */ }
    }
    recognizer.lang = "en-SG"; recognizer.interimResults = true; recognizer.continuous = false; recognizer.maxAlternatives = 1;
    recognizer.onstart = events.onStart;
    recognizer.onresult = event => events.onText(Array.from(event.results, result => result[0]?.transcript ?? "").join(" "));
    recognizer.onend = () => { cancel(); events.onEnd(); };
    recognizer.onerror = event => { if (event.error !== "aborted") events.onError(voiceError(event.error)); cancel(); events.onEnd(); };
    recognizer.start();
    return { stop: () => recognizer.stop(), cancel };
  } catch (error) {
    cancel();
    if (error instanceof Error && ["NotAllowedError", "PermissionDeniedError"].includes(error.name)) throw Error(voiceError("not-allowed"));
    throw error;
  }
};
