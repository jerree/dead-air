import { useRef, useState, useEffect, useCallback } from "react";

// ---------------------------------------------------------------------------
// useVoiceCall
//
// Wraps the Web Speech API (SpeechRecognition + speechSynthesis) for
// half-duplex voice calls:
//   - Mic pauses while the agent speaks, then resumes.
//   - Every resume builds a fresh recognition instance (an ended instance is
//     never restarted) and reports failures instead of failing silently.
//   - A TTS watchdog reopens the mic if the browser drops onstart/onend.
//   - Auto-restarts recognition on `onend` while still listening (capped).
//   - Keeps callbacks in refs to avoid stale closures.
//   - Guards all window access, so it is safe during build/SSR.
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
  /**
   * Prime speech synthesis with one silent utterance so the first real speak()
   * after a page load is not dropped. Safe to await before start()/speak().
   * Never touches `speaking`, recognition, or the TTS watchdog. Always resolves.
   */
  warmUpSpeech: () => Promise<void>;
}

/** Cap on consecutive onend auto-restarts with no final transcript in between. */
const MAX_AUTO_RESTARTS = 30;

/** If TTS has not reported onstart this soon after speak(), give up and reopen the mic. */
const TTS_START_WATCHDOG_MS = 1500;

/** How long a dropped utterance gets before we cancel it and try the real text again. */
const TTS_RETRY_START_MS = 900;

/** Initial try plus one retry. Two is enough for Chrome's first-utterance drop. */
const TTS_MAX_ATTEMPTS = 2;

/** Chrome can drop a speak() issued right after cancel(); wait this long after a cancel. */
const CANCEL_SETTLE_MS = 120;

/** warmUpSpeech: how long to wait for the voice list before priming anyway. */
const WARMUP_VOICES_WAIT_MS = 200;

/** warmUpSpeech: hard cap on the whole warm-up, so Answer never feels stuck. */
const WARMUP_TOTAL_MS = 500;

/** Longest we wait for onend before assuming it was dropped. */
function ttsEndWatchdogMs(text: string): number {
  return Math.min(15000, 3000 + text.length * 60);
}

