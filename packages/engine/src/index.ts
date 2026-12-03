// ---------------------------------------------------------------------------
// @dead-air/engine — public API
// ---------------------------------------------------------------------------

export { assessRisk } from "./scam.js";
export { detectIntent } from "./intent.js";
export { extractBooking } from "./booking.js";
export { respond } from "./engine.js";
export { requestLlmReply, polishReply, llmAllowed } from "./llm.js";
export type {
  LlmRequest,
  LlmResult,
  PolishInput,
  PolishResult,
} from "./llm.js";
export { createSession } from "./session.js";
export type { Session, SessionState, SessionReply } from "./session.js";

export type {
  Intent,
  RiskLevel,
  RiskAssessment,
  Booking,
  EngineMode,
  EngineReply,
  BusinessProfile,
  GuardianProfile,
  RespondOptions,
} from "./types.js";

// ---------------------------------------------------------------------------
// Built-in profiles (R4 / R5 decision)
// ---------------------------------------------------------------------------

import type { BusinessProfile, GuardianProfile } from "./types.js";

export const DEFAULT_BUSINESS: BusinessProfile = {
  name: "Bella & Sons Plumbing",
  services: ["Leaking tap", "Blocked drain", "Hot water", "Emergency call-out"],
  hours: "Mon–Fri 7am–6pm, Sat 8am–2pm",
  alertTo: "the owner",
};

export const DEFAULT_GUARD: GuardianProfile = {
  protectedName: "Grace",
  alertTo: "Ada (daughter)",
};
