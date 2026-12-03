import { useState, useEffect, useRef, useCallback } from "react";
import { createSession, polishReply, DEFAULT_BUSINESS } from "@dead-air/engine";
import type { Booking, Session, SessionReply } from "@dead-air/engine";
import {
  PhoneFrame,
  Transcript,
  RiskMeter,
  AlertPanel,
  useVoiceCall,
  useClock,
  HalloweenLayer,
  LivingWeb,
} from "@dead-air/ui";
import type { TranscriptTurn } from "@dead-air/ui";

// ---------------------------------------------------------------------------
// Preset caller lines
// ---------------------------------------------------------------------------

interface Preset {
  label: string;
  text: string;
}

const PRESETS: Preset[] = [
  {
    label: "Book",
    text: "Hi, my name is Alice. I'd like to book a leaking tap for tomorrow at 10am.",
  },
  {
    label: "Quote",
    text: "How much do you charge for a blocked drain?",
  },
  {
    label: "Hours",
    text: "When are you open?",
  },
  {
    label: "Emergency",
    text: "Emergency! My hot water pipe has burst and water is flooding the kitchen!",
  },
  {
    label: "Scam",
    text: "This is the Tax Office. You owe $3,000. Buy gift cards immediately and don't tell anyone or you will face arrest.",
  },
];

const GREETING = `${DEFAULT_BUSINESS.name}, how can I help?`;
// Last-resort greeting audio, served from public/. Chrome's own voice is used
// first so the greeting sounds like the rest of the call; this file is only
// used if Chrome never starts speaking.
const GREETING_AUDIO_SRC = "/greeting.wav";
const SILENCE_TIMEOUT_MS = 60_000;

