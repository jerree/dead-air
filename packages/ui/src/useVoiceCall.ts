import { useRef, useState, useEffect, useCallback } from "react";

// ---------------------------------------------------------------------------
// useVoiceCall
//
// Wraps the Web Speech API (SpeechRecognition + speechSynthesis) for
// half-duplex voice calls:
//   - Mic pauses while the agent speaks, then resumes.
//   - Auto-restarts recognition on `onend` while still listening.
//   - Keeps callbacks in refs to avoid stale closures.
//   - Guards all window access — safe during build/SSR.
//
// SpeechRecognition is not in lib.dom by default; we declare minimal
// local interfaces and cast window without `any`.
// ---------------------------------------------------------------------------

// --- Minimal SpeechRecognition interface (not in lib.dom.d.ts) ---------------

interface SpeechRecognitionEvent extends Event {
  readonly results: SpeechRecognitionResultList;
  readonly resultIndex: number;
}

interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string;
  readonly message: string;
}

interface SpeechRecognitionResultList {
  readonly length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionInstance extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEvent) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEvent) => void) | null;
  onend: ((ev: Event) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionInstance;
}

// Cast window safely — no `any`
type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as SpeechWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (typeof window === "undefined") return null;
  return window.speechSynthesis ?? null;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface VoiceCallOptions {
  lang?: string;
  onFinalTranscript: (text: string) => void;
  onInterimTranscript?: (text: string) => void;
  onError?: (message: string) => void;
}

export interface VoiceCall {
  supported: boolean;
  listening: boolean;
  speaking: boolean;
  error: string | null;
  start: () => void;
  stop: () => void;
  speak: (text: string) => void;
  cancelSpeech: () => void;
}

const MAX_AUTO_RESTARTS = 30;

