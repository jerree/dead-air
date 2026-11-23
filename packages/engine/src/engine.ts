import { assessRisk } from "./scam.js";
import { detectIntent } from "./intent.js";
import { extractBooking } from "./booking.js";
import type {
  EngineReply,
  RespondOptions,
  Intent,
  BusinessProfile,
  GuardianProfile,
} from "./types.js";

// ---------------------------------------------------------------------------
// respond() — the single public entry point for the Dead Air engine.
//
// Decision (from spec): detectIntent() never returns 'scam'.
// respond() overrides intent to 'scam' when risk.level === 'high', in both modes.
// ---------------------------------------------------------------------------

function receptionistReply(
  text: string,
  intent: Intent,
  confidence: number,
  business: BusinessProfile
): EngineReply {
  const risk = assessRisk(text);
  const effectiveIntent: Intent = risk.level === "high" ? "scam" : intent;

  // High-risk: refuse and alert owner.
  if (effectiveIntent === "scam") {
    return {
      intent: "scam",
      confidence,
      reply:
        "I'm sorry, I can't help with that. This call has been flagged and the owner has been notified.",
      risk,
      alert: `High-risk call flagged for ${business.alertTo}. Signals: ${risk.reasons.join(", ")}.`,
      summary: "High-risk call refused and flagged to the owner.",
    };
  }

  if (effectiveIntent === "emergency") {
    return {
      intent: "emergency",
      confidence,
      reply:
        "This sounds like an emergency. I'm alerting the owner right now — please stay on the line.",
      risk,
      alert: `Emergency call received. Caller said: "${text.slice(0, 120)}"`,
      summary: "Emergency call flagged and owner alerted immediately.",
    };
  }

  if (effectiveIntent === "book") {
    const booking = extractBooking(text, business.services);
    if (booking) {
      const when = booking.when ? ` for ${booking.when}` : "";
      const name = booking.name ? ` for ${booking.name}` : "";
      return {
        intent: "book",
        confidence,
        reply: `I've noted a booking for ${booking.service}${when}${name}. The owner will confirm shortly.`,
        risk,
        booking,
        summary: `Booking request: ${booking.service}${when}${name}.`,
      };
    }
    return {
      intent: "book",
      confidence,
      reply:
        "I'd be happy to book a job. Could you tell me what service you need and when suits you?",
      risk,
      summary: "Caller wants to book — service or time not yet clear.",
    };
  }

  if (effectiveIntent === "reschedule") {
    return {
      intent: "reschedule",
      confidence,
      reply:
        "I'll pass that reschedule request on to the owner. They'll be in touch to confirm a new time.",
      risk,
      summary: "Caller wants to reschedule an existing appointment.",
    };
  }

  if (effectiveIntent === "cancel") {
    return {
      intent: "cancel",
      confidence,
      reply: "No problem — I'll let the owner know you've cancelled.",
      risk,
      summary: "Caller cancelled their appointment.",
    };
  }

  if (effectiveIntent === "quote") {
    return {
      intent: "quote",
      confidence,
      reply:
        "For a quote, I'll need to pass your details to the owner. They'll call you back as soon as possible.",
      risk,
      alert: `Quote request forwarded to ${business.alertTo}. Caller said: "${text.slice(0, 120)}"`,
      summary: "Caller requested a quote — forwarded to the owner.",
    };
  }

  if (effectiveIntent === "hours") {
    return {
      intent: "hours",
      confidence,
      reply: `${business.name} is open ${business.hours}.`,
      risk,
      summary: "Caller asked about business hours.",
    };
  }

  // unknown
  return {
    intent: "unknown",
    confidence,
    reply:
      "Thanks for calling. I didn't quite catch that — could you tell me how I can help?",
    risk,
    summary: "Intent unclear — caller asked to repeat.",
  };
}

function guardianReply(
  text: string,
  intent: Intent,
  confidence: number,
  guardian: GuardianProfile
): EngineReply {
  const risk = assessRisk(text);
  const effectiveIntent: Intent = risk.level === "high" ? "scam" : intent;

  if (effectiveIntent === "scam") {
    return {
      intent: "scam",
      confidence,
      reply: `${guardian.protectedName}, this call has warning signs of a scam. Please hang up. ${guardian.alertTo} has been notified.`,
      risk,
      alert: `Warning for ${guardian.alertTo}: ${guardian.protectedName} received a high-risk call. Signals: ${risk.reasons.join(", ")}.`,
      summary: `High-risk call detected. ${guardian.alertTo} alerted.`,
    };
  }

  if (risk.level === "medium") {
    return {
      intent: effectiveIntent,
      confidence,
      reply: `${guardian.protectedName}, something about this call seems a little off. It might be worth checking with ${guardian.alertTo} before you do anything.`,
      risk,
      alert: `Caution for ${guardian.alertTo}: ${guardian.protectedName} had a medium-risk call.`,
      summary: `Medium-risk call — caution issued and ${guardian.alertTo} logged.`,
    };
  }

  // low risk
  return {
    intent: effectiveIntent,
    confidence,
    reply: `That call seems fine, ${guardian.protectedName}. Nothing to worry about.`,
    risk,
    summary: "Low-risk call — no action needed.",
  };
}

export function respond(text: string, options: RespondOptions): EngineReply {
  const { intent, confidence } = detectIntent(text);

  if (options.mode === "receptionist") {
    if (!options.business) {
      throw new Error("respond(): business profile is required in receptionist mode");
    }
    return receptionistReply(text, intent, confidence, options.business);
  }

  if (!options.guardian) {
    throw new Error("respond(): guardian profile is required in guardian mode");
  }
  return guardianReply(text, intent, confidence, options.guardian);
}