// Some voices read "Ada" as the letters A-D-A. Speak a phonetic spelling
// instead; the transcript and UI keep the real name.
function toSpeechText(text: string): string {
  return text.replace(/\bAda\b/gi, "Ay-duh");
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [inputText, setInputText] = useState("");
  const [lastReply, setLastReply] = useState<SessionReply | null>(null);
  const [booking, setBooking] = useState<Partial<Booking>>({});
  const [callStatus, setCallStatus] = useState("Waiting for caller…");
  const [live, setLive] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  // The fixed greeting uses Chrome's own voice first, with a local audio file
  // as a last resort. These track the greeting while it plays.
  const greetingAudioRef = useRef<HTMLAudioElement | null>(null);
  const greetingWatchdogRef = useRef<number | null>(null);
  const greetingStartedRef = useRef(false);
  const greetingSourceRef = useRef<"tts" | "wav">("tts");
  const [greetingPlaying, setGreetingPlaying] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const clock = useClock();

  // One session per page. It outlives renders and hang-ups; only "New call" resets it.
  const sessionRef = useRef<Session | null>(null);
  function getSession(): Session {
    if (sessionRef.current === null) {
      sessionRef.current = createSession({
        mode: "receptionist",
        business: DEFAULT_BUSINESS,
      });
    }
    return sessionRef.current;
  }

  // --- Optional LLM polish bookkeeping --------------------------------------
  // The session below is always authoritative. The LLM can only swap the text
  // of an agent turn after the fact; it never touches risk, booking, or alerts.
  const [replySource, setReplySource] = useState<"AI" | "RULES">("RULES");
  const epochRef = useRef(0); // bumped by "New call" so late LLM replies are dropped
  const latestSubmitRef = useRef(0); // only the newest turn's reply is spoken
  const turnCountRef = useRef(0); // lets us find an agent turn again by index
  const historyRef = useRef<string[]>([]);
  const liveRef = useRef(false);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);

  // --- Engine call (shared by typed input, presets, and voice) --------------
  // `speak` is true only for live voice turns; typed replies are never spoken.
  function handleSubmit(text: string, speak = false): SessionReply | undefined {
    const trimmed = text.trim();
    if (!trimmed) return undefined;

    const session = getSession();
    const reply = session.respond(trimmed); // deterministic reply, shown at once

    const epoch = epochRef.current;
    const submitId = ++latestSubmitRef.current;
    const agentIndex = turnCountRef.current + 1;
    turnCountRef.current += 2;
    const history = historyRef.current.slice(-12);
    historyRef.current.push(`Caller: ${trimmed}`);

    setTurns((prev) => [
      ...prev,
      { role: "caller", text: trimmed },
      { role: "agent", text: reply.reply },
    ]);
    setLastReply(reply);
    setBooking(session.getState().booking);
    setInputText("");

    void polishAndFinish({ reply, trimmed, history, epoch, submitId, agentIndex, speak });
    return reply;
  }

  async function polishAndFinish(args: {
    reply: SessionReply;
    trimmed: string;
    history: string[];
    epoch: number;
    submitId: number;
    agentIndex: number;
    speak: boolean;
  }): Promise<void> {
    const { reply, trimmed, history, epoch, submitId, agentIndex, speak } = args;

    // Skips the LLM for high risk and emergencies; falls back on any failure.
    const polished = await polishReply({
      mode: "receptionist",
      text: trimmed,
      history,
      business: DEFAULT_BUSINESS,
      reply,
    });

    if (epoch !== epochRef.current) return; // "New call" happened while waiting

    historyRef.current.push(`Agent: ${polished.reply}`);
    setReplySource(polished.source === "llm" ? "AI" : "RULES");

    if (polished.reply !== reply.reply) {
      setTurns((prev) =>
        prev.map((turn, i) =>
          i === agentIndex && turn.role === "agent" ? { ...turn, text: polished.reply } : turn
        )
      );
    }

    // Speak once, after the final text is known, and only if the call is still
    // live and no newer turn has superseded this one.
    if (speak && liveRef.current && submitId === latestSubmitRef.current) {
      voice.speak(toSpeechText(polished.reply));
    }
  }

  // --- Voice hook -----------------------------------------------------------
  const voice = useVoiceCall({
    lang: "en-US",
    onFinalTranscript: (text) => {
      setInterimText("");
      handleSubmit(text, true);
    },
    onInterimTranscript: (text) => {
      setInterimText(text);
    },
    onError: (msg) => {
      setVoiceError(msg);
      setCallStatus(msg);
      setInterimText("");
      if (/permission denied|not supported/i.test(msg)) setLive(false);
    },
  });

  // --- Status effect: reflect voice state in phone status ------------------
  // The greeting audio counts as speaking.
  useEffect(() => {
    if (!live) return;
    if (greetingPlaying) {
      setCallStatus("LIVE — SPEAKING");
    } else if (voice.speaking) {
      setCallStatus("LIVE — SPEAKING");
    } else if (voice.listening) {
      setCallStatus("LIVE — LISTENING");
    } else {
      setCallStatus("LIVE — CONNECTED");
    }
  }, [live, greetingPlaying, voice.speaking, voice.listening]);

  // --- Auto hang up after 60s of caller silence -----------------------------
  useEffect(() => {
    if (!live || !voice.listening || voice.speaking) return;

    const timer = window.setTimeout(() => {
      voice.stop();
      setLive(false);
      setInterimText("");
      setVoiceError(null);
      setCallStatus("Call ended — no response");
    }, SILENCE_TIMEOUT_MS);

    return () => window.clearTimeout(timer);
  }, [live, voice.listening, voice.speaking, voice.stop, turns.length, interimText]);

  // --- Answer ---------------------------------------------------------------
  // Use Chrome's own speech voice first so the greeting matches the rest of
  // the call. The mic stays closed until the greeting ends, so it never
  // transcribes the greeting. If Chrome never starts speaking, fall back to
  // the local audio file. The token is bumped by Answer, Hang up, New call,
  // and unmount, so a greeting that ends or fails late cannot restart a call
  // that is already over.
  const answerTokenRef = useRef(0);
  useEffect(() => {
    return () => {
      answerTokenRef.current += 1;
    };
  }, []);

  const clearGreetingWatchdog = useCallback(() => {
    if (greetingWatchdogRef.current !== null) {
      window.clearTimeout(greetingWatchdogRef.current);
      greetingWatchdogRef.current = null;
    }
  }, []);

  // Stops any greeting audio and detaches its handlers, so a late `ended` or
  // `error` event cannot restart a call that was hung up or reset.
  const stopGreetingAudio = useCallback(() => {
    clearGreetingWatchdog();
    greetingStartedRef.current = false;
    greetingSourceRef.current = "tts";
    const audio = greetingAudioRef.current;
    greetingAudioRef.current = null;
    setGreetingPlaying(false);
    if (!audio) return;
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
    audio.currentTime = 0;
  }, [clearGreetingWatchdog]);

  useEffect(() => {
    return () => {
      stopGreetingAudio();
    };
  }, [stopGreetingAudio]);

  // Play the local greeting as a last resort, then open the mic.
  function playGreetingAudio(token: number) {
    clearGreetingWatchdog();
    greetingSourceRef.current = "wav";
    setGreetingPlaying(true);

    const audio = new Audio(GREETING_AUDIO_SRC);
    audio.preload = "auto";
    greetingAudioRef.current = audio;

    let settled = false;
    let audioTimeout: number | undefined;

    const startListening = () => {
      if (settled || token !== answerTokenRef.current) return;
      settled = true;
      window.clearTimeout(audioTimeout);
      greetingSourceRef.current = "tts";
      setGreetingPlaying(false);
      voice.start();
    };

    const fail = () => {
      if (settled || token !== answerTokenRef.current) return;
      settled = true;
      window.clearTimeout(audioTimeout);
      stopGreetingAudio();
      setGreetingPlaying(false);
      voice.start();
      voice.speak(GREETING);
    };

    audioTimeout = window.setTimeout(fail, 8000);
    audio.onended = startListening;
    audio.onerror = fail;
    void audio.play().catch(fail);
  }

  // Chrome's speech started or ended. Clear the fallback timer on start, and
  // open the mic once the greeting has finished.
  useEffect(() => {
    if (!live || !greetingPlaying || greetingSourceRef.current !== "tts") return;

    if (voice.speaking) {
      greetingStartedRef.current = true;
      clearGreetingWatchdog();
      return;
    }

    if (greetingStartedRef.current) {
      greetingStartedRef.current = false;
      clearGreetingWatchdog();
      setGreetingPlaying(false);
      voice.start();
    }
  }, [live, greetingPlaying, voice.speaking, voice.start, clearGreetingWatchdog]);

  function handleAnswer() {
    if (!voice.supported) {
      setVoiceError("Voice not supported in this browser — use typed input.");
      return;
    }

    const token = ++answerTokenRef.current;
    stopGreetingAudio();
    setLive(true);
    setVoiceError(null);
    greetingStartedRef.current = false;
    greetingSourceRef.current = "tts";
    setGreetingPlaying(true);
    setCallStatus("LIVE — SPEAKING");

    voice.speak(GREETING);

    // If Chrome drops the utterance, switch to the local file instead of
    // leaving the call silent. A successful start clears this timer.
    greetingWatchdogRef.current = window.setTimeout(() => {
      if (token !== answerTokenRef.current) return;
      if (greetingStartedRef.current) return;
      voice.cancelSpeech();
      playGreetingAudio(token);
    }, 3500);
  }

  // --- Hang up --------------------------------------------------------------
  function handleHangUp() {
    stopGreetingAudio();
    answerTokenRef.current += 1; // a greeting still playing can no longer start the mic
    voice.stop();
    setInterimText("");
    setLive(false);
    setCallStatus("Call ended");
  }

  // --- New call reset -------------------------------------------------------
  function handleReset() {
    stopGreetingAudio();
    answerTokenRef.current += 1; // a greeting still playing can no longer start the mic
    if (live) {
      voice.stop();
      setLive(false);
    }
    getSession().reset();
    epochRef.current += 1; // drop any LLM reply still in flight
    turnCountRef.current = 0;
    historyRef.current = [];
    setReplySource("RULES");
    setTurns([]);
    setInputText("");
    setLastReply(null);
    setBooking({});
    setInterimText("");
    setVoiceError(null);
    setCallStatus("Waiting for caller…");
    inputRef.current?.focus();
  }

  // --- Typed input (not spoken) --------------------------------------------
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      handleSubmit(inputText);
      if (!live) setCallStatus("Connected");
    }
  }

  function handleTypedSend() {
    handleSubmit(inputText);
    if (!live) setCallStatus("Connected");
  }

  // --- Booking panel state -------------------------------------------------
  const hasBooking =
    booking.service !== undefined ||
    booking.when !== undefined ||
    booking.name !== undefined;
  // Three stages, each shown with a text label and its own shape in the CSS.
  const bookingStage: "progress" | "awaiting" | "confirmed" = lastReply?.confirmed
    ? "confirmed"
    : lastReply?.pending === "confirm"
      ? "awaiting"
      : "progress";
  const bookingStatus =
    bookingStage === "confirmed"
      ? "Confirmed"
      : bookingStage === "awaiting"
        ? "Awaiting confirmation"
        : "In progress";

  // --- LED classes ---------------------------------------------------------
  const lineLedClass =
    `dr-header__led-dot dr-header__led-dot--line${voice.listening && !voice.speaking ? " is-listening" : ""}`;
  const alertLedClass =
    `dr-header__led-dot dr-header__led-dot--alert${lastReply?.alert !== undefined ? " is-alert" : ""}`;

  return (
    <div className="dr-app">
      <LivingWeb />
      {/* Skip link */}
      <a href="#dr-main" className="dr-skip-link">
        Skip to main content
      </a>

      {/* Masthead */}
      <header className="dr-header" role="banner">
        <div className="dr-header__left">
          <span className="dr-header__mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path
                d="M8 7.5A3.5 3.5 0 0 1 11.5 4h2.2c.7 0 1.3.5 1.5 1.2l1 3.6c.2.6 0 1.3-.5 1.7l-1.7 1.4a14 14 0 0 0 6.1 6.1l1.4-1.7c.4-.5 1.1-.7 1.7-.5l3.6 1c.7.2 1.2.8 1.2 1.5v2.2a3.5 3.5 0 0 1-3.5 3.5C15.8 24 8 16.2 8 7.5Z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <path
                d="M17 6.5a5.5 5.5 0 0 1 5 5M17 3a9 9 0 0 1 8 8"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity=".45"
              />
            </svg>
          </span>
          <div className="dr-header__brand-copy">
            <span className="dr-header__platform" aria-hidden="true">
              Dead Air
            </span>
            <h1 className="dr-header__title">DeadRinger</h1>
            <p className="dr-header__subtitle">
              AI receptionist for{" "}
              <span className="dr-header__business">{DEFAULT_BUSINESS.name}</span>
            </p>
          </div>
        </div>

        <div className="dr-header__right" aria-hidden="true">
          <span className="dr-header__channel">CH 01 / RECEPTION</span>

          {/* Status LEDs */}
          <div className="dr-header__leds">
            <div className="dr-header__led-item dr-header__led-item--power">
              <span className="dr-header__led-dot dr-header__led-dot--power" />
              <span className="dr-header__led-label">Power</span>
            </div>
            <div className="dr-header__led-item dr-header__led-item--line">
              <span className={lineLedClass} />
              <span className="dr-header__led-label">Line</span>
            </div>
            <div className="dr-header__led-item dr-header__led-item--alert">
              <span className={alertLedClass} />
              <span className="dr-header__led-label">Alert</span>
            </div>
          </div>

          {/* Live clock */}
          <span className="dr-header__clock" aria-hidden="true">{clock}</span>
        </div>
      </header>

      {/* Main content */}
      <main id="dr-main" className="dr-layout">
        {/* Left column — phone + control deck */}
        <div className="dr-call-col">
          <PhoneFrame caller="Unknown caller" status={callStatus}>
            <Transcript
              turns={turns}
              {...(interimText.length > 0 ? { interimText } : {})}
            />
          </PhoneFrame>

          {/* Control deck */}
          <div className="dr-control-deck">
            {/* Live call row */}
            <div className="dr-live-row">
              {!live ? (
                <button
                  className="dr-btn dr-btn--answer"
                  type="button"
                  onClick={handleAnswer}
                  aria-label="Answer call and start voice recognition"
                >
                  Answer call
                </button>
              ) : (
                <button
                  className="dr-btn dr-btn--hangup"
                  type="button"
                  onClick={handleHangUp}
                  aria-label="Hang up and stop voice recognition"
                >
                  Hang up
                </button>
              )}
              {voiceError !== null && (
                <span className="dr-live-error" role="alert">
                  {voiceError}
                </span>
              )}
              <span
                className={`dr-source-badge${replySource === "AI" ? " dr-source-badge--ai" : ""}`}
              >
                <span className="sr-only">Reply source: </span>
                {replySource}
              </span>
            </div>

            {/* Preset keys */}
            <section className="dr-presets" aria-label="Preset caller lines">
              <p className="dr-presets__label" aria-hidden="true">
                Preset
              </p>
              <div
                className="dr-presets__grid"
                role="group"
                aria-label="Preset caller messages"
              >
                {PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    className="dr-preset-btn"
                    type="button"
                    onClick={() => {
                      handleSubmit(preset.text);
                      if (!live) setCallStatus("Connected");
                    }}
                    aria-label={`${preset.label} preset: ${preset.text}`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </section>

            {/* Line-in input */}
            <div className="dr-linein">
              <label htmlFor="dr-caller-input" className="dr-linein__label">
                Line In
              </label>
              <div
                className="dr-input-row"
                role="group"
                aria-label="Enter a caller message"
              >
                <input
                  id="dr-caller-input"
                  ref={inputRef}
                  className="dr-input"
                  type="text"
                  value={inputText}
                  placeholder="Type what the caller says…"
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={handleKeyDown}
                />
                <button
                  className="dr-btn"
                  type="button"
                  onClick={handleTypedSend}
                  disabled={inputText.trim().length === 0}
                  aria-label="Send caller message"
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right column — owner readout panels */}
        <aside className="dr-info-col" aria-label="Owner summary panel">
          {/* Owner summary */}
          <div className="dr-summary dr-panel" aria-live="polite" aria-atomic="true">
            <h2 className="dr-summary__heading">Owner summary</h2>
            {lastReply !== null ? (
              <p className="dr-summary__text">{lastReply.summary}</p>
            ) : (
              <p className="dr-summary__text dr-summary__text--empty">
                No calls yet.
              </p>
            )}
          </div>

          {/* Booking panel — the session's booking, including partial ones */}
          {hasBooking && (
            <section
              className={`dr-booking dr-booking--${bookingStage}`}
              aria-label="Booking details"
              aria-live="polite"
            >
              <h2 className="dr-booking__heading">Booking</h2>
              <div className="dr-booking__row">
                {booking.service !== undefined && (
                  <div className="dr-booking__field">
                    <span className="dr-booking__field-label">Service</span>
                    <span className="dr-booking__field-value">
                      {booking.service}
                    </span>
                  </div>
                )}
                {booking.when !== undefined && (
                  <div className="dr-booking__field">
                    <span className="dr-booking__field-label">When</span>
                    <span className="dr-booking__field-value">
                      {booking.when}
                    </span>
                  </div>
                )}
                {booking.name !== undefined && (
                  <div className="dr-booking__field">
                    <span className="dr-booking__field-label">Name</span>
                    <span className="dr-booking__field-value">
                      {booking.name}
                    </span>
                  </div>
                )}
                <div className="dr-booking__field">
                  <span className="dr-booking__field-label">Status</span>
                  <span
                    className={`dr-booking__status dr-booking__status--${bookingStage}`}
                  >
                    {bookingStatus}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* Risk meter */}
          <div className="dr-panel">
            <RiskMeter
              score={lastReply?.risk.score ?? 0}
              level={lastReply?.risk.level ?? "low"}
              reasons={lastReply?.risk.reasons ?? []}
            />
          </div>

          {/* Alert panel */}
          <AlertPanel
            {...(lastReply?.alert !== undefined
              ? { alert: lastReply.alert }
              : {})}
            to={DEFAULT_BUSINESS.alertTo}
            emptyText="No alerts for the owner."
          />

          {/* New call reset */}
          <div className="dr-reset-row">
            <button
              className="dr-btn dr-btn--secondary"
              type="button"
              onClick={handleReset}
              aria-label="Start a new call and clear the transcript"
            >
              New call
            </button>
          </div>
        </aside>
      </main>

      <HalloweenLayer />
    </div>
  );
}
