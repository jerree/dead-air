import type {
  Booking,
  BusinessProfile,
  EngineMode,
  EngineReply,
  GuardianProfile,
  Intent,
} from "./types.js";

// ---------------------------------------------------------------------------
// Optional LLM reply polish.
//
// This is the only engine module that touches the network, and nothing in
// respond() or createSession() imports it. The deterministic engine stays the
// source of truth for risk, booking state, intent, alerts, and summaries.
// The LLM may only rewrite the reply text.
//
// Everything here fails closed: any problem returns null / "rules" and the
// caller keeps the deterministic reply. Nothing in this file throws.
// ---------------------------------------------------------------------------

export interface LlmRequest {
  mode: EngineMode;
  text: string;
  history: string[];
  business?: BusinessProfile;
  guardian?: GuardianProfile;
  deterministicReply: string;
}

export interface LlmResult {
  reply: string;
  booking?: Booking;
  intent?: Intent;
  source: "llm";
}

const ENDPOINT = "/api/reply";
const CLIENT_TIMEOUT_MS = 9000;
const MAX_REPLY_CHARS = 500;

const INTENTS: readonly Intent[] = [
  "book",
  "reschedule",
  "cancel",
  "quote",
  "hours",
  "emergency",
  "scam",
  "unknown",
];

// --- Minimal runtime typing (the engine has no DOM or Node lib) --------------

interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

interface AbortControllerLike {
  readonly signal: unknown;
  abort(): void;
}

interface RuntimeLike {
  fetch?: (
    url: string,
    init: {
      method: string;
      headers: Record<string, string>;
      body: string;
      signal: unknown;
    }
  ) => Promise<FetchResponseLike>;
  AbortController?: new () => AbortControllerLike;
  setTimeout?: (handler: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIntent(value: unknown): value is Intent {
  return typeof value === "string" && (INTENTS as readonly string[]).includes(value);
}

/** Validate the proxy's JSON. Returns null for anything unexpected. */
function parseResult(data: unknown): LlmResult | null {
  if (!isRecord(data)) return null;
  if (data.source !== "llm") return null;
  if (typeof data.reply !== "string") return null;

  const reply = data.reply.trim().slice(0, MAX_REPLY_CHARS);
  if (reply.length === 0) return null;

  const result: LlmResult = { reply, source: "llm" };

  if (data.booking !== undefined) {
    const b = data.booking;
    if (!isRecord(b) || typeof b.service !== "string") return null;
    if (b.when !== undefined && typeof b.when !== "string") return null;
    if (b.name !== undefined && typeof b.name !== "string") return null;
    const booking: Booking = { service: b.service };
    if (typeof b.when === "string") booking.when = b.when;
    if (typeof b.name === "string") booking.name = b.name;
    result.booking = booking;
  }

  if (data.intent !== undefined) {
    if (!isIntent(data.intent)) return null;
    result.intent = data.intent;
  }

  return result;
}

/**
 * Ask the local proxy for a more natural version of the deterministic reply.
 * Resolves to null on any failure: no proxy, non-2xx, timeout, bad JSON, or an
 * unexpected shape. Never throws.
 */
export async function requestLlmReply(req: LlmRequest): Promise<LlmResult | null> {
  const rt = globalThis as unknown as RuntimeLike;
  let timer: unknown;

  try {
    if (
      typeof rt.fetch !== "function" ||
      typeof rt.AbortController !== "function" ||
      typeof rt.setTimeout !== "function"
    ) {
      return null;
    }

    const controller = new rt.AbortController();
    timer = rt.setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);

    const response = await rt.fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
      signal: controller.signal,
    });

    if (!response.ok) return null;
    return parseResult(await response.json());
  } catch {
    return null;
  } finally {
    if (timer !== undefined && typeof rt.clearTimeout === "function") {
      rt.clearTimeout(timer);
    }
  }
}

// ---------------------------------------------------------------------------
// Gating and integrity checks (shared by both apps)
// ---------------------------------------------------------------------------

/**
 * May the LLM touch this reply at all? No for high risk, emergencies, and,
 * in guardian mode, anything above low risk. Those replies stay deterministic.
 */
export function llmAllowed(
  reply: Pick<EngineReply, "intent" | "risk">,
  mode: EngineMode
): boolean {
  if (reply.risk.level === "high") return false;
  if (reply.intent === "emergency" || reply.intent === "scam") return false;
  if (mode === "guardian" && reply.risk.level !== "low") return false;
  return true;
}

/**
 * Words that say a booking is done. A rewrite may only use them if the
 * deterministic reply already did; until the caller agrees, the engine has not
 * booked anything. Matched on normalized text, so "locked-in" counts too.
 */
const CONFIRM_WORDS = /\b(confirmed|booked|scheduled|reserved|set up|locked in)\b/;
const RISK_WORDS = /\b(scam|scammer|fraud|phishing|suspicious)\b/i;

/**
 * Fold text for comparison: compatibility forms (NFKC), lower case, and every
 * run of non-letters/non-digits (spaces, punctuation, and all Unicode hyphens
 * and dashes, including the non-breaking hyphen) becomes one space. So
 * "blocked‑drain", "Blocked-drain", and "blocked drain" all compare equal.
 */
function normalizeForCompare(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/**
 * Does the rewritten reply still agree with the deterministic one? Rejects
 * replies that drop booking details, claim a booking is done when the engine
 * did not, or comment on scam risk. Fails closed: any doubt keeps the rules text.
 */
function preservesFacts(reply: EngineReply, candidate: string): boolean {
  const original = normalizeForCompare(reply.reply);
  const rewritten = normalizeForCompare(candidate);

  const details = [reply.booking?.service, reply.booking?.when, reply.booking?.name];
  for (const detail of details) {
    if (detail === undefined) continue;
    const needle = normalizeForCompare(detail);
    if (needle === "") continue;
    if (original.includes(needle) && !rewritten.includes(needle)) return false;
  }

  if (CONFIRM_WORDS.test(rewritten) && !CONFIRM_WORDS.test(original)) return false;
  if (RISK_WORDS.test(candidate) && !RISK_WORDS.test(reply.reply)) return false;
  return true;
}

export interface PolishInput {
  mode: EngineMode;
  /** The caller's current line. */
  text: string;
  /** Earlier lines of the call, oldest first. */
  history: string[];
  business?: BusinessProfile;
  guardian?: GuardianProfile;
  /** The deterministic reply for this turn. Its fields are never changed. */
  reply: EngineReply;
}

export interface PolishResult {
  /** Text to show and speak. */
  reply: string;
  /** "llm" only when a validated LLM rewrite is being used. */
  source: "llm" | "rules";
}

/**
 * Return the text to show for a deterministic reply: an LLM rewrite when it is
 * allowed and valid, otherwise the deterministic text. Only text is returned;
 * risk, booking, intent, alert, summary, pending, and confirmed are untouched.
 */
export async function polishReply(input: PolishInput): Promise<PolishResult> {
  const rules: PolishResult = { reply: input.reply.reply, source: "rules" };

  if (!llmAllowed(input.reply, input.mode)) return rules;

  const request: LlmRequest = {
    mode: input.mode,
    text: input.text,
    history: input.history.slice(-12),
    deterministicReply: input.reply.reply,
  };
  if (input.business !== undefined) request.business = input.business;
  if (input.guardian !== undefined) request.guardian = input.guardian;

  const result = await requestLlmReply(request);
  if (result === null) return rules;
  if (!preservesFacts(input.reply, result.reply)) return rules;

  return { reply: result.reply, source: "llm" };
}
