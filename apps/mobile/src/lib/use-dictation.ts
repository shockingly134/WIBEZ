import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, AppState } from "react-native";
import { appendDictation, createDictation, type VoiceCapture } from "./dictation";
import { beginVoiceInput } from "./voice-input";

export function useDictation(onText: (text: string) => void, onError: (message: string) => void) {
  const [status, setStatus] = useState<"off" | "starting" | "listening">("off");
  const level = useRef(new Animated.Value(0)).current;
  const current = useRef<VoiceCapture | null>(null), textHandler = useRef(onText), errorHandler = useRef(onError);
  textHandler.current = onText; errorHandler.current = onError;
  const cancel = useCallback(() => { current.current?.cancel(); current.current = null; level.stopAnimation(); level.setValue(0); setStatus("off"); }, [level]);
  const start = useCallback((draft: string) => {
    if (current.current) return;
    setStatus("starting");
    const capture = createDictation(beginVoiceInput, {
      onStart: () => setStatus("listening"),
      onText: text => textHandler.current(appendDictation(draft, text)),
      onLevel: value => Animated.timing(level, { toValue: value, duration: 90, useNativeDriver: true }).start(),
      onEnd: () => { current.current = null; setStatus("off"); },
      onError: message => errorHandler.current(message),
    });
    current.current = capture;
  }, [level]);
  const stop = useCallback(() => current.current?.stop(), []);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", state => { if (state !== "active") cancel(); });
    return () => { subscription.remove(); cancel(); };
  }, [cancel]);
  return { status, level, start, stop, cancel };
}
