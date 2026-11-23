import type { RiskAssessment, RiskLevel } from "./types.js";

// ---------------------------------------------------------------------------
// Scam risk scorer
//
// Each signal has a weight and a plain-English reason shown to the user.
// Scores are summed and capped at 100.
//   high   : 60+
//   medium : 25–59
//   low    : below 25
// ---------------------------------------------------------------------------

interface Signal {
  patterns: RegExp[];
  weight: number;
  reason: string;
}

const SIGNALS: Signal[] = [
  {
    patterns: [/gift\s*card/i, /itunes\s*card/i, /google\s*play\s*card/i],
    weight: 30,
    reason: "Requests payment by gift card",
  },
  {
    patterns: [/wire\s*transfer/i, /bank\s*wire/i, /wiring\s*(the\s*)?funds?/i],
    weight: 25,
    reason: "Requests a wire transfer",
  },
  {
    patterns: [/crypto|bitcoin|ethereum|wallet\s*address/i],
    weight: 25,
    reason: "Requests cryptocurrency payment",
  },
  {
    patterns: [
      /act\s*now/i,
      /right\s*away/i,
      /immediately/i,
      /urgent(ly)?/i,
      /within\s*\d+\s*(hours?|minutes?)/i,
      /last\s*chance/i,
      /expires?\s*(today|soon|tonight)/i,
      /don'?t\s*delay/i,
    ],
    weight: 15,
    reason: "Uses urgency or pressure tactics",
  },
  {
    patterns: [
      /impersonat/i,
      /\b(irs|hmrc|medicare|social\s*security|ssa|fbi|police|sheriff|customs)\b/i,
    ],
    weight: 20,
    reason: "Impersonates a government or official body",
  },
  {
    patterns: [
      /don'?t\s*tell/i,
      /keep\s*(this\s*)?secret/i,
      /between\s*(just\s*)?us/i,
      /confiden(ce|tial)/i,
      /don'?t\s*(let|tell)\s*(anyone|your\s*(family|kids?|son|daughter))/i,
    ],
    weight: 20,
    reason: "Instructs the caller to keep the call secret",
  },
  {
    patterns: [
      /remote\s*access/i,
      /anydesk/i,
      /teamviewer/i,
      /take\s*control\s*of\s*your\s*(computer|pc|laptop|phone)/i,
      /download\s*this\s*(app|software|program)/i,
    ],
    weight: 25,
    reason: "Requests remote access to a device",
  },
  {
    patterns: [
      /you'?ve?\s*(won|been\s*selected)/i,
      /congratulations/i,
      /prize/i,
      /lottery/i,
      /sweepstakes/i,
    ],
    weight: 15,
    reason: "Claims a prize or lottery win",
  },
  {
    patterns: [
      /arrest\s*(warrant)?/i,
      /warrant\s*for\s*your\s*arrest/i,
      /go\s*to\s*jail/i,
      /criminal\s*(charge|record)/i,
      /you\s*(will\s*be|are\s*being)\s*arrest/i,
    ],
    weight: 25,
    reason: "Threatens arrest or legal action",
  },
  {
    patterns: [
      /social\s*security\s*number/i,
      /\bssn\b/i,
      /bank\s*account\s*(number|detail|compromised|access)/i,
      /\bbank\s*account\b.*\bcompromised\b/i,
      /\bbank\s*details?\b/i,
      /credit\s*card\s*(number|detail)/i,
      /password/i,
      /pin\s*(number)?/i,
    ],
    weight: 20,
    reason: "Requests sensitive personal or financial credentials",
  },
  {
    patterns: [
      /refund/i,
      /over(paid|charged)/i,
      /owe\s*you\s*money/i,
      /reimburs/i,
    ],
    weight: 15,
    reason: "Uses a fake refund or overpayment story",
  },
  {
    patterns: [
      /upfront\s*fee/i,
      /processing\s*fee/i,
      /admin(istration)?\s*fee/i,
      /fee\s*(to\s*)?(release|claim|receive)/i,
      /pay\s*(a\s*)?(small\s*)?fee\s*first/i,
    ],
    weight: 20,
    reason: "Demands an upfront or processing fee",
  },
];

function levelFromScore(score: number): RiskLevel {
  if (score >= 60) return "high";
  if (score >= 25) return "medium";
  return "low";
}

export function assessRisk(text: string): RiskAssessment {
  const reasons: string[] = [];
  let total = 0;

  for (const signal of SIGNALS) {
    if (signal.patterns.some((re) => re.test(text))) {
      total += signal.weight;
      reasons.push(signal.reason);
    }
  }

  const score = Math.min(total, 100);
  const level = levelFromScore(score);

  return { level, score, reasons };
}
