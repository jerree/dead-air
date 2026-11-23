import type { ReactNode } from "react";

// ---------------------------------------------------------------------------
// PhoneFrame
//
// Brass-bezel bakelite console around an inset dark screen.
// Props, exports, and ARIA contracts are unchanged from Phase 2.
// The root is <section> (not <main>) so the app can own the main landmark.
// ---------------------------------------------------------------------------

export interface PhoneFrameProps {
  /** Caller identifier — phone number, name, or "Unknown caller". */
  caller: string;
  /** Short status string shown below the caller, e.g. "Connected", "Ended". */
  status: string;
  children: ReactNode;
}

export function PhoneFrame({ caller, status, children }: PhoneFrameProps) {
  return (
    <section className="da-phone" aria-label="Dead Air phone interface">
      {/* Inset screen */}
      <div className="da-phone__screen">
        {/* Screen header: LINE 01 — caller + status LED */}
        <header className="da-phone__head">
          <p className="da-phone__caller" aria-label={`Caller: ${caller}`}>
            {caller}
          </p>
          <div className="da-phone__status-wrap">
            <span className="da-phone__led" aria-hidden="true" />
            <p
              className="da-phone__status"
              aria-live="polite"
              aria-atomic="true"
            >
              {status}
            </p>
          </div>
        </header>

        {/* Transcript scroll area */}
        <div className="da-phone__body">{children}</div>
      </div>
    </section>
  );
}
