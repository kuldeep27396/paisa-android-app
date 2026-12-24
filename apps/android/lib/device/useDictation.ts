import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";

import { Speech, useSpeechRecognitionEvent } from "@/lib/speech";

export type DictationProblem = "denied" | "no-speech" | "unsupported" | "needs-language" | "error";

export const DICTATION_MESSAGES: Record<DictationProblem, string> = {
  denied: "Paisa can't use the microphone. Allow it in the phone's settings to speak an expense.",
  "no-speech": "I didn't hear anything. Tap the microphone and try again.",
  unsupported: "This phone can't turn speech into text on the phone itself. Paisa never sends your voice anywhere, so type it instead.",
  "needs-language": "The phone needs its English (India) speech pack before it can listen without the internet.",
  error: "Listening stopped unexpectedly. Try again, or type it instead.",
};

const MAX_LISTEN_MS = 15_000;
const LANGUAGE = "en-IN";

/**
 * Speech to text that stays on the phone. It listens only between a tap on the microphone and the first
 * pause (or a second tap, or 15 seconds), and refuses to start if the phone would send audio elsewhere.
 */
export function useDictation(onText: (text: string, final: boolean) => void) {
  // Quick view's browser would send audio to the browser maker's servers, so voice is phone-only.
  const module = Platform.OS === "web" ? null : Speech?.ExpoSpeechRecognitionModule ?? null;
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<DictationProblem | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heard = useRef(false);
  const handler = useRef(onText);
  handler.current = onText;

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  useSpeechRecognitionEvent("start", () => setListening(true));
  useSpeechRecognitionEvent("end", () => {
    clearTimer();
    setListening(false);
  });
  useSpeechRecognitionEvent("result", (event) => {
    const text = event.results[0]?.transcript ?? "";
    if (!text) return;
    heard.current = true;
    handler.current(text, event.isFinal);
  });
  useSpeechRecognitionEvent("nomatch", () => {
    if (!heard.current) setProblem("no-speech");
  });
  useSpeechRecognitionEvent("error", (event) => {
    clearTimer();
    setListening(false);
    if (event.error === "aborted") return;
    if (event.error === "not-allowed") setProblem("denied");
    else if (event.error === "no-speech" || event.error === "speech-timeout") setProblem(heard.current ? null : "no-speech");
    else if (event.error === "language-not-supported") setProblem("needs-language");
    else if (event.error === "service-not-allowed") setProblem("unsupported");
    else setProblem("error");
  });

  const stop = useCallback(() => {
    clearTimer();
    module?.stop();
  }, [module]);

  const start = useCallback(async () => {
    if (!module) return;
    setProblem(null);
    heard.current = false;
    try {
      const permission = await module.requestMicrophonePermissionsAsync();
      if (!permission.granted) {
        setProblem("denied");
        return;
      }
      if (!module.supportsOnDeviceRecognition()) {
        setProblem("unsupported");
        return;
      }
      module.start({ lang: LANGUAGE, interimResults: true, continuous: false, maxAlternatives: 1, requiresOnDeviceRecognition: true, volumeChangeEventOptions: { enabled: true, intervalMillis: 120 } });
      setListening(true);
      timer.current = setTimeout(() => module.stop(), MAX_LISTEN_MS);
    } catch {
      setListening(false);
      setProblem("error");
    }
  }, [module]);

  /** Asks Android to fetch its own offline speech pack; the phone does this, not Paisa. */
  const getLanguage = useCallback(async () => {
    if (!module) return;
    try {
      await module.androidTriggerOfflineModelDownload({ locale: LANGUAGE });
      setProblem(null);
    } catch {
      setProblem("unsupported");
    }
  }, [module]);

  // Never keep the microphone open after the screen is left.
  useEffect(() => () => {
    clearTimer();
    module?.abort();
  }, [module]);

  return { available: module !== null, listening, problem, start, stop, getLanguage };
}
