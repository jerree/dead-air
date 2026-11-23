// ---------------------------------------------------------------------------
// Transcript
//
// Renders a live call transcript as a list of turns.
// aria-live="polite" so new turns are announced by screen readers without
// interrupting ongoing speech. aria-relevant="additions" avoids re-reading
// the whole list on every update.
// ---------------------------------------------------------------------------

export interface TranscriptTurn {
  role: "caller" | "agent";
  text: string;
}

export interface TranscriptProps {
  turns: TranscriptTurn[];
}

const ROLE_LABEL: Record<TranscriptTurn["role"], string> = {
  caller: "Caller",
  agent: "Agent",
};

export function Transcript({ turns }: TranscriptProps) {
  return (
    <section
      className="da-transcript"
      aria-label="Call transcript"
      aria-live="polite"
      aria-relevant="additions"
      aria-atomic="false"
    >
      {turns.length === 0 ? (
        <p className="da-transcript__empty">No messages yet.</p>
      ) : (
        turns.map((turn, i) => (
          <div
            key={i}
            className={`da-transcript__turn da-transcript__turn--${turn.role}`}
          >
            <span className="da-transcript__label">
              {ROLE_LABEL[turn.role]}
            </span>
            <p className="da-transcript__bubble">{turn.text}</p>
          </div>
        ))
      )}
    </section>
  );
}
