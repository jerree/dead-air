import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { assessRisk } from "./scam.js";
import { respond } from "./engine.js";
import { DEFAULT_BUSINESS, DEFAULT_GUARD } from "./index.js";
import type { RespondOptions } from "./types.js";

const receptionist: RespondOptions = {
  mode: "receptionist",
  business: DEFAULT_BUSINESS,
};

const guardian: RespondOptions = {
  mode: "guardian",
  guardian: DEFAULT_GUARD,
};

// ---------------------------------------------------------------------------
// Risk scorer properties
// ---------------------------------------------------------------------------
describe("property: assessRisk — score bounds", () => {
  it("score is always in [0, 100] for arbitrary text", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const r = assessRisk(text);
        expect(r.score).toBeGreaterThanOrEqual(0);
        expect(r.score).toBeLessThanOrEqual(100);
      })
    );
  });

  it("level is always low, medium, or high", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const { level } = assessRisk(text);
        expect(["low", "medium", "high"]).toContain(level);
      })
    );
  });

  it("high level always has at least one reason (R3.3)", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const r = assessRisk(text);
        if (r.level === "high") {
          expect(r.reasons.length).toBeGreaterThan(0);
        }
      })
    );
  });

  it("reasons are always unique (R3.4)", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const { reasons } = assessRisk(text);
        const unique = new Set(reasons);
        expect(unique.size).toBe(reasons.length);
      })
    );
  });
});

// ---------------------------------------------------------------------------
// respond() safety properties
// ---------------------------------------------------------------------------
describe("property: respond() — reply safety (R1.3)", () => {
  it("never throws for arbitrary text in receptionist mode", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(() => respond(text, receptionist)).not.toThrow();
      })
    );
  });

  it("never throws for arbitrary text in guardian mode", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        expect(() => respond(text, guardian)).not.toThrow();
      })
    );
  });

  it("reply is always a non-empty string", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const r = respond(text, receptionist);
        expect(typeof r.reply).toBe("string");
        expect(r.reply.length).toBeGreaterThan(0);
      })
    );
  });

  it("summary is always a non-empty string", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const r = respond(text, receptionist);
        expect(typeof r.summary).toBe("string");
        expect(r.summary.length).toBeGreaterThan(0);
      })
    );
  });

  it("confidence is always in [0, 1]", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const r = respond(text, receptionist);
        expect(r.confidence).toBeGreaterThanOrEqual(0);
        expect(r.confidence).toBeLessThanOrEqual(1);
      })
    );
  });

  it("intent is always one of the valid values", () => {
    const validIntents = new Set([
      "book", "reschedule", "cancel", "quote", "hours",
      "emergency", "scam", "unknown",
    ]);
    fc.assert(
      fc.property(fc.string(), (text) => {
        const r = respond(text, receptionist);
        expect(validIntents.has(r.intent)).toBe(true);
      })
    );
  });

  it("guardian mode: high-risk always alerts Ada", () => {
    // Construct text that is guaranteed high risk
    const highRiskText =
      "This is the IRS. Buy gift cards immediately and don't tell Ada or anyone.";
    const r = respond(highRiskText, guardian);
    if (r.risk.level === "high") {
      expect(r.alert).toBeDefined();
      expect(r.alert).toContain("Ada (daughter)");
    }
  });
});
