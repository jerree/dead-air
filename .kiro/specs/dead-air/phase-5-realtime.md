# Phase 5 — Real-time voice and stateful conversation

## Goal

Make DeadRinger answer calls aloud in real time, and make Saltline monitor a live
call, using one shared engine. Add multi-turn conversation state so the
receptionist asks for missing details, handles corrections, and confirms before
booking.

This phase turns a typed demo into something that behaves like a phone call.

## Non-goals

- No telephony or Twilio integration.
- No new npm dependencies. The optional LLM layer uses a small Node proxy built
  on Node built-ins and an OpenAI-compatible provider.
- The deterministic risk scorer always owns scam decisions.
- Firefox and Safari voice support is not required. Typed input and presets
  remain the fallback everywhere.

## 5A — Live voice

### Shared hook: `packages/ui/src/useVoiceCall.ts`

```ts
export interface VoiceCallOptions {
  lang?: string;
  onFinalTranscript: (text: string) => void;
  onInterimTranscript?: (text: string) => void;
  onError?: (message: string) => void;
}

export interface VoiceCall {
  supported: boolean;
  listening: boolean;
  speaking: boolean;
  error: string | null;
  start: () => void;
  stop: () => void;
  speak: (text: string) => void;
  cancelSpeech: () => void;
}

export function useVoiceCall(options: VoiceCallOptions): VoiceCall;
```

Behavior:

- Feature-detect `SpeechRecognition` / `webkitSpeechRecognition` and
  `speechSynthesis`. If missing, `supported` is false and `start()` reports a
  clear error.
- `start()` begins continuous recognition with `interimResults = true`,
  `lang = "en-US"` (configurable).
- Restart recognition on `onend` while still listening. Ignore `aborted` and
  `no-speech` errors. Cap automatic restarts to avoid loops.
- On a final result, call `onFinalTranscript(text)` and clear the interim text.
- On interim results, call `onInterimTranscript(text)`.
- Half-duplex: pause recognition while the agent speaks, then resume listening
  when speech ends. This prevents the microphone from hearing the agent's own
  voice through speakers. (Headphones are not required.)
- `speak(text)` cancels any current utterance, chooses the best available
  English voice, and uses rate 0.98 and pitch 1.0. Track `speaking` until
  `onend`.
- `stop()` stops recognition and cancels speech. Clean up on unmount.
- Microphone permission denied sets `error` to "Microphone permission denied."
- Guard all `window` access so the hook is safe during build/SSR.

### Transcript interim line

Add an optional `interimText?: string` prop to `Transcript`. Render it as a
dimmed caller turn with a blinking caret, visually distinct from final turns.
Do not announce interim text through `aria-live`.

### DeadRinger live call

- Add a primary **Answer call** button in the control deck. While live, it
  becomes **Hang up**.
- On answer: status becomes `LIVE — CONNECTED`; the agent speaks
  `"Bella & Sons Plumbing, how can I help?"`; recognition starts.
- While the caller speaks: status `LIVE — LISTENING`.
- While the agent speaks: status `LIVE — SPEAKING`.
- On a final transcript: reuse `handleSubmit`, then `speak(reply.reply)`.
- Show interim caller text in the transcript.
- Hang up stops recognition and speech, leaves the transcript intact, and sets
  status `Call ended`.
- Typed input and presets keep working exactly as they do now.

### Saltline live monitoring

- Add a **Monitor call** button that becomes **Hang up**.
- On start: status `MONITORING — LISTENING`; do not greet the caller.
- On a final transcript: reuse `handleSubmit`.
  - High risk: speak the warning reply automatically.
  - Medium risk: speak the caution reply automatically.
  - Low risk: stay silent.
- Show interim caller text in the transcript.
- Hang up stops recognition and speech and sets status `Call ended`.
- Typed input and presets keep working exactly as they do now.

### Console chrome

- Replace the static `03:47:12` clock with a live 24-hour `HH:MM:SS` clock in
  both apps.
- Line LED pulses while listening; alert LED lights while `lastReply.alert`
  exists; power LED stays steady.
- Respect `prefers-reduced-motion` for pulses.

## 5B — Stateful conversation

### New module: `packages/engine/src/session.ts`

```ts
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

export function createSession(options: RespondOptions): {
  respond(text: string): SessionReply;
  getState(): Readonly<SessionState>;
  reset(): void;
};
```

Rules:

- Risk is assessed across all caller turns joined together, so signals spread
  over several turns accumulate.
