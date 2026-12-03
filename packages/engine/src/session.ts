import { assessRisk } from "./scam.js";
import { detectIntent } from "./intent.js";
import type { DetectedIntent } from "./intent.js";
import { extractName, extractService, extractWhen } from "./booking.js";
import { respond as respondOnce } from "./engine.js";
import type {
  Booking,
  EngineMode,
  EngineReply,
  Intent,
  RespondOptions,
  RiskAssessment,
} from "./types.js";

// ---------------------------------------------------------------------------
// Session — multi-turn conversation state on top of the one-shot engine.
//
// - Risk is assessed over every caller turn joined together, so signals that
//   are spread across several turns accumulate. High risk short-circuits.
// - Receptionist mode collects a booking slot by slot (service, when, name),
//   reads it back, and waits for a yes. Corrections update a slot and re-confirm.
// - Guardian mode never books; it only accumulates risk.
// - Quote, hours and emergency replies, and the scam refusal wording, come from
//   the unchanged one-shot respond(). Slot values come from booking.ts.
// ---------------------------------------------------------------------------

export interface SessionState {
  mode: EngineMode;
  callerText: string[];
  booking: Partial<Booking>;
  pending: "service" | "when" | "name" | "confirm" | null;
  confirmed: boolean;
  lastIntent: Intent;
}

export interface SessionReply extends EngineReply {
  pending: SessionState["pending"];
  confirmed: boolean;
}

export interface Session {
  respond(text: string): SessionReply;
  getState(): Readonly<SessionState>;
  reset(): void;
}

type Slot = "service" | "when" | "name";
type SlotUpdates = Partial<Record<Slot, string>>;

const SLOT_ORDER: readonly Slot[] = ["service", "when", "name"];

// --- Phrase detection -------------------------------------------------------

