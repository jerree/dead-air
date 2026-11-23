// ---------------------------------------------------------------------------
// Core types for the Dead Air engine.
// No runtime dependencies — this file is pure type declarations.
// ---------------------------------------------------------------------------

/** All intents the engine can detect or assign. */
export type Intent =
  | "book"
  | "reschedule"
  | "cancel"
  | "quote"
  | "hours"
  | "emergency"
  | "scam"
  | "unknown";

/** Three-band risk level. */
export type RiskLevel = "low" | "medium" | "high";

/** Output of the scam risk scorer. */
export interface RiskAssessment {
  level: RiskLevel;
  score: number;
  reasons: string[];
}

/** Extracted booking data — all fields beyond service are optional. */
export interface Booking {
  service: string;
  name?: string;
  when?: string;
}

/** The engine operates in one of two modes. */
export type EngineMode = "receptionist" | "guardian";

/** Full reply returned by respond(). */
export interface EngineReply {
  intent: Intent;
  confidence: number;
  reply: string;
  risk: RiskAssessment;
  booking?: Booking;
  alert?: string;
  summary: string;
}

/** Business profile used by receptionist mode. */
export interface BusinessProfile {
  name: string;
  services: string[];
  hours: string;
  alertTo: string;
}

/** Guardian profile used by guardian mode. */
export interface GuardianProfile {
  protectedName: string;
  alertTo: string;
}

/** Options passed to respond(). */
export interface RespondOptions {
  mode: EngineMode;
  business?: BusinessProfile;
  guardian?: GuardianProfile;
}
