import { useState, useRef } from "react";
import { respond, DEFAULT_BUSINESS } from "@dead-air/engine";
import type { EngineReply } from "@dead-air/engine";
import {
  PhoneFrame,
  Transcript,
  RiskMeter,
  AlertPanel,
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

// Static clock label — rendered once, decorative
const CLOCK_LABEL = "00:00:00";

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export function App() {
  const [turns, setTurns] = useState<TranscriptTurn[]>([]);
  const [inputText, setInputText] = useState("");
  const [lastReply, setLastReply] = useState<EngineReply | null>(null);
  const [callStatus, setCallStatus] = useState("Waiting for caller…");
  const inputRef = useRef<HTMLInputElement>(null);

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
    setCallStatus("Connected");
    setInputText("");
    inputRef.current?.focus();
  }

  function handleReset() {
    setTurns([]);
    setInputText("");
    setLastReply(null);
    setCallStatus("Waiting for caller…");
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") handleSubmit(inputText);
  }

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
              <span className="dr-header__led-dot dr-header__led-dot--line" />
              <span className="dr-header__led-label">Line</span>
            </div>
            <div className="dr-header__led-item dr-header__led-item--alert">
              <span className="dr-header__led-dot dr-header__led-dot--alert" />
              <span className="dr-header__led-label">Alert</span>
            </div>
          </div>

          {/* Static clock */}
          <span className="dr-header__clock">{CLOCK_LABEL}</span>
        </div>
      </header>

      {/* Main content */}
      <main id="dr-main" className="dr-layout">
        {/* Left column — phone + control deck */}
        <div className="dr-call-col">
          <PhoneFrame caller="Unknown caller" status={callStatus}>
            <Transcript turns={turns} />
          </PhoneFrame>

          {/* Control deck */}
          <div className="dr-control-deck">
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
                    onClick={() => handleSubmit(preset.text)}
                    aria-label={`Preset: ${preset.text}`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </section>

            {/* Line-in input */}
            <div className="dr-linein">
              <label
                htmlFor="dr-caller-input"
                className="dr-linein__label"
              >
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
                  aria-label="Caller message"
                />
                <button
                  className="dr-btn"
                  type="button"
                  onClick={() => handleSubmit(inputText)}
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
          <div className="dr-summary" aria-live="polite" aria-atomic="true">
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