const AFFIRM =
  /^\s*(?:yes|yeah|yep|yup|yea|correct|right|sure|okay|ok|absolutely|perfect|confirmed?|that'?s\s+(?:right|correct|it)|sounds\s+(?:good|right)|go\s+ahead)\b/i;

const NEGATE =
  /^\s*(?:(?:no|nope|nah)\b(?!\s+\w)|not\s+(?:quite|really|right)\b|that'?s\s+(?:not|wrong)\b|wrong\b|incorrect\b)/i;

const CORRECTION =
  /\b(?:actually|make\s+it|change\s+(?:it|that|the\s+\w+)\s+to|switch(?:\s+it)?\s+to|instead|rather)\b|^\s*no\s*,/i;

// Words that are never a bare-answer name.
const NOT_NAMES = new Set([
  "a", "an", "the", "i", "me", "my", "your", "you", "it", "its", "is", "are",
  "yes", "yeah", "yep", "yup", "no", "nope", "nah", "ok", "okay", "sure",
  "hi", "hello", "hey", "thanks", "thank", "please", "sorry", "what", "why",
  "how", "when", "who", "pardon", "again", "fine", "good", "great", "right",
  "correct", "wrong", "maybe", "later", "now", "today", "tomorrow",
]);

/**
 * Accept a bare name answer ("Alice", "it's Alice", "alice smith") while the
 * session is waiting for a name. Returns a capitalised name or undefined.
 */
function bareName(text: string): string | undefined {
  const cleaned = text
    .replace(/^(?:it'?s|i'?m|i\s+am|name'?s|the\s+name'?s|call\s+me)\s+/i, "")
    .replace(/[.!?,]+$/g, "")
    .trim();
  if (cleaned.length < 2) return undefined;
  if (!/^[A-Za-z][A-Za-z'-]*(?:\s+[A-Za-z][A-Za-z'-]*)?$/.test(cleaned)) {
    return undefined;
  }
  const words = cleaned.split(/\s+/);
  if (words.some((w) => NOT_NAMES.has(w.toLowerCase()))) return undefined;
  return words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

// --- Booking helpers --------------------------------------------------------

function isSlot(p: SessionState["pending"]): p is Slot {
  return p === "service" || p === "when" || p === "name";
}

function nextMissing(b: Partial<Booking>): NonNullable<SessionState["pending"]> {
  for (const slot of SLOT_ORDER) {
    if (b[slot] === undefined) return slot;
  }
  return "confirm";
}

function hasAnySlot(b: Partial<Booking>): boolean {
  return SLOT_ORDER.some((slot) => b[slot] !== undefined);
}

function describeBooking(b: Partial<Booking>): string {
  const parts: string[] = [];
  if (b.service !== undefined) parts.push(b.service);
  if (b.when !== undefined) parts.push(b.when);
  let text = parts.join(", ");
  if (b.name !== undefined) text = text ? `${text}, for ${b.name}` : `for ${b.name}`;
  return text || "the booking";
}

function toBooking(b: Partial<Booking>): Booking | undefined {
  if (b.service === undefined) return undefined;
  const out: Booking = { service: b.service };
  if (b.when !== undefined) out.when = b.when;
  if (b.name !== undefined) out.name = b.name;
  return out;
}

function listServices(services: string[]): string {
  const names = services.map((s) => s.toLowerCase());
  if (names.length === 0) return "any job you have";
  if (names.length === 1) return names[0] ?? "any job you have";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1] ?? ""}`;
}

// ---------------------------------------------------------------------------
// createSession
// ---------------------------------------------------------------------------

export function createSession(options: RespondOptions): Session {
  if (options.mode === "receptionist" && !options.business) {
    throw new Error("createSession(): business profile is required in receptionist mode");
  }
  if (options.mode === "guardian" && !options.guardian) {
    throw new Error("createSession(): guardian profile is required in guardian mode");
  }

  const services: string[] = options.business?.services ?? [];

  const fresh = (): SessionState => ({
    mode: options.mode,
    callerText: [],
    booking: {},
    pending: null,
    confirmed: false,
    lastIntent: "unknown",
  });

  let state: SessionState = fresh();

  // --- Slot reading / writing ----------------------------------------------

  function readSlots(text: string): SlotUpdates {
    const updates: SlotUpdates = {};
    const service = extractService(text, services);
    if (service !== undefined) updates.service = service;
    const when = extractWhen(text);
    if (when !== undefined) updates.when = when;
    const name = extractName(text);
    if (name !== undefined) updates.name = name;
    return updates;
  }

  /** Write updates into the booking. Returns true when any slot actually changed. */
  function applyUpdates(updates: SlotUpdates): boolean {
    let changed = false;
    for (const slot of SLOT_ORDER) {
      const value = updates[slot];
      if (value !== undefined && state.booking[slot] !== value) {
        state.booking[slot] = value;
        changed = true;
      }
    }
    return changed;
  }

  function question(pending: NonNullable<SessionState["pending"]>): string {
    switch (pending) {
      case "service":
        return `What do you need help with? We cover ${listServices(services)}.`;
      case "when":
        return state.booking.service !== undefined
          ? `When would you like us to come out for the ${state.booking.service.toLowerCase()}?`
          : "When would you like us to come out?";
      case "name":
        return "What name should I put the booking under?";
      case "confirm":
        return `Let me read that back: ${describeBooking(state.booking)}. Is that right?`;
    }
  }

  function progressSummary(pending: NonNullable<SessionState["pending"]>): string {
    switch (pending) {
      case "service":
        return "Booking in progress: waiting for the service.";
      case "when":
        return `Booking in progress: ${describeBooking(state.booking)}. Waiting for a day or time.`;
      case "name":
        return `Booking in progress: ${describeBooking(state.booking)}. Waiting for a name.`;
      case "confirm":
        return `Booking awaiting confirmation: ${describeBooking(state.booking)}.`;
    }
  }

  // --- One turn, receptionist mode -----------------------------------------

  function receptionistTurn(
    text: string,
    joined: string,
    risk: RiskAssessment,
    detected: DetectedIntent
  ): SessionReply {
    const intent = detected.intent;

    /** Build a reply from the current state. */
    function say(replyIntent: Intent, reply: string, summary: string): SessionReply {
      const out: SessionReply = {
        intent: replyIntent,
        confidence: replyIntent === intent ? detected.confidence : 0.85,
        reply,
        risk,
        summary,
        pending: state.pending,
        confirmed: state.confirmed,
      };
      const booking = toBooking(state.booking);
      if (booking !== undefined) out.booking = booking;
      return out;
    }

    /** Move to the next missing slot, or to the read-back when complete. */
    function advance(prefix: string, replyIntent: Intent = "book"): SessionReply {
      const next = nextMissing(state.booking);
      state.pending = next;
      state.confirmed = false;
      const ask = question(next);
      return say(replyIntent, prefix ? `${prefix} ${ask}` : ask, progressSummary(next));
    }

    /** Re-read the booking and wait for a yes. */
    function askConfirm(prefix: string): SessionReply {
      state.pending = "confirm";
      state.confirmed = false;
      const ask = question("confirm");
      return say("book", prefix ? `${prefix} ${ask}` : ask, progressSummary("confirm"));
    }

    // 1. High risk short-circuits everything: refuse, alert, drop the booking.
    if (risk.level === "high") {
      const base = respondOnce(joined, options);
      state.booking = {};
      state.pending = null;
      state.confirmed = false;
      return {
        ...base,
        intent: "scam",
        confidence: detected.confidence,
        risk,
        pending: null,
        confirmed: false,
      };
    }

    const updates = readSlots(text);
    const bookingStarted = hasAnySlot(state.booking);

    // 2. Waiting for a yes. Emergencies skip this stage so they always alert.
    if (state.pending === "confirm" && intent !== "emergency") {
      if (applyUpdates(updates)) return askConfirm("Updated.");
      if (AFFIRM.test(text)) {
        state.pending = null;
        state.confirmed = true;
        const what = describeBooking(state.booking);
        return say(
          "book",
          `All booked: ${what}. The owner will confirm shortly.`,
          `Booking confirmed: ${what}.`
        );
      }
      if (NEGATE.test(text)) {
        return say(
          "book",
          "No problem. What should I change? You can tell me the service, the day, or your name.",
          progressSummary("confirm")
        );
      }
    }

    // 3. Correction after the booking was confirmed ("actually Friday").
    if (
      state.confirmed &&
      state.pending === null &&
      intent !== "emergency" &&
      CORRECTION.test(text) &&
      applyUpdates(updates)
    ) {
      return askConfirm("Updated.");
    }

    // 4. A slot is pending: accept a bare answer without booking keywords.
    const pending = state.pending;
    if (isSlot(pending) && intent !== "cancel" && intent !== "emergency") {
      const merged: SlotUpdates = { ...updates };
      if (
        pending === "name" &&
        merged.name === undefined &&
        merged.service === undefined &&
        merged.when === undefined &&
        intent === "unknown"
      ) {
        const name = bareName(text);
        if (name !== undefined) merged.name = name;
      }
      const filled = merged[pending] !== undefined;
      const anything = SLOT_ORDER.some((slot) => merged[slot] !== undefined);
      if (filled || (intent === "unknown" && anything)) {
        applyUpdates(merged);
        return advance("Got it.");
      }
    }

    // 5. Cancel acts on the current booking, or asks which one.
    if (intent === "cancel") {
      if (bookingStarted) {
        const what = describeBooking(state.booking);
        state.booking = {};
        state.pending = null;
        state.confirmed = false;
        return say(
          "cancel",
          `No problem. I've cancelled the booking (${what}) and I'll let the owner know.`,
          `Booking cancelled: ${what}.`
        );
      }
      return say(
        "cancel",
        "I don't have a booking on file for this call. Which appointment would you like to cancel?",
        "Caller wants to cancel. No booking on file, asked which one."
      );
    }

    // 6. Reschedule changes the time on the current booking, or asks which one.
    if (intent === "reschedule") {
      if (!bookingStarted) {
        return say(
          "reschedule",
          "I don't have a booking on file for this call. Which appointment would you like to move?",
          "Caller wants to reschedule. No booking on file, asked which one."
        );
      }
      if (updates.when !== undefined) {
        applyUpdates(updates);
      } else {
        delete state.booking.when;
      }
      return advance("Of course.", "reschedule");
    }

    // 7. Start or continue a booking. A bare service ("blocked drain") counts.
    if (intent === "book" || (intent === "unknown" && updates.service !== undefined)) {
      if (state.confirmed && !CORRECTION.test(text)) {
        state.booking = {};
      }
      const changed = applyUpdates(updates);
      return advance(changed ? "Got it." : bookingStarted ? "" : "Happy to help.");
    }

    // 8. A booking question is open but this turn did not answer it.
    if (intent === "unknown" && state.pending !== null) {
      return say(
        "book",
        `Sorry, I didn't catch that. ${question(state.pending)}`,
        progressSummary(state.pending)
      );
    }

    // 9. Quote, hours, emergency and unknown keep their one-shot replies.
    //    If a booking question is open, ask it again after the answer.
    const base = respondOnce(text, options);
    const nudge =
      state.pending !== null && base.intent !== "emergency" ? question(state.pending) : "";
    const out: SessionReply = {
      ...base,
      risk,
      reply: nudge ? `${base.reply} ${nudge}` : base.reply,
      pending: state.pending,
      confirmed: state.confirmed,
    };
    const booking = toBooking(state.booking);
    if (booking !== undefined) out.booking = booking;
    return out;
  }

  // --- One turn, guardian mode ----------------------------------------------

  function guardianTurn(joined: string, detected: DetectedIntent): SessionReply {
    // Same wording and thresholds as one-shot respond(), over the whole call.
    const base = respondOnce(joined, options);
    return {
      ...base,
      intent: base.intent === "scam" ? "scam" : detected.intent,
      confidence: detected.confidence,
      pending: null,
      confirmed: false,
    };
  }

  // --- Public API -------------------------------------------------------------

  function respond(text: string): SessionReply {
    const trimmed = typeof text === "string" ? text.trim() : "";
    if (trimmed) state.callerText.push(trimmed);

    const joined = state.callerText.join(" ");
    const risk = assessRisk(joined);
    const detected = detectIntent(trimmed);

    const reply =
      options.mode === "guardian"
        ? guardianTurn(joined, detected)
        : receptionistTurn(trimmed, joined, risk, detected);

    state.lastIntent = reply.intent;
    return reply;
  }

  function getState(): Readonly<SessionState> {
    return {
      ...state,
      callerText: [...state.callerText],
      booking: { ...state.booking },
    };
  }

  function reset(): void {
    state = fresh();
  }

  return { respond, getState, reset };
}
