import type { Booking } from "./types.js";

// ---------------------------------------------------------------------------
// Booking extraction
//
// Services are matched case-insensitively against the business profile.
// Times are matched with natural-language phrases.
// Names are extracted only from explicit "my name is / this is" phrases.
// ---------------------------------------------------------------------------

const TIME_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\btoday\b/i, label: "today" },
  { re: /\btomorrow\b/i, label: "tomorrow" },
  { re: /\bmonday\b/i, label: "Monday" },
  { re: /\btuesday\b/i, label: "Tuesday" },
  { re: /\bwednesday\b/i, label: "Wednesday" },
  { re: /\bthursday\b/i, label: "Thursday" },
  { re: /\bfriday\b/i, label: "Friday" },
  { re: /\bsaturday\b/i, label: "Saturday" },
  { re: /\bsunday\b/i, label: "Sunday" },
  { re: /\bmorning\b/i, label: "morning" },
  { re: /\bafternoon\b/i, label: "afternoon" },
  { re: /\b(this\s*)?evening\b/i, label: "evening" },
  // 3pm / 3:30pm / 15:00
  {
    re: /\b(1[0-2]|0?[1-9]):[0-5]\d\s*(am|pm)\b/i,
    label: "time",
  },
  {
    re: /\b(1[0-9]|2[0-3]|0?[0-9]):[0-5]\d\b/,
    label: "time",
  },
  {
    re: /\b(1[0-2]|0?[1-9])\s*(am|pm)\b/i,
    label: "time",
  },
];

// Words that must never be treated as a person's name.
const NAME_STOP_WORDS = new Set([
  // Articles / determiners
  "a", "an", "the", "my", "your",
  // Verbs / auxiliaries
  "it", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "do", "does", "did", "will", "would",
  "shall", "should", "may", "might", "must", "can", "could",
  // Common non-name words that follow "this is" or "my name is"
  "urgent", "about", "regarding", "calling", "just", "not",
]);

/** Extract the first time reference found in text. */
export function extractWhen(text: string): string | undefined {
  for (const { re, label } of TIME_PATTERNS) {
    const match = re.exec(text);
    if (match) {
      // For exact times return the matched string; for named labels return the label.
      return label === "time" ? match[0] : label;
    }
  }
  return undefined;
}

/** Extract a caller name from explicit introduction phrases. */
export function extractName(text: string): string | undefined {
  // Only "my name is" and "this is" are accepted as name-introduction phrases.
  // "I'm" / "I am" are intentionally excluded: too ambiguous ("I'm calling about…").
  const re =
    /(?:my\s+name\s+is|this\s+is)\s+([A-Za-z][a-z]+)(?:\s+([A-Za-z][a-z]+))?/i;
  const match = re.exec(text);
  if (!match) return undefined;

  const first = match[1] ?? "";
  if (NAME_STOP_WORDS.has(first.toLowerCase())) return undefined;

  // Only treat the second word as part of the name if it starts with a capital
  // in the original text (i.e. it looks like a surname, not a conjunction).
  const rawSecond = match[2];
  if (rawSecond !== undefined) {
    const secondStart = text.indexOf(rawSecond, text.indexOf(first) + first.length);
    const isCapitalised =
      secondStart >= 0 &&
      text[secondStart] === text[secondStart]?.toUpperCase() &&
      /[A-Z]/.test(text[secondStart] ?? "");
    if (isCapitalised && !NAME_STOP_WORDS.has(rawSecond.toLowerCase())) {
      return `${first} ${rawSecond}`;
    }
  }

  return first;
}

/** Extract the first matching service from the business profile's service list.
 *
 * Strategy: try a full substring match first (e.g. "leaking tap").
 * If that fails, try matching all significant words of the service name so
 * "My drain is completely blocked" still matches "Blocked drain".
 */
export function extractService(text: string, services: string[]): string | undefined {
  const lower = text.toLowerCase();

  // Pass 1 — exact substring match
  for (const svc of services) {
    if (lower.includes(svc.toLowerCase())) return svc;
  }

  // Pass 2 — all significant words present (order-independent)
  const STOP = new Set(["a", "an", "the", "and", "or", "of", "in", "for"]);
  for (const svc of services) {
    const words = svc
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => !STOP.has(w));
    if (words.length > 0 && words.every((w) => lower.includes(w))) return svc;
  }

  return undefined;
}

/**
 * Attempt to build a Booking from the caller's text.
 * Returns undefined if no service can be matched.
 */
export function extractBooking(
  text: string,
  services: string[]
): Booking | undefined {
  const service = extractService(text, services);
  if (!service) return undefined;

  const booking: Booking = { service };

  const when = extractWhen(text);
  if (when !== undefined) booking.when = when;

  const name = extractName(text);
  if (name !== undefined) booking.name = name;

  return booking;
}
