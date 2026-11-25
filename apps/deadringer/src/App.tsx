import { useState, useEffect, useRef } from "react";
import { respond, DEFAULT_BUSINESS } from "@dead-air/engine";
import type { EngineReply } from "@dead-air/engine";
import {
  PhoneFrame,
  Transcript,
  RiskMeter,
  AlertPanel,
  useVoiceCall,
  useClock,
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
const SILENCE_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [inputText, setInputText] = useState("");
  const [lastReply, setLastReply] = useState<EngineReply | null>(null);
  const [callStatus, setCallStatus] = useState("Waiting for caller…");
  const [live, setLive] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const clock = useClock();

  // --- Engine call (shared by typed input and voice final transcript) -------
  function handleSubmit(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;

    const reply = respond(trimmed, {
      mode: "receptionist",
      business: DEFAULT_BUSINESS,
    });

    setTurns((prev) => [
      ...prev,
      { role: "caller", text: trimmed },
      { role: "agent", text: reply.reply },
    ]);
    setLastReply(reply);
    setInputText("");
    return reply;
  }

  // --- Voice hook -----------------------------------------------------------
  const voice = useVoiceCall({
    lang: "en-US",
    onFinalTranscript: (text) => {
      setInterimText("");
      const reply = handleSubmit(text);
      if (reply) {
        voice.speak(reply.reply);
      }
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
  useEffect(() => {
    if (!live) return;
    if (voice.speaking) {
      setCallStatus("LIVE — SPEAKING");
    } else if (voice.listening) {
      setCallStatus("LIVE — LISTENING");
    } else {
      setCallStatus("LIVE — CONNECTED");
    }
  }, [live, voice.speaking, voice.listening]);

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
  function handleAnswer() {
    if (!voice.supported) {
      setVoiceError("Voice not supported in this browser — use typed input.");
      return;
    }
    setLive(true);
    setVoiceError(null);
    setCallStatus("LIVE — CONNECTED");
    voice.start();
    voice.speak(GREETING);
  }

  // --- Hang up --------------------------------------------------------------
  function handleHangUp() {
    voice.stop();
    setInterimText("");
    setLive(false);
    setCallStatus("Call ended");
  }

  // --- New call reset -------------------------------------------------------
  function handleReset() {
    if (live) {
      voice.stop();
      setLive(false);
    }
    setTurns([]);
    setInputText("");
    setLastReply(null);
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

  // --- LED classes ---------------------------------------------------------
  const lineLedClass =
    `dr-header__led-dot dr-header__led-dot--line${voice.listening && !voice.speaking ? " is-listening" : ""}`;
  const alertLedClass =
    `dr-header__led-dot dr-header__led-dot--alert${lastReply?.alert !== undefined ? " is-alert" : ""}`;

  return (
    <div className="dr-app">
      {/* Skip link */}
      <a href="#dr-main" className="dr-skip-link">
        Skip to main content
      </a>

      {/* Masthead */}
      <header className="dr-header" role="banner">
        <div className="dr-header__left">
          <span className="dr-header__platform" aria-hidden="true">
            Dead Air // Signal Console
          </span>
          <h1 className="dr-header__title">DeadRinger</h1>
          <p className="dr-header__subtitle">
            AI receptionist for {DEFAULT_BUSINESS.name}
          </p>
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
                    aria-label={`Preset: ${preset.text}`}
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

          {/* Booking panel — only when a booking exists */}
          {lastReply?.booking !== undefined && (
            <section
              className="dr-booking"
              aria-label="Booking details"
              aria-live="polite"
            >
              <h2 className="dr-booking__heading">Booking</h2>
              <div className="dr-booking__row">
                <div className="dr-booking__field">
                  <span className="dr-booking__field-label">Service</span>
                  <span className="dr-booking__field-leader" aria-hidden="true" />
                  <span className="dr-booking__field-value">
                    {lastReply.booking.service}
                  </span>
                </div>
                {lastReply.booking.name !== undefined && (
                  <div className="dr-booking__field">
                    <span className="dr-booking__field-label">Name</span>
                    <span className="dr-booking__field-leader" aria-hidden="true" />
                    <span className="dr-booking__field-value">
                      {lastReply.booking.name}
                    </span>
                  </div>
                )}
                {lastReply.booking.when !== undefined && (
                  <div className="dr-booking__field">
                    <span className="dr-booking__field-label">When</span>
                    <span className="dr-booking__field-leader" aria-hidden="true" />
                    <span className="dr-booking__field-value">
                      {lastReply.booking.when}
                    </span>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Risk meter */}
          <RiskMeter
            score={lastReply?.risk.score ?? 0}
            level={lastReply?.risk.level ?? "low"}
            reasons={lastReply?.risk.reasons ?? []}
          />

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
    </div>
  );
}
