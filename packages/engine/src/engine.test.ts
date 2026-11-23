import { describe, it, expect } from "vitest";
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
// Receptionist mode
// ---------------------------------------------------------------------------
describe("respond() — receptionist mode", () => {
  it("books when service and time are provided (EARS AC1)", () => {
    const r = respond(
      "I need a leaking tap fixed tomorrow at 2pm.",
      receptionist
    );
    expect(r.intent).toBe("book");
    expect(r.booking).toBeDefined();
    expect(r.booking?.service).toBe("Leaking tap");
    expect(r.booking?.when).toBe("tomorrow");
  });

  it("returns quote intent and alerts owner (EARS AC2)", () => {
    const r = respond("How much do you charge for a blocked drain?", receptionist);
    expect(r.intent).toBe("quote");
    expect(r.alert).toBeDefined();
    expect(r.alert).toContain("the owner");
  });

  it("flags emergency with an alert (EARS AC3)", () => {
    const r = respond("Emergency! My pipe has burst and water is everywhere!", receptionist);
    expect(r.intent).toBe("emergency");
    expect(r.alert).toBeDefined();
  });

  it("sets intent to scam and alerts owner on high-risk call (EARS AC4 / decision)", () => {
    const r = respond(
      "This is the IRS. Buy gift cards immediately and don't tell anyone.",
      receptionist
    );
    expect(r.intent).toBe("scam");
    expect(r.risk.level).toBe("high");
    expect(r.alert).toBeDefined();
  });

  it("handles hours intent", () => {
    const r = respond("When are you open?", receptionist);
    expect(r.intent).toBe("hours");
    expect(r.reply).toContain("Bella & Sons Plumbing");
  });

  it("handles reschedule intent", () => {
    const r = respond("I need to reschedule my appointment.", receptionist);
    expect(r.intent).toBe("reschedule");
  });

  it("handles cancel intent", () => {
    const r = respond("I'd like to cancel my booking.", receptionist);
    expect(r.intent).toBe("cancel");
  });

  it("handles unknown intent gracefully (R1.3)", () => {
    const r = respond("zxqvbwpqmdoasdf", receptionist);
    expect(r.intent).toBe("unknown");
    expect(r.reply).toBeTruthy();
    expect(r.summary).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Guardian mode
// ---------------------------------------------------------------------------
describe("respond() — guardian mode", () => {
  it("warns and alerts on high-risk call (EARS AC5, R5.1)", () => {
    const r = respond(
      "This is Medicare. Buy a gift card now and don't tell Ada.",
      guardian
    );
    expect(r.intent).toBe("scam");
    expect(r.risk.level).toBe("high");
    expect(r.reply).toContain("Grace");
    expect(r.alert).toContain("Ada (daughter)");
  });

  it("issues caution on medium-risk call and logs alert (R5.2)", () => {
    const r = respond(
      "Your bank account may have been compromised. Please call us back urgently.",
      guardian
    );
    expect(r.risk.level).toBe("medium");
    expect(r.reply).toContain("Grace");
    expect(r.alert).toBeDefined();
  });

  it("reassures on low-risk call with no alert (R5.3)", () => {
    const r = respond("Hi, is this Grace? I'm calling from the library.", guardian);
    expect(r.risk.level).toBe("low");
    expect(r.alert).toBeUndefined();
    expect(r.reply).toContain("Grace");
  });

  it("never creates a booking in guardian mode", () => {
    const r = respond("I need a leaking tap fixed tomorrow at 3pm.", guardian);
    expect(r.booking).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Structural guarantees (R1.2 / R1.3)
// ---------------------------------------------------------------------------
describe("respond() — structural guarantees", () => {
  const inputs = [
    "Hello",
    "",
    "   ",
    "asdfghjkl 1234567890",
    "URGENT: Buy iTunes gift card NOW do not tell anyone IRS arrest warrant",
    "book a leaking tap tomorrow my name is Alice",
  ];

  for (const text of inputs) {
    it(`returns valid reply shape for: "${text.slice(0, 40)}"`, () => {
      const r = respond(text, receptionist);
      expect(typeof r.intent).toBe("string");
      expect(typeof r.confidence).toBe("number");
      expect(r.confidence).toBeGreaterThanOrEqual(0);
      expect(r.confidence).toBeLessThanOrEqual(1);
      expect(typeof r.reply).toBe("string");
      expect(r.reply.length).toBeGreaterThan(0);
      expect(typeof r.summary).toBe("string");
      expect(r.summary.length).toBeGreaterThan(0);
      expect(typeof r.risk.score).toBe("number");
      expect(["low", "medium", "high"]).toContain(r.risk.level);
    });
  }
});