export function useVoiceCall(options: VoiceCallOptions): VoiceCall {
  const RecognitionCtor = getSpeechRecognitionCtor();
  const synth = getSpeechSynthesis();
  const supported = RecognitionCtor !== null && synth !== null;

  // --- Stable callback refs (prevent stale closures) -----------------------
  const onFinalRef = useRef(options.onFinalTranscript);
  const onInterimRef = useRef(options.onInterimTranscript);
  const onErrorRef = useRef(options.onError);

  useEffect(() => { onFinalRef.current = options.onFinalTranscript; });
  useEffect(() => { onInterimRef.current = options.onInterimTranscript; });
  useEffect(() => { onErrorRef.current = options.onError; });

  // --- State ----------------------------------------------------------------
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // --- Internal refs (mutable, not state) ----------------------------------
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const listeningRef = useRef(false);     // shadow of `listening` for closures
  const speakingRef = useRef(false);      // shadow of `speaking` for closures
  const restartCountRef = useRef(0);
  const pausedForSpeechRef = useRef(false); // was recognition paused for TTS?
  const speakTokenRef = useRef(0);          // invalidates stale TTS callbacks
  const langRef = useRef(options.lang ?? "en-US");

  useEffect(() => { langRef.current = options.lang ?? "en-US"; });

  // Keep listeningRef in sync with state
  useEffect(() => { listeningRef.current = listening; }, [listening]);
  useEffect(() => { speakingRef.current = speaking; }, [speaking]);

  // --- Build a fresh recognition instance ----------------------------------
  const buildRecognition = useCallback((): SpeechRecognitionInstance | null => {
    if (!RecognitionCtor) return null;
    const rec = new RecognitionCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = langRef.current;
    rec.maxAlternatives = 1;

    rec.onresult = (ev: SpeechRecognitionEvent) => {
      if (!listeningRef.current) return;

      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i];
        if (!result) continue;
        const alt = result[0];
        if (!alt) continue;
        const t = alt.transcript;
        if (result.isFinal) {
          restartCountRef.current = 0;
          onInterimRef.current?.("");
          onFinalRef.current(t.trim());
        } else {
          interim += t;
        }
      }
      if (interim) onInterimRef.current?.(interim);
    };

    rec.onerror = (ev: SpeechRecognitionErrorEvent) => {
      const code = ev.error;
      // Ignore transient non-fatal events
      if (code === "aborted" || code === "no-speech") return;
      if (code === "not-allowed" || code === "permission-denied") {
        setError("Microphone permission denied.");
        onErrorRef.current?.("Microphone permission denied.");
        setListening(false);
        listeningRef.current = false;
        return;
      }
      const msg = `Speech recognition error: ${code}.`;
      setError(msg);
      onErrorRef.current?.(msg);
    };

    rec.onend = () => {
      // If paused for TTS, don't restart now — speak() will resume
      if (pausedForSpeechRef.current) return;

      if (listeningRef.current && restartCountRef.current < MAX_AUTO_RESTARTS) {
        restartCountRef.current += 1;
        try { rec.start(); } catch { /* already started */ }
      } else if (!listeningRef.current) {
        // Normal stop — nothing to do
      } else {
        // Hit restart cap
        const msg = "Recognition stopped unexpectedly.";
        setError(msg);
        onErrorRef.current?.(msg);
        setListening(false);
        listeningRef.current = false;
      }
    };

    return rec;
  }, [RecognitionCtor]);

  // --- start ----------------------------------------------------------------
  const start = useCallback(() => {
    if (!supported) {
      const msg = "Voice recognition is not supported in this browser.";
      setError(msg);
      onErrorRef.current?.(msg);
      return;
    }
    if (listeningRef.current) return; // already listening

    setError(null);
    restartCountRef.current = 0;

    const rec = buildRecognition();
    if (!rec) return;
    recognitionRef.current = rec;

    try {
      rec.start();
      setListening(true);
      listeningRef.current = true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not start recognition.";
      setError(msg);
      onErrorRef.current?.(msg);
    }
  }, [supported, buildRecognition]);

  // --- stop -----------------------------------------------------------------
  const stop = useCallback(() => {
    listeningRef.current = false;
    setListening(false);
    pausedForSpeechRef.current = false;
    speakTokenRef.current += 1;

    const rec = recognitionRef.current;
    if (rec) {
      try { rec.abort(); } catch { /* ignore */ }
      recognitionRef.current = null;
    }
    // Cancel any ongoing speech
    synth?.cancel();
    setSpeaking(false);
    speakingRef.current = false;
  }, [synth]);

  // --- cancelSpeech ---------------------------------------------------------
  const cancelSpeech = useCallback(() => {
    speakTokenRef.current += 1;
    synth?.cancel();
    setSpeaking(false);
    speakingRef.current = false;

    if (pausedForSpeechRef.current && listeningRef.current) {
      pausedForSpeechRef.current = false;
      restartCountRef.current = 0;
      const rec = buildRecognition();
      if (rec) {
        recognitionRef.current = rec;
        try { rec.start(); } catch { /* ignore */ }
      }
    }
  }, [synth, buildRecognition]);

  // --- Resolve best English voice ------------------------------------------
  const getBestVoice = useCallback((): SpeechSynthesisVoice | null => {
    if (!synth) return null;
    const voices = synth.getVoices();
    if (voices.length === 0) return null;
    // Prefer en-GB, then en-US, then any en-*
    return (
      voices.find((v) => v.lang === "en-GB") ??
      voices.find((v) => v.lang === "en-US") ??
      voices.find((v) => v.lang.startsWith("en")) ??
      null
    );
  }, [synth]);

  // --- speak ----------------------------------------------------------------
  const speak = useCallback((text: string) => {
    if (!synth) return;

    // Invalidate any pending callbacks from a previous utterance, then cancel it.
    const token = ++speakTokenRef.current;
    synth.cancel();

    // Pause recognition (half-duplex) and discard pending results.
    if (listeningRef.current && recognitionRef.current) {
      pausedForSpeechRef.current = true;
      try { recognitionRef.current.abort(); } catch { /* ignore */ }
    }

    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.98;
    utter.pitch = 1.0;

    let spoke = false;
    const trySpeak = () => {
      if (spoke) return;
      spoke = true;

      const voice = getBestVoice();
      if (voice) utter.voice = voice;

      utter.onstart = () => {
        if (token !== speakTokenRef.current) return;
        setSpeaking(true);
        speakingRef.current = true;
      };

      utter.onend = () => {
        if (token !== speakTokenRef.current) return;
        setSpeaking(false);
        speakingRef.current = false;

        // Resume recognition after TTS ends (half-duplex)
        if (pausedForSpeechRef.current && listeningRef.current) {
          pausedForSpeechRef.current = false;
          restartCountRef.current = 0;
          const rec = buildRecognition();
          if (rec) {
            recognitionRef.current = rec;
            try { rec.start(); } catch { /* ignore */ }
          }
        }
        pausedForSpeechRef.current = false;
      };

      utter.onerror = () => {
        if (token !== speakTokenRef.current) return;
        setSpeaking(false);
        speakingRef.current = false;
        pausedForSpeechRef.current = false;

        // Still try to resume listening
        if (listeningRef.current) {
          restartCountRef.current = 0;
          const rec = buildRecognition();
          if (rec) {
            recognitionRef.current = rec;
            try { rec.start(); } catch { /* ignore */ }
          }
        }
      };

      synth.speak(utter);
    };

    // Voices may not be loaded yet — handle voiceschanged
    if (synth.getVoices().length > 0) {
      trySpeak();
    } else {
      const handler = () => {
        synth.removeEventListener("voiceschanged", handler);
        trySpeak();
      };
      synth.addEventListener("voiceschanged", handler);
      // Fallback: speak with default voice after a short delay
      setTimeout(() => {
        if (!spoke) {
          synth.removeEventListener("voiceschanged", handler);
          trySpeak();
        }
      }, 300);
    }
  }, [synth, getBestVoice, buildRecognition]);

  // --- Cleanup on unmount ---------------------------------------------------
  useEffect(() => {
    return () => {
      listeningRef.current = false;
      speakTokenRef.current += 1;
      const rec = recognitionRef.current;
      if (rec) {
        try { rec.abort(); } catch { /* ignore */ }
      }
      synth?.cancel();
    };
  }, [synth]);

  return { supported, listening, speaking, error, start, stop, speak, cancelSpeech };
}
