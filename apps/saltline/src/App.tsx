import { useState, useEffect, useRef } from "react";
import { createSession, polishReply, DEFAULT_GUARD } from "@dead-air/engine";
import type { RiskLevel, Session, SessionReply } from "@dead-air/engine";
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
  const [callStatus, setCallStatus] = useState("Waiting for caller…");
  const [live, setLive] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const clock = useClock();

  // One session per page. Risk accumulates across every caller turn until
  // "New call" resets it. Hang up keeps it.
  const sessionRef = useRef<Session | null>(null);
  function getSession(): Session {
    if (sessionRef.current === null) {
      sessionRef.current = createSession({
        mode: "guardian",
        guardian: DEFAULT_GUARD,
      });
    }
    return sessionRef.current;
  }

  // --- Optional LLM polish bookkeeping --------------------------------------
  // The session is always authoritative for risk and alerts. The LLM is never
  // consulted for medium or high risk; on low risk it can only swap reply text.
  const [replySource, setReplySource] = useState<"AI" | "RULES">("RULES");
  const epochRef = useRef(0); // bumped by "New call" so late LLM replies are dropped
  const latestSubmitRef = useRef(0); // only the newest turn's reply is spoken
  const turnCountRef = useRef(0); // lets us find an agent turn again by index
  const historyRef = useRef<string[]>([]);
  const liveRef = useRef(false);
  useEffect(() => {
    liveRef.current = live;
  }, [live]);

  // Bumped by Monitor, Hang up, New call, and unmount so a Monitor still
  // warming up speech cannot start the mic after the call was cancelled.
  const monitorTokenRef = useRef(0);
  useEffect(() => {
    return () => {
      monitorTokenRef.current += 1;
    };
  }, []);

  // --- Engine call (shared by typed input, presets, and voice) --------------
  // `speak` is true when the call is live; only medium/high risk is spoken.
  function handleSubmit(text: string, speak = false): SessionReply | undefined {
    const trimmed = text.trim();
    if (!trimmed) return undefined;

    const reply = getSession().respond(trimmed); // deterministic reply, shown at once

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

    // Guardian medium/high risk never reaches the LLM; any failure falls back.
    const polished = await polishReply({
      mode: "guardian",
      text: trimmed,
      history,
      guardian: DEFAULT_GUARD,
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

    // Speak warnings on medium/high risk (always the deterministic text);
    // stay silent on low risk. Once, and only for the newest turn.
    if (
      speak &&
      liveRef.current &&
      reply.risk.level !== "low" &&
      submitId === latestSubmitRef.current
    ) {
      voice.speak(toSpeechText(polished.reply));
    }
  }

  // --- Voice hook -----------------------------------------------------------
  const voice = useVoiceCall({
    lang: "en-US",
    onFinalTranscript: (text) => {
      setInterimText("");
      // A final transcript only exists while monitoring, so this turn is live
      // even if the `live` state closure has not caught up yet.
      handleSubmit(text, true);
    },
    onInterimTranscript: (text) => {
      setInterimText(text);
    },
    onError: (msg) => {
      setVoiceError(msg);
      setCallStatus(msg);
      setInterimText("");
      // Fatal errors (permission denied, unsupported) end the live session.
      if (/permission denied|not supported/i.test(msg)) {
        setLive(false);
      }
    },
  });

  // --- Submit a caller turn (voice, preset, or typed) ----------------------
  function handleCallerTurn(text: string) {
    // While live, medium/high risk replies are spoken; low risk stays silent.
    return handleSubmit(text, live);
  }

  // --- Status effect: reflect voice state in phone status ------------------
  useEffect(() => {
    if (!live) return;
    if (voice.speaking) {
      setCallStatus("MONITORING — SPEAKING");
    } else if (voice.listening) {
      setCallStatus("MONITORING — LISTENING");
    } else {
      setCallStatus("MONITORING — CONNECTED");
    }
  }, [live, voice.speaking, voice.listening]);

  // --- Silence timeout: 60s without caller speech ends the session ----------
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

  // --- Monitor call ---------------------------------------------------------
  async function handleMonitor() {
    if (!voice.supported) {
      setVoiceError("Voice not supported in this browser — use typed input.");
      return;
    }
    const token = ++monitorTokenRef.current;
    setLive(true);
    setVoiceError(null);
    setCallStatus("MONITORING — CONNECTED");

    // Chrome can drop the first speak() after a page load. Prime the speech
    // engine before opening the mic so the first warning is reliable.
    await voice.warmUpSpeech();
    if (token !== monitorTokenRef.current) return; // hung up or reset while warming

    voice.start();
    // No greeting — guardian mode listens silently.
  }

  // --- Hang up --------------------------------------------------------------
  function handleHangUp() {
    monitorTokenRef.current += 1; // cancel a Monitor still warming up
    voice.stop();
    setInterimText("");
    setLive(false);
    setCallStatus("Call ended");
  }

  // --- New call reset -------------------------------------------------------
  function handleReset() {
    monitorTokenRef.current += 1; // cancel a Monitor still warming up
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
    setInterimText("");
    setVoiceError(null);
    setCallStatus("Waiting for caller…");
    inputRef.current?.focus();
  }

  // --- Typed input (not spoken) --------------------------------------------
  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      handleCallerTurn(inputText);
      if (!live) setCallStatus("Connected");
    }
  }

  function handleTypedSend() {
    handleCallerTurn(inputText);
    if (!live) setCallStatus("Connected");
  }

  // --- Derived state --------------------------------------------------------
  const riskLevel: RiskLevel = lastReply?.risk.level ?? "low";
  const riskBadgeClass =
    lastReply === null
      ? "sl-risk-badge sl-risk-badge--none"
      : `sl-risk-badge sl-risk-badge--${riskLevel}`;

  // LINE LED pulses while actively listening (not while speaking)
  const lineLedClass =
    `sl-header__led-dot sl-header__led-dot--line${voice.listening && !voice.speaking ? " is-listening" : ""}`;
  // ALERT LED lights when the last reply has an alert
  const alertLedClass =
    `sl-header__led-dot sl-header__led-dot--alert${lastReply?.alert !== undefined ? " is-alert" : ""}`;

  return (
    <div className="sl-app">
      <LivingWeb />
      {/* Skip link */}
      <a href="#sl-main" className="sl-skip-link">
        Skip to main content
      </a>

      {/* Masthead */}
      <header className="sl-header" role="banner">
        <div className="sl-header__left">
          <span className="sl-header__mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path
                d="M12 3 5.5 5.5v5.2c0 4.4 2.8 7.8 6.5 9.3 3.7-1.5 6.5-4.9 6.5-9.3V5.5L12 3Z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
              <path
                d="m9 12 2.1 2.1L15.5 10"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div className="sl-header__brand-copy">
            <span className="sl-header__platform" aria-hidden="true">
              Dead Air
            </span>
            <h1 className="sl-header__title">Saltline</h1>
            <p className="sl-header__subtitle">
              Scam shield for{" "}
              <span className="sl-header__business">{DEFAULT_GUARD.protectedName}</span>
            </p>
          </div>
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
              <span className={lineLedClass} />
              <span className="sl-header__led-label">Line</span>
            </div>
            <div className="sl-header__led-item sl-header__led-item--alert">
              <span className={alertLedClass} />
              <span className="sl-header__led-label">Alert</span>
            </div>
          </div>

          {/* Live clock */}
          <span className="sl-header__clock" aria-hidden="true">{clock}</span>
        </div>
      </header>

      {/* Main */}
      <main id="sl-main" className="sl-layout">
        {/* Left column — phone + control deck */}
        <div className="sl-call-col">
          <PhoneFrame caller="Unknown caller" status={callStatus}>
            <Transcript
              turns={turns}
              {...(interimText.length > 0 ? { interimText } : {})}
            />
          </PhoneFrame>

          {/* Control deck */}
          <div className="sl-control-deck">
            {/* Live call row */}
            <div className="sl-live-row">
              {!live ? (
                <button
                  className="sl-btn sl-btn--monitor"
                  type="button"
                  onClick={handleMonitor}
                  aria-label="Monitor call: start voice recognition"
                >
                  Monitor call
                </button>
              ) : (
                <button
                  className="sl-btn sl-btn--hangup"
                  type="button"
                  onClick={handleHangUp}
                  aria-label="Hang up and stop voice recognition"
                >
                  Hang up
                </button>
              )}
              {voiceError !== null && (
                <span className="sl-live-error" role="alert">
                  {voiceError}
                </span>
              )}
              <span
                className={`sl-source-badge${replySource === "AI" ? " sl-source-badge--ai" : ""}`}
              >
                <span className="sr-only">Reply source: </span>
                {replySource}
              </span>
            </div>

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
                    onClick={() => {
                      handleCallerTurn(preset.text);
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
            <div className="sl-linein">
              <label htmlFor="sl-caller-input" className="sl-linein__label">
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
                />
                <button
                  className="sl-btn"
                  type="button"
                  onClick={handleTypedSend}
                  disabled={inputText.trim().length === 0}
                  aria-label="Listen: send caller message"
                >
                  Listen
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right column — guardian readout panels */}
        <aside className="sl-info-col" aria-label="Guardian panel">
          {/* Risk status plate: the hero readout, first in the column */}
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
          <div className="sl-panel">
            <RiskMeter
              score={lastReply?.risk.score ?? 0}
              level={riskLevel}
              reasons={lastReply?.risk.reasons ?? []}
            />
          </div>

          {/* Alert panel */}
          <AlertPanel
            {...(lastReply?.alert !== undefined
              ? { alert: lastReply.alert }
              : {})}
            to={DEFAULT_GUARD.alertTo}
            emptyText="No alerts for Ada."
          />

          {/* Trusted contact: who the alert above is addressed to */}
          <div className="sl-contact">
            <h2 className="sl-contact__heading">Trusted contact</h2>
            <p className="sl-contact__name">{DEFAULT_GUARD.alertTo}</p>
          </div>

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

      <HalloweenLayer />
    </div>
  );
}
