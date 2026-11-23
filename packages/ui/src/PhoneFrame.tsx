import type { ReactNode } from "react";

// ---------------------------------------------------------------------------
// PhoneFrame
//
// The outer chrome shared by both apps. Renders a semantic <main> landmark
// with a header showing the caller name and current status, then a body
// region for child content (transcript, risk meter, alert panel, etc.).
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
      <header className="da-phone__head">
        <p className="da-phone__caller" aria-label={`Caller: ${caller}`}>
          {caller}
        </p>
        <p className="da-phone__status" aria-live="polite" aria-atomic="true">
          {status}
        </p>
      </header>
      <div className="da-phone__body">{children}</div>
    </section>
  );
}
