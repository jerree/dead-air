// ---------------------------------------------------------------------------
// AlertPanel
//
// Shows an alert message addressed to a contact (e.g. "Ada (daughter)"),
// or a quiet empty state when no alert is active.
//
// Accessibility:
//   - role="alert" triggers an immediate live-region announcement when
//     an alert message appears.
//   - When empty the region is role="status" (polite, non-disruptive).
// ---------------------------------------------------------------------------

export interface AlertPanelProps {
  /** The alert message to display. Undefined or empty string = no alert. */
  alert?: string;
  /** Who the alert is addressed to. */
  to?: string;
  /** Text shown when there is no active alert. Defaults to "No alerts." */
  emptyText?: string;
}

export function AlertPanel({
  alert,
  to,
  emptyText = "No alerts.",
}: AlertPanelProps) {
  const hasAlert = typeof alert === "string" && alert.length > 0;

  if (hasAlert) {
    return (
      <div
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        className="da-alert-panel da-alert-panel--active"
      >
        {to !== undefined && to.length > 0 && (
          <p className="da-alert-panel__to" aria-label={`Alert for: ${to}`}>
            {to}
          </p>
        )}
        <p className="da-alert-panel__message">{alert}</p>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="da-alert-panel da-alert-panel--empty"
    >
      <p className="da-alert-panel__empty">{emptyText}</p>
    </div>
  );
}
