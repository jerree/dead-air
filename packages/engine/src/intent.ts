import type { Intent } from "./types.js";

// ---------------------------------------------------------------------------
// Intent detection
//
// Returns the best-matching intent and a confidence in [0, 1].
// 'scam' is never returned here — respond() assigns that based on risk level.
// ---------------------------------------------------------------------------

interface IntentRule {
  intent: Intent;
  patterns: RegExp[];
  /** Base confidence when matched. Precision rules may lift this. */
  baseConfidence: number;
}

const RULES: IntentRule[] = [
  {
    intent: "emergency",
    patterns: [
      /\bemergency\b/i,
      /\burgent\s*(help|repair|call|job|situation)\b/i,
      /burst\s*(pipe|main)/i,
      /\bflooding\b/i,
      /no\s*(hot\s*)?water\b/i,
      /gas\s*leak/i,
      /\bleaking\s*(badly|fast|everywhere)\b/i,
    ],
    baseConfidence: 0.95,
  },
  {
    // reschedule must be tested before book to avoid "schedule" overlap (R2.2)
    intent: "reschedule",
    patterns: [
      /\breschedule\b/i,
      /\bchange\s*(my\s*)?(appointment|booking|time|date)\b/i,
      /\bmove\s*(my\s*)?(appointment|booking)\b/i,
      /\bdifferent\s*(time|day|slot)\b/i,
      /\b(can|could)\s*(we|you)\s*(do\s*it\s*)?(at\s*a\s*)?different\b/i,
    ],
    baseConfidence: 0.9,
  },
  {
    intent: "cancel",
    patterns: [
      /\bcancel\b/i,
      /\bdon'?t\s*(need|want)\s*(it|the\s*appointment|the\s*booking)\s*any\s*more\b/i,
      /\bno\s*longer\s*need\b/i,
      /\bcalling\s*(it\s*)?off\b/i,
    ],
    baseConfidence: 0.9,
  },
  {
    intent: "book",
    patterns: [
      /\bbook\b/i,
      /\bschedule\b/i,
      /\b(make|set\s*up)\s*an?\s*appointment\b/i,
      /\bcome\s*(out|around|over)\b/i,
      /\bsend\s*someone\b/i,
      /\bfix(ed)?\b/i,
      /\brepair(ed)?\b/i,
      /\bneed\s+(a\s+)?(plumber|someone|help)\b/i,
      /\bneed\s+(a\s+)?\w+\s+(fix|repair|sort(ed)?|look(ed)?\s*at)\b/i,
    ],
    baseConfidence: 0.8,
  },
  {
    intent: "quote",
    patterns: [
      /\bquote\b/i,
      /\bprice\b/i,
      /\bcost\b/i,
      /\bhow\s*much\b/i,
      /\bcharge\b/i,
      /\bfee\b/i,
      /\brate\b/i,
      /\bdo\s*you\s*charge\b/i,
      /\bwhat\s*(would|does|will)\s*(it|that)\s*cost\b/i,
    ],
    baseConfidence: 0.85,
  },
  {
    intent: "hours",
    patterns: [
      /\bhours?\b/i,
      /\bopen\b/i,
      /\bwhen\s*(are\s*(you|they)\s*(open|available)|do\s*(you|they)\s*open)\b/i,
      /\bavailable\b/i,
      /\bdo\s*you\s*work\b/i,
      /\btrading\s*hours\b/i,
      /\bbusiness\s*hours\b/i,
    ],
    baseConfidence: 0.85,
  },
];

export interface DetectedIntent {
  intent: Intent;
  confidence: number;
}

export function detectIntent(text: string): DetectedIntent {
  for (const rule of RULES) {
    if (rule.patterns.some((re) => re.test(text))) {
      return { intent: rule.intent, confidence: rule.baseConfidence };
    }
  }
  return { intent: "unknown", confidence: 0.5 };
}
