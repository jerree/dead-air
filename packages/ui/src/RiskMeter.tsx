import type { RiskLevel } from "@dead-air/engine";

// ---------------------------------------------------------------------------
// RiskMeter
//
// Displays a 0–100 risk score as a labelled progress bar plus a list of
// plain-English reasons.
//
// Accessibility:
//   - role="meter" with aria-valuenow / aria-valuemin / aria-valuemax
//   - aria-label describes what is being measured
//   - aria-describedby links the bar to the level badge
//   - Reasons list is a <ul> so screen readers can count items
// ---------------------------------------------------------------------------

export interface RiskMeterProps {
  score: number;
  level: RiskLevel;
  reasons: string[];
}

const LEVEL_LABEL: Record<RiskLevel, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
};

export function RiskMeter({ score, level, reasons }: RiskMeterProps) {
  const levelId = "da-risk-level";
  const clampedScore = Math.min(100, Math.max(0, score));

  return (
    <section className="da-risk-meter" aria-label="Risk assessment">
      <div className="da-risk-meter__header">
        <span className="da-risk-meter__label">Risk</span>
        <span
          id={levelId}
          className={`da-risk-meter__level da-risk-meter__level--${level}`}
          aria-label={LEVEL_LABEL[level]}
        >
          {level}
        </span>
      </div>

      {/* Accessible progress bar using role="meter" */}
      <div
        role="meter"
        aria-valuenow={clampedScore}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Risk score: ${clampedScore} out of 100`}
        aria-describedby={levelId}
        className="da-risk-meter__track"
      >
        <div
          className={`da-risk-meter__fill da-risk-meter__fill--${level}`}
          style={{ width: `${clampedScore}%` }}
          aria-hidden="true"
        />
      </div>

      {reasons.length > 0 && (
        <ul className="da-risk-meter__reasons" aria-label="Risk signals detected">
          {reasons.map((reason) => (
            <li
              key={reason}
              className={`da-risk-meter__reason${level === "high" ? " da-risk-meter__reason--high" : ""}`}
            >
              {reason}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