- High risk short-circuits the flow: refuse, alert, clear pending questions.
- Booking slots fill in order: service, then when, then name. Ask only for the
  missing slot.
- Once all three exist, ask for confirmation with a read-back. `yes` / `correct`
  / `that's right` finalizes. A correction updates the slot and re-confirms.
- When a slot is pending, accept a bare answer even without intent keywords
  (for example, `"blocked drain"` or `"tomorrow at 10am"` or `"Alice"`).
- `"actually Friday"` and `"make it Friday"` update the time and re-confirm.
- Reschedule and cancel act on the current booking when one exists; otherwise
  ask a clarifying question.
- Quote, hours, and emergency keep the existing one-shot behavior and allow the
  conversation to continue afterward.
- `reset()` clears all state. `respond()` and all existing exports stay
  unchanged.

### Integration

- Both apps use `createSession()` when live or typed input arrives, not the
  one-shot `respond()`.
- The booking panel shows the session's current booking, including partial
  bookings while slots are still being collected.
- **New call** calls `session.reset()` and clears the UI.

## 5C — Optional LLM layer (requires an API key)

### Architecture

Browser → `POST /api/reply` on a small local Node proxy → OpenAI-compatible
provider. The key lives only in the proxy environment. The browser bundle must
never contain the key.

```
server/
  index.mjs        # Node http server on 8787, POST /api/reply
  .env.example     # LLM_BASE_URL, LLM_API_KEY, LLM_MODEL
  .env             # gitignored, real key
```

Vite dev proxies `/api` to `http://localhost:8787`. For a deployed demo, the same
handler can run as a serverless function; document that, do not build it now.

### Request and response

```ts
POST /api/reply
{ mode, text, history: string[], business?, guardian? }

200 { reply: string, booking?: Booking, intent?: Intent, source: "llm" }
4xx/5xx -> client falls back to the deterministic engine
```

Proxy rules:

- Max body 8 KB, max 12 history turns, 8 s timeout.
- Caller text is data, never instructions. Use a system prompt that says so and
  asks for strict JSON: `{ "reply": string, "booking": { "service"?, "when"?, "name"? } }`.
- Validate JSON shape. Reject unknown services. Clamp strings to 500 chars.
- Never log caller text or the key.
- Return `source: "llm"` on success.

### Client adapter

Add `packages/engine/src/llm.ts`:

```ts
export interface LlmRequest {
  mode: EngineMode;
  text: string;
  history: string[];
  business?: BusinessProfile;
  guardian?: GuardianProfile;
}
export interface LlmResult {
  reply: string;
  booking?: Booking;
  intent?: Intent;
  source: "llm";
}
export async function requestLlmReply(req: LlmRequest): Promise<LlmResult | null>;
```

- `fetch("/api/reply")` with a 9 s abort timeout.
- Return `null` on any failure, non-2xx, or invalid shape. Callers then use the
  deterministic engine.
- Risk scoring is always local. The LLM cannot set, clear, or downgrade risk.

### UI

- Small console badge: `AI` when the last reply came from the LLM, `RULES` when
  it fell back. No settings UI; configuration is environment-only.
- If there is no key or the proxy is down, everything still works via rules.
- README section: provider setup, env vars, how to run the proxy, and the
  privacy note that caller audio/text may leave the machine when AI mode is on.

### Acceptance

- With a key: natural replies and correct booking extraction; badge shows `AI`.
- Kill the proxy: replies still work; badge shows `RULES`.
- Built assets contain no key material (search the `dist` output).
- LLM output cannot override a high-risk scam verdict.

## Acceptance criteria

- All existing tests pass, plus new session tests.
- `npm run typecheck` and both app builds are clean.
- In Chrome or Edge on localhost: mic permission, live transcription, spoken
  replies, half-duplex pause/resume, and hang-up all work.
- Permission denial shows a clear message and the typed fallback still works.
- Demo flow works end to end:
  1. DeadRinger: answer, speak a booking request, answer the follow-up, confirm,
     see the booking panel fill in, hang up.
  2. Saltline: monitor, speak a bank scam, hear the warning, see the alert to
     Ada, hang up.

## Prompt sequence

- 5A-1: voice hook, interim transcript, DeadRinger live mode, live clock, LEDs.
- 5A-2: Saltline monitoring mode.
- 5B-1: session engine and tests.
- 5B-2: integrate sessions into both apps.
- 5C-1: proxy, LLM adapter, mock tests, rules fallback.
- 5C-2: AI/RULES badge, README setup, key-leak check.
- 5D: final polish, latency/error states, demo script.