type ResumeReason = "speech" | "restart";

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
  const listeningRef = useRef(false);       // shadow of `listening` for closures
  const speakingRef = useRef(false);        // shadow of `speaking` for closures
  const restartCountRef = useRef(0);
  const pausedForSpeechRef = useRef(false); // recognition is paused for TTS
  const speakTokenRef = useRef(0);          // invalidates stale TTS callbacks
  const watchdogRef = useRef<number | null>(null);
  const langRef = useRef(options.lang ?? "en-US");
  // Lets recognition handlers call resumeRecognition without a circular dependency.
  const resumeRef = useRef<(reason: ResumeReason) => boolean>(() => false);

  useEffect(() => { langRef.current = options.lang ?? "en-US"; });

  // Keep listeningRef in sync with state
  useEffect(() => { listeningRef.current = listening; }, [listening]);
  useEffect(() => { speakingRef.current = speaking; }, [speaking]);

  // --- Watchdog timer -------------------------------------------------------
  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) {
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  }, []);

  // --- Report a fatal voice failure and stop pretending to listen ----------
  const fail = useCallback((msg: string) => {
    listeningRef.current = false;
    pausedForSpeechRef.current = false;
    setListening(false);

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try { rec.abort(); } catch { /* ignore */ }
    }

    setError(msg);
    onErrorRef.current?.(msg);
  }, []);

  // --- Build a fresh recognition instance ----------------------------------
  // Every handler ignores events unless this instance is still the current
  // one, so a late event from an aborted or replaced instance can never
  // double-start recognition or deliver echo from the agent's own voice.
  const buildRecognition = useCallback((): SpeechRecognitionInstance | null => {
    if (!RecognitionCtor) return null;
    const rec = new RecognitionCtor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = langRef.current;
    rec.maxAlternatives = 1;

    rec.onresult = (ev: SpeechRecognitionEvent) => {
      if (recognitionRef.current !== rec) return;
      if (!listeningRef.current || pausedForSpeechRef.current) return;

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
      if (recognitionRef.current !== rec) return;
      const code = ev.error;
      // Ignore transient non-fatal events
      if (code === "aborted" || code === "no-speech") return;
      if (code === "not-allowed" || code === "permission-denied") {
        fail("Microphone permission denied.");
        return;
      }
      const msg = `Speech recognition error: ${code}.`;
      setError(msg);
      onErrorRef.current?.(msg);
    };

    rec.onend = () => {
      if (recognitionRef.current !== rec) return; // aborted or replaced
      if (pausedForSpeechRef.current) return;     // speak() owns the resume
      if (!listeningRef.current) return;          // normal stop
      resumeRef.current("restart");
    };

    return rec;
  }, [RecognitionCtor, fail]);

  // --- Resume recognition with a fresh instance -----------------------------
  // Single entry point for every restart: TTS end, TTS error, the watchdog,
  // cancelSpeech(), and recognition onend. Never reuses an ended instance.
  const resumeRecognition = useCallback(
    (reason: ResumeReason): boolean => {
      clearWatchdog();
      pausedForSpeechRef.current = false;
      if (!listeningRef.current) return false;

      if (reason === "restart") {
        // Only auto-restarts count toward the cap. Resuming after the agent
        // spoke is a deliberate resume and resets it.
        if (restartCountRef.current >= MAX_AUTO_RESTARTS) {
          fail("Recognition stopped unexpectedly.");
          return false;
        }
        restartCountRef.current += 1;
      } else {
        restartCountRef.current = 0;
      }

      const old = recognitionRef.current;
      recognitionRef.current = null;
      if (old) {
        try { old.abort(); } catch { /* ignore */ }
      }

      const rec = buildRecognition();
      if (!rec) {
        fail("Voice recognition is not supported in this browser.");
        return false;
      }
      recognitionRef.current = rec;

      try {
        rec.start();
        return true;
      } catch (e) {
        recognitionRef.current = null;
        const detail = e instanceof Error && e.message ? ` (${e.message})` : "";
        fail(`Could not restart the microphone${detail}.`);
        return false;
      }
    },
    [buildRecognition, clearWatchdog, fail]
  );

  useEffect(() => { resumeRef.current = resumeRecognition; });

  /** Resume after agent speech, at most once per pause. */
  const resumeAfterSpeech = useCallback(() => {
    if (!pausedForSpeechRef.current) return; // already resumed
    pausedForSpeechRef.current = false;
    resumeRecognition("speech");
  }, [resumeRecognition]);

  // --- TTS watchdog ---------------------------------------------------------
  // If the browser never reports onstart/onend, release `speaking`, stop the
  // utterance, and reopen the mic so the call cannot stay stuck on SPEAKING.
  const armWatchdog = useCallback(
    (token: number, ms: number, onTimeout?: () => void) => {
      clearWatchdog();
      watchdogRef.current = window.setTimeout(() => {
        watchdogRef.current = null;
        if (token !== speakTokenRef.current) return;

        if (onTimeout) {
          onTimeout();
          return;
        }

        speakTokenRef.current += 1; // ignore any late events from this utterance
        synth?.cancel();
        setSpeaking(false);
        speakingRef.current = false;
        resumeAfterSpeech();
      }, ms);
    },
    [clearWatchdog, synth, resumeAfterSpeech]
  );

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
      recognitionRef.current = null;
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
    clearWatchdog();

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      try { rec.abort(); } catch { /* ignore */ }
    }
    // Cancel any ongoing speech
    synth?.cancel();
    setSpeaking(false);
    speakingRef.current = false;
  }, [synth, clearWatchdog]);

  // --- cancelSpeech ---------------------------------------------------------
  const cancelSpeech = useCallback(() => {
    speakTokenRef.current += 1;
    clearWatchdog();
    synth?.cancel();
    setSpeaking(false);
    speakingRef.current = false;
    resumeAfterSpeech(); // no-op unless recognition was paused for this speech
  }, [synth, clearWatchdog, resumeAfterSpeech]);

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

  // --- warmUpSpeech ---------------------------------------------------------
  // Chrome can drop the very first speechSynthesis.speak() after a page load.
  // Speaking one silent utterance first gets the engine going, so the real
  // greeting is reliable. Deliberately separate from speak(): it sets no
  // `speaking` state, pauses nothing, and never touches the watchdog.
  const warmUpSpeech = useCallback((): Promise<void> => {
    return new Promise<void>((resolve) => {
      if (!synth) {
        resolve();
        return;
      }
      // Something is already speaking or queued: the engine is warm, and we
      // must not cancel it.
      if (synth.speaking || synth.pending) {
        resolve();
        return;
      }

      let finished = false;
      let primed = false;
      let voicesTimer: number | undefined;
      let totalTimer: number | undefined;

      const onVoicesChanged = () => prime();

      const finish = () => {
        if (finished) return; // never resolve twice
        finished = true;
        window.clearTimeout(voicesTimer);
        window.clearTimeout(totalTimer);
        synth.removeEventListener("voiceschanged", onVoicesChanged);
        resolve();
      };

      const prime = () => {
        if (primed || finished) return;
        primed = true;
        window.clearTimeout(voicesTimer);
        synth.removeEventListener("voiceschanged", onVoicesChanged);
        try {
          const utter = new SpeechSynthesisUtterance(" ");
          utter.volume = 0;
          utter.rate = 1;
          utter.pitch = 1;
          const voice = getBestVoice();
          if (voice) utter.voice = voice;
          utter.onend = finish;
          utter.onerror = finish;
          synth.speak(utter);
        } catch {
          finish();
        }
      };

      totalTimer = window.setTimeout(finish, WARMUP_TOTAL_MS);

      // getVoices() also kicks off voice loading. If the list is still empty,
      // give it a moment, then prime with the default voice regardless.
      if (synth.getVoices().length > 0) {
        prime();
      } else {
        synth.addEventListener("voiceschanged", onVoicesChanged);
        voicesTimer = window.setTimeout(prime, WARMUP_VOICES_WAIT_MS);
      }
    });
  }, [synth, getBestVoice]);

  // --- speak ----------------------------------------------------------------
  const speak = useCallback(
    (text: string) => {
      if (!synth) return;

      // Invalidate callbacks from any previous utterance.
      const token = ++speakTokenRef.current;
      clearWatchdog();

      // Half-duplex: pause the mic and drop the current instance so any
      // pending results (and the agent's own voice) are ignored.
      if (listeningRef.current) {
        pausedForSpeechRef.current = true;
        const rec = recognitionRef.current;
        recognitionRef.current = null;
        if (rec) {
          try { rec.abort(); } catch { /* ignore */ }
        }
      }

      // From here on, the mic reopens no matter what the browser does.
      const begin = () => {
        if (token !== speakTokenRef.current) return;

        let attempt = 0;
        let started = false;
        let retryAttempt = () => {};

        const finish = () => {
          if (token !== speakTokenRef.current) return;
          speakTokenRef.current += 1;
          clearWatchdog();
          setSpeaking(false);
          speakingRef.current = false;
          resumeAfterSpeech();
        };

        const startAttempt = (attemptNumber: number) => {
          if (token !== speakTokenRef.current) return;

          const utter = new SpeechSynthesisUtterance(text);
          utter.rate = 0.98;
          utter.pitch = 1.0;
          const voice = getBestVoice();
          if (voice) utter.voice = voice;

          utter.onstart = () => {
            if (token !== speakTokenRef.current || attemptNumber !== attempt) return;
            started = true;
            setSpeaking(true);
            speakingRef.current = true;
            armWatchdog(token, ttsEndWatchdogMs(text));
          };

          utter.onend = () => {
            if (token !== speakTokenRef.current || attemptNumber !== attempt) return;
            if (!started) {
              retryAttempt();
              return;
            }
            finish();
          };

          utter.onerror = () => {
            if (token !== speakTokenRef.current || attemptNumber !== attempt) return;
            if (!started) {
              retryAttempt();
              return;
            }
            finish();
          };

          if (attemptNumber < TTS_MAX_ATTEMPTS) {
            armWatchdog(token, TTS_RETRY_START_MS, () => {
              if (token !== speakTokenRef.current || attemptNumber !== attempt || started) return;
              retryAttempt();
            });
          } else {
            armWatchdog(token, TTS_START_WATCHDOG_MS, () => {
              if (token !== speakTokenRef.current || attemptNumber !== attempt || started) return;
              retryAttempt();
            });
          }

          try {
            synth.speak(utter);
          } catch {
            /* The attempt watchdog retries or gives up. */
          }
        };

        retryAttempt = () => {
          if (token !== speakTokenRef.current || attempt === 0 || started) return;
          clearWatchdog();
          if (attempt >= TTS_MAX_ATTEMPTS) {
            attempt += 1;
            synth.cancel();
            finish();
            return;
          }
          attempt += 1;
          const nextAttempt = attempt;
          synth.cancel();
          window.setTimeout(() => {
            if (token !== speakTokenRef.current || nextAttempt !== attempt) return;
            startAttempt(nextAttempt);
          }, CANCEL_SETTLE_MS);
        };

        const speakFirst = () => {
          if (token !== speakTokenRef.current || attempt !== 0) return;
          attempt = 1;
          startAttempt(attempt);
        };

        // Voices may not be loaded yet — handle voiceschanged
        if (synth.getVoices().length > 0) {
          speakFirst();
        } else {
          const handler = () => {
            synth.removeEventListener("voiceschanged", handler);
            speakFirst();
          };
          synth.addEventListener("voiceschanged", handler);
          // Fallback: speak with the default voice after a short delay
          window.setTimeout(() => {
            synth.removeEventListener("voiceschanged", handler);
            speakFirst();
          }, 300);
        }
      };

      // Chrome can silently drop speak() issued right after cancel(). Only
      // cancel when something is actually speaking or queued, and let the
      // cancel settle before speaking.
      if (synth.speaking || synth.pending) {
        synth.cancel();
        window.setTimeout(begin, CANCEL_SETTLE_MS);
      } else {
        begin();
      }
    },
    [synth, getBestVoice, clearWatchdog, armWatchdog, resumeAfterSpeech]
  );

  // --- Cleanup on unmount ---------------------------------------------------
  useEffect(() => {
    return () => {
      listeningRef.current = false;
      pausedForSpeechRef.current = false;
      speakTokenRef.current += 1;
      clearWatchdog();
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) {
        try { rec.abort(); } catch { /* ignore */ }
      }
      synth?.cancel();
    };
  }, [synth, clearWatchdog]);

  return {
    supported,
    listening,
    speaking,
    error,
    start,
    stop,
    speak,
    cancelSpeech,
    warmUpSpeech,
  };
}
