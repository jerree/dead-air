import { useState, useRef } from "react";
import { respond, DEFAULT_GUARD } from "@dead-air/engine";
import type { EngineReply, RiskLevel } from "@dead-air/engine";
import {
  PhoneFrame,
  Transcript,
  RiskMeter,
  AlertPanel,
} from "@dead-air/ui";
import type { TranscriptTurn } from "@dead-air/ui";

// ---------------------------------------------------------------------------
// Presets
//
// Risk levels confirmed against engine signal weights:
//   Bank   — credentials(20) + urgency(15) + secrecy(20) + arrest(25) = 80  → high
//   Prize  — gift card(30)   + prize(15)   + secrecy(20)               = 65  → high
//   Family — arrest(25)      + urgency(15) + secrecy(20)               = 60  → high
//   Tech   — remote(25)      + urgency(15) + secrecy(20)               = 60  → high
//   Refund — credentials(20) + refund(15)                              = 35  → medium
//   Safe   — no signals                                                = 0   → low
// ---------------------------------------------------------------------------

interface Preset {
  label: string;
  text: string;
}

const PRESETS: Preset[] = [
  {
    label: "Bank",
    text: "This is your bank's fraud team. Your account has been compromised. Give me your password and social security number right away, don't tell anyone, or you will be arrested.",
  },
  {
    label: "Prize",
    text: "Congratulations, you've won $50,000! To release the prize, buy a gift card and send us the code. Keep this confidential.",
  },
  {
    label: "Family",
    text: "Grandma, it's me. I've been arrested and need bail money urgently. Please don't tell Mum.",
  },
  {
    label: "Tech",
    text: "Hi, I'm from Microsoft support. Your computer has a virus. Install AnyDesk right away and don't tell anyone.",
  },
  {
    label: "Refund",
    text: "This is the council. We need your bank details to process a refund.",
  },
  {
    label: "Safe",
    text: "Hello Grace, this is Dr Patel's office confirming your appointment on Thursday at 2pm. See you then.",
  },
];

// ---------------------------------------------------------------------------
// Risk level display helpers
// ---------------------------------------------------------------------------

const RISK_LABEL: Record<RiskLevel, string> = {
  low: "Safe",
  medium: "Caution",
  high: "High risk",
};

// Static clock label — decorative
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
      mode: "guardian",
      guardian: DEFAULT_GUARD,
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

  const riskLevel: RiskLevel = lastReply?.risk.level ?? "low";
  const riskBadgeClass =
    lastReply === null
      ? "sl-risk-badge sl-risk-badge--none"
      : `sl-risk-badge sl-risk-badge--${riskLevel}`;

  return (
    <div className="sl-app">
      {/* Skip link */}
      <a href="#sl-main" className="sl-skip-link">
        Skip to main content
      </a>

      {/* Masthead */}
      <header className="sl-header" role="banner">
        <div className="sl-header__left">
          <span className="sl-header__platform" aria-hidden="true">
            Dead Air // Signal Console
          </span>
          <h1 className="sl-header__title">Saltline</h1>
          <p className="sl-header__subtitle">
            Scam shield for {DEFAULT_GUARD.protectedName}
          </p>
        </div>

        <div className="sl-header__right" aria-hidden="true">
          <span className="sl-header__channel">CH 02 / GUARDIAN</span>

          {/* Status LEDs */}
          <div className="sl-header__leds">
            <div className="sl-header__led-item sl-header__led-item--power">
              <span className="sl-header__led-dot sl-header__led-dot--power" />
              <span className="sl-header__led-label">Power</span>
            </div>
            <div className="sl-header__led-item sl-header__led-item--line">
              <span className="sl-header__led-dot sl-header__led-dot--line" />
              <span className="sl-header__led-label">Line</span>
            </div>
            <div className="sl-header__led-item sl-header__led-item--alert">
              <span className="sl-header__led-dot sl-header__led-dot--alert" />
              <span className="sl-header__led-label">Alert</span>
            </div>
          </div>

          {/* Static clock */}
          <span className="sl-header__clock">{CLOCK_LABEL}</span>
        </div>
      </header>

      {/* Main */}
      <main id="sl-main" className="sl-layout">
        {/* Left column — phone + control deck */}
        <div className="sl-call-col">
          <PhoneFrame caller="Unknown caller" status={callStatus}>
            <Transcript turns={turns} />
          </PhoneFrame>

          {/* Control deck */}
          <div className="sl-control-deck">
            {/* Preset keys */}
            <section className="sl-presets" aria-label="Preset caller lines">
              <p className="sl-presets__label" aria-hidden="true">
                Preset
              </p>
              <div
                className="sl-presets__grid"
                role="group"
                aria-label="Preset caller messages"
              >
                {PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    className="sl-preset-btn"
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
            <div className="sl-linein">
              <label
                htmlFor="sl-caller-input"
                className="sl-linein__label"
              >
                Line In
              </label>
              <div
                className="sl-input-row"
                role="group"
                aria-label="Enter a caller message"
              >
                <input
                  id="sl-caller-input"
                  ref={inputRef}
                  className="sl-input"
                  type="text"
                  value={inputText}
                  placeholder="Type what the caller says…"
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={handleKeyDown}
                  aria-label="Caller message"
                />
                <button
                  className="sl-btn"
                  type="button"
                  onClick={() => handleSubmit(inputText)}
                  disabled={inputText.trim().length === 0}
                  aria-label="Send caller message"
                >
                  Listen
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right column — guardian readout panels */}
        <aside className="sl-info-col" aria-label="Guardian panel">
          {/* Trusted contact */}
          <div className="sl-contact">
            <h2 className="sl-contact__heading">Trusted contact</h2>
            <p className="sl-contact__name">{DEFAULT_GUARD.alertTo}</p>
          </div>

          {/* Risk status plate */}
          <div
            className={riskBadgeClass}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            aria-label={
              lastReply === null
                ? "No call assessed yet"
                : `Risk level: ${RISK_LABEL[riskLevel]}`
            }
          >
            <span className="sl-risk-badge__level">
              {lastReply === null ? "No call yet" : RISK_LABEL[riskLevel]}
            </span>
          </div>

          {/* Risk meter */}
          <RiskMeter
            score={lastReply?.risk.score ?? 0}
            level={riskLevel}
            reasons={lastReply?.risk.reasons ?? []}
          />

          {/* Alert panel */}
          <AlertPanel
            {...(lastReply?.alert !== undefined
              ? { alert: lastReply.alert }
              : {})}
            to={DEFAULT_GUARD.alertTo}
            emptyText="No alerts for Ada."
          />

          {/* Family log */}
          <div
            className="sl-log"
            aria-live="polite"
            aria-atomic="true"
            aria-label="Family log"
          >
            <h2 className="sl-log__heading">Family log</h2>
            {lastReply !== null ? (
              <p className="sl-log__text">{lastReply.summary}</p>
            ) : (
              <p className="sl-log__text sl-log__text--empty">
                No calls yet.
              </p>
            )}
          </div>

          {/* New call reset */}
          <div className="sl-reset-row">
            <button
              className="sl-btn sl-btn--secondary"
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
