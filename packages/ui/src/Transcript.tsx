import { useRef, useEffect } from "react";

// ---------------------------------------------------------------------------
// Transcript
//
// Full-width turn rows with a 2px left rule: no bubbles, no alignment.
// Caller text is 18px, agent text 16px, both in the body font. The agent row's
// rule uses the channel accent. Auto-scrolls to the newest turn or interim text.
// ARIA contract (aria-live, aria-relevant, aria-atomic) unchanged.
//
// interimText — optional live caller speech before it finalises.
//   Rendered as a dimmed caller turn with a blinking caret, aria-hidden so
//   the screen reader does not announce partial words.
//   The "LINE OPEN" empty state is only shown when there are no turns AND
//   no interim text.
// ---------------------------------------------------------------------------

export interface TranscriptTurn {
  role: "caller" | "agent";
  text: string;
}

export interface TranscriptProps {
  turns: TranscriptTurn[];
  /** Live interim speech — rendered dimmed, never announced via aria-live. */
  interimText?: string;
}

const ROLE_LABEL: Record<TranscriptTurn["role"], string> = {
  caller: "CALLER",
  agent: "AGENT",
};

export function Transcript({ turns, interimText }: TranscriptProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bottomRef.current?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "nearest",
    });
  }, [turns, interimText]);

  const hasInterim = typeof interimText === "string" && interimText.length > 0;
  const isEmpty = turns.length === 0 && !hasInterim;

  return (
    <section
      className="da-transcript"
      aria-label="Call transcript"
      aria-live="polite"
      aria-relevant="additions"
      aria-atomic="false"
    >
      {isEmpty ? (
        <p className="da-transcript__empty">
          LINE OPEN — AWAITING SIGNAL
          <span className="da-transcript__cursor" aria-hidden="true" />
        </p>
      ) : (
        <>
          {turns.map((turn, i) => (
            <div
              key={i}
              className={`da-transcript__turn da-transcript__turn--${turn.role}`}
            >
              <span className="da-transcript__label">{ROLE_LABEL[turn.role]}</span>
              <p className="da-transcript__bubble">{turn.text}</p>
            </div>
          ))}

          {/* Interim caller speech — not announced by screen readers */}
          {hasInterim && (
            <div
              className="da-transcript__turn da-transcript__turn--caller da-transcript__turn--interim"
              aria-hidden="true"
            >
              <span className="da-transcript__label">CALLER</span>
              <p className="da-transcript__bubble da-transcript__bubble--interim">
                {interimText}
                <span className="da-transcript__caret" />
              </p>
            </div>
          )}

          {/* Scroll anchor */}
          <div ref={bottomRef} aria-hidden="true" />
        </>
      )}
    </section>
  );
}
