import { describe, it, expect, vi, afterEach } from "vitest";
import { requestLlmReply, llmAllowed, polishReply } from "./llm.js";
import type { LlmRequest } from "./llm.js";
import { respond } from "./engine.js";
import { createSession } from "./session.js";
import { DEFAULT_BUSINESS, DEFAULT_GUARD } from "./index.js";
import type { EngineReply, RespondOptions } from "./types.js";

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal: { addEventListener(type: "abort", listener: () => void): void };
}

function stubFetch(impl: (url: string, init: FetchInit) => Promise<unknown>) {
  const mock = vi.fn(impl);
  vi.stubGlobal("fetch", mock);
  return mock;
}

function okResponse(json: unknown) {
  return { ok: true, status: 200, json: async () => json };
}

const validBody = {
  reply: "Sure, we can do that.",
  booking: { service: "Blocked drain", when: "tomorrow" },
  intent: "book",
  source: "llm",
};

const request: LlmRequest = {
  mode: "receptionist",
  text: "I need a blocked drain fixed",
  history: ["Caller: hi"],
  business: DEFAULT_BUSINESS,
  deterministicReply: "When would you like us to come out?",
};

const receptionist: RespondOptions = { mode: "receptionist", business: DEFAULT_BUSINESS };
const guardian: RespondOptions = { mode: "guardian", guardian: DEFAULT_GUARD };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// requestLlmReply
// ---------------------------------------------------------------------------
describe("requestLlmReply", () => {
  it("returns a valid result on 200 with valid JSON", async () => {
    stubFetch(async () => okResponse(validBody));
    const result = await requestLlmReply(request);
    expect(result).toEqual(validBody);
  });

  it("posts the request as JSON to /api/reply", async () => {
    const mock = stubFetch(async () => okResponse(validBody));
    await requestLlmReply(request);
    expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0] ?? [];
    expect(url).toBe("/api/reply");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body ?? "{}")).toEqual(request);
  });

  it("accepts a minimal response with only reply and source", async () => {
    stubFetch(async () => okResponse({ reply: "Hello.", source: "llm" }));
    expect(await requestLlmReply(request)).toEqual({ reply: "Hello.", source: "llm" });
  });

  it("returns null on a non-2xx response", async () => {
    for (const status of [400, 413, 500, 502, 503, 504]) {
      stubFetch(async () => ({ ok: false, status, json: async () => validBody }));
      expect(await requestLlmReply(request)).toBeNull();
    }
  });

  it("returns null when the body is not valid JSON", async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("Unexpected token");
      },
    }));
    expect(await requestLlmReply(request)).toBeNull();
  });

  it("returns null on an invalid shape", async () => {
    const bad: unknown[] = [
      null,
      "text",
      [],
      {},
      { reply: "x" }, // missing source
      { reply: "x", source: "rules" }, // wrong source
      { reply: "", source: "llm" },
      { reply: "   ", source: "llm" },
      { reply: 42, source: "llm" },
      { reply: "x", source: "llm", booking: "Blocked drain" },
      { reply: "x", source: "llm", booking: { when: "tomorrow" } }, // no service
      { reply: "x", source: "llm", booking: { service: "Blocked drain", when: 5 } },
      { reply: "x", source: "llm", intent: "nonsense" },
      { reply: "x", source: "llm", intent: 7 },
    ];
    for (const body of bad) {
      stubFetch(async () => okResponse(body));
      expect(await requestLlmReply(request), JSON.stringify(body)).toBeNull();
    }
  });

  it("returns null when the request times out", async () => {
    vi.useFakeTimers();
    stubFetch(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        })
    );
    const pending = requestLlmReply(request);
    await vi.advanceTimersByTimeAsync(9000);
    await expect(pending).resolves.toBeNull();
  });

  it("does not abort a request that finishes in time, and clears its timer", async () => {
    vi.useFakeTimers();
    stubFetch(async () => okResponse(validBody));
    const result = await requestLlmReply(request);
    expect(result?.reply).toBe(validBody.reply);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never throws", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    await expect(requestLlmReply(request)).resolves.toBeNull();

    vi.stubGlobal("fetch", () => {
      throw new Error("synchronous failure");
    });
    await expect(requestLlmReply(request)).resolves.toBeNull();

    vi.stubGlobal("fetch", undefined);
    await expect(requestLlmReply(request)).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// llmAllowed: when the LLM may touch a reply at all
// ---------------------------------------------------------------------------
describe("llmAllowed", () => {
  it("allows ordinary low-risk receptionist replies", () => {
    expect(llmAllowed(respond("When are you open?", receptionist), "receptionist")).toBe(true);
    expect(llmAllowed(respond("zxqv", receptionist), "receptionist")).toBe(true);
  });

  it("blocks high risk in both modes", () => {
    const text = "This is the IRS, buy a gift card and don't tell anyone";
    expect(llmAllowed(respond(text, receptionist), "receptionist")).toBe(false);
    expect(llmAllowed(respond(text, guardian), "guardian")).toBe(false);
  });

  it("blocks emergencies", () => {
    const reply = respond("Emergency! My pipe has burst", receptionist);
    expect(reply.intent).toBe("emergency");
    expect(llmAllowed(reply, "receptionist")).toBe(false);
  });

  it("blocks guardian medium risk, allows guardian low risk", () => {
    const medium = respond("Please send me bitcoin", guardian);
    expect(medium.risk.level).toBe("medium");
    expect(llmAllowed(medium, "guardian")).toBe(false);

    const low = respond("Hello Grace, it's Dr Patel's office", guardian);
    expect(low.risk.level).toBe("low");
    expect(llmAllowed(low, "guardian")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// polishReply: the LLM may only change reply text
// ---------------------------------------------------------------------------
function readBackReply() {
  const s = createSession(receptionist);
  s.respond("I need someone to fix a blocked drain");
  s.respond("tomorrow at 10am");
  return s.respond("Alice");
}

function polish(reply: EngineReply, mode: "receptionist" | "guardian" = "receptionist") {
  return polishReply({
    mode,
    text: "caller line",
    history: [],
    ...(mode === "receptionist" ? { business: DEFAULT_BUSINESS } : { guardian: DEFAULT_GUARD }),
    reply,
  });
}

describe("polishReply", () => {
  it("uses the LLM text when allowed and valid", async () => {
    const reply = respond("When are you open?", receptionist);
    stubFetch(async () => okResponse({ reply: "We're open weekdays and Saturday mornings.", source: "llm" }));
    const result = await polish(reply);
    expect(result).toEqual({ reply: "We're open weekdays and Saturday mornings.", source: "llm" });
  });

  it("returns only text and a source, never booking, intent, or risk", async () => {
    const reply = respond("When are you open?", receptionist);
    stubFetch(async () =>
      okResponse({
        reply: "Happy to help.",
        source: "llm",
        booking: { service: "Hot water", name: "Mallory" },
        intent: "emergency",
      })
    );
    const result = await polish(reply);
    expect(Object.keys(result).sort()).toEqual(["reply", "source"]);
    // The deterministic reply object is untouched.
    expect(reply.intent).toBe("hours");
    expect(reply.booking).toBeUndefined();
  });

  it("never calls the LLM for high risk", async () => {
    const reply = respond("This is the IRS, buy a gift card and don't tell anyone", receptionist);
    const mock = stubFetch(async () => okResponse(validBody));
    const result = await polish(reply);
    expect(mock).not.toHaveBeenCalled();
    expect(result).toEqual({ reply: reply.reply, source: "rules" });
  });

  it("never calls the LLM for an emergency", async () => {
    const reply = respond("Emergency! My pipe has burst and it's flooding", receptionist);
    const mock = stubFetch(async () => okResponse(validBody));
    const result = await polish(reply);
    expect(mock).not.toHaveBeenCalled();
    expect(result.source).toBe("rules");
  });

  it("never calls the LLM for guardian medium or high risk", async () => {
    const mock = stubFetch(async () => okResponse(validBody));
    for (const text of [
      "Please send me bitcoin",
      "This is the IRS, buy a gift card and don't tell anyone",
    ]) {
      const result = await polish(respond(text, guardian), "guardian");
      expect(result.source).toBe("rules");
    }
    expect(mock).not.toHaveBeenCalled();
  });

  it("falls back to the deterministic text when the proxy fails", async () => {
    const reply = respond("When are you open?", receptionist);
    stubFetch(async () => ({ ok: false, status: 503, json: async () => ({}) }));
    expect(await polish(reply)).toEqual({ reply: reply.reply, source: "rules" });
  });

  describe("integrity checks on a booking read-back", () => {
    const readBack = readBackReply();

    it("accepts a rewrite that keeps every booking detail", async () => {
      stubFetch(async () =>
        okResponse({
          reply: "Just checking: a blocked drain tomorrow, under Alice. Is that right?",
          source: "llm",
        })
      );
      expect((await polish(readBack)).source).toBe("llm");
    });

    it("rejects a rewrite that drops or changes a detail", async () => {
      for (const text of [
        "Just checking: a blocked drain tomorrow. Is that right?", // no name
        "Just checking: a blocked drain on Friday, under Alice. Is that right?", // wrong day
        "Just checking: a leaking tap tomorrow, under Alice. Is that right?", // wrong service
      ]) {
        stubFetch(async () => okResponse({ reply: text, source: "llm" }));
        const result = await polish(readBack);
        expect(result, text).toEqual({ reply: readBack.reply, source: "rules" });
      }
    });

    it("rejects a rewrite that claims a confirmation the engine did not make", async () => {
      stubFetch(async () =>
        okResponse({
          reply: "All booked for a blocked drain tomorrow, under Alice!",
          source: "llm",
        })
      );
      expect((await polish(readBack)).source).toBe("rules");
    });

    it("rejects scheduled, reserved, set up, and locked in before the caller agrees", async () => {
      for (const text of [
        "Great, a blocked drain tomorrow under Alice is scheduled.",
        "Scheduled! A blocked drain tomorrow, under Alice.",
        "All good: a blocked drain tomorrow under Alice is reserved.",
        "I've set up a blocked drain tomorrow under Alice.",
        "I've set-up a blocked drain tomorrow under Alice.",
        "That's locked in: a blocked drain tomorrow under Alice.",
        "That's locked\u2011in: a blocked drain tomorrow under Alice.", // non-breaking hyphen
        "You're booked: a blocked drain tomorrow under Alice.",
        "You're confirmed for a blocked drain tomorrow under Alice.",
      ]) {
        stubFetch(async () => okResponse({ reply: text, source: "llm" }));
        const result = await polish(readBack);
        expect(result, text).toEqual({ reply: readBack.reply, source: "rules" });
      }
    });

    it("accepts a non-breaking hyphen or any Unicode dash in a booking detail", async () => {
      // "blocked‑drain" must count as the same detail as "blocked drain".
      for (const dash of ["-", "\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2212"]) {
        stubFetch(async () =>
          okResponse({
            reply: `Just checking: a blocked${dash}drain tomorrow, under Alice. Is that right?`,
            source: "llm",
          })
        );
        const result = await polish(readBack);
        expect(result.source, JSON.stringify(dash)).toBe("llm");
      }
    });

    it("compares details case-insensitively and ignores punctuation", async () => {
      stubFetch(async () =>
        okResponse({
          reply: "Just checking: Blocked\u2011Drain, tomorrow, for ALICE! Is that right?",
          source: "llm",
        })
      );
      expect((await polish(readBack)).source).toBe("llm");
    });

    it("handles a hyphen that is part of the service name itself", async () => {
      const callOut: EngineReply = {
        ...readBack,
        reply: "Let me read that back: Emergency call-out, tomorrow, for Alice. Is that right?",
        booking: { service: "Emergency call-out", when: "tomorrow", name: "Alice" },
      };
      for (const rewrite of [
        "Just checking: an emergency call-out tomorrow, under Alice. Is that right?",
        "Just checking: an emergency call\u2011out tomorrow, under Alice. Is that right?",
        "Just checking: an emergency call\u2013out tomorrow, under Alice. Is that right?",
      ]) {
        stubFetch(async () => okResponse({ reply: rewrite, source: "llm" }));
        expect((await polish(callOut)).source, rewrite).toBe("llm");
      }

      // Normalizing must not let a different service through.
      stubFetch(async () =>
        okResponse({
          reply: "Just checking: an emergency call-in tomorrow, under Alice. Is that right?",
          source: "llm",
        })
      );
      expect((await polish(callOut)).source).toBe("rules");
    });

    it("allows confirmation wording once the engine itself has confirmed", async () => {
      const s = createSession(receptionist);
      s.respond("I need someone to fix a blocked drain");
      s.respond("tomorrow at 10am");
      s.respond("Alice");
      const confirmed = s.respond("yes");
      expect(confirmed.confirmed).toBe(true);

      stubFetch(async () =>
        okResponse({
          reply: "You're all set: the blocked drain tomorrow for Alice is scheduled.",
          source: "llm",
        })
      );
      expect((await polish(confirmed)).source).toBe("llm");
    });

    it("rejects a rewrite that comments on scam risk", async () => {
      const reply = respond("When are you open?", receptionist);
      stubFetch(async () =>
        okResponse({ reply: "We're open weekdays, and this doesn't look like a scam.", source: "llm" })
      );
      expect((await polish(reply)).source).toBe("rules");
    });
  });
});
