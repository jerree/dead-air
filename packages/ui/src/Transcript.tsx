import { useRef, useEffect } from "react";

// ---------------------------------------------------------------------------
// Transcript
//
// Full-width turn rows with a 2px left rule — no bubbles, no alignment.
// Caller text: 18px voice font. Agent text: 16px machine with phosphor glow.
// Auto-scrolls to the newest turn.
// ARIA contract (aria-live, aria-relevant, aria-atomic) unchanged.
// ---------------------------------------------------------------------------

export interface TranscriptTurn {
  role: "caller" | "agent";
  text: string;
}

export interface TranscriptProps {
  turns: TranscriptTurn[];
}

const ROLE_LABEL: Record<TranscriptTurn["role"], string> = {
  caller: "CALLER",
  agent: "AGENT",
};

export function Transcript({ turns }: TranscriptProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bottomRef.current?.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "nearest",
    });
  }, [turns]);

  return (
    <section
      className="da-transcript"
      aria-label="Call transcript"
      aria-live="polite"
      aria-relevant="additions"
      aria-atomic="false"
    >
      {turns.length === 0 ? (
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
          {/* Scroll anchor */}
          <div ref={bottomRef} aria-hidden="true" />
        </>
      )}
    </section>
  );
}
