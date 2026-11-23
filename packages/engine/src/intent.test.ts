import { describe, it, expect } from "vitest";
import { detectIntent } from "./intent.js";

describe("detectIntent — happy paths", () => {
  it("detects book", () => {
    expect(detectIntent("I'd like to book a plumber for tomorrow.").intent).toBe("book");
  });

  it("detects reschedule", () => {
    expect(detectIntent("Can I reschedule my appointment?").intent).toBe("reschedule");
  });

  it("detects cancel", () => {
    expect(detectIntent("I need to cancel my booking.").intent).toBe("cancel");
  });

  it("detects quote", () => {
    expect(detectIntent("How much do you charge for a leaking tap?").intent).toBe("quote");
  });

  it("detects hours", () => {
    expect(detectIntent("When are you open?").intent).toBe("hours");
  });

  it("detects emergency", () => {
    expect(detectIntent("There's an emergency, my pipe has burst!").intent).toBe("emergency");
  });

  it("returns unknown for gibberish", () => {
    expect(detectIntent("asdfghjkl").intent).toBe("unknown");
  });
});

describe("detectIntent — R2.2 reschedule vs book disambiguation", () => {
  it("reschedule beats book when both could match (R2.2)", () => {
    // 'schedule' appears in reschedule patterns; 'book' appears in book patterns
    const r = detectIntent("I want to reschedule my booking to a different time.");
    expect(r.intent).toBe("reschedule");
  });

  it("'schedule a new appointment' is book, not reschedule", () => {
    const r = detectIntent("I'd like to schedule a new appointment.");
    expect(r.intent).toBe("book");
  });
});

describe("detectIntent — confidence range", () => {
  it("confidence is between 0 and 1 for every intent", () => {
    const inputs = [
      "book me in",
      "reschedule please",
      "cancel it",
      "how much?",
      "are you open?",
      "emergency!",
      "???",
    ];
    for (const text of inputs) {
      const { confidence } = detectIntent(text);
      expect(confidence).toBeGreaterThanOrEqual(0);
      expect(confidence).toBeLessThanOrEqual(1);
    }
  });
});

describe("detectIntent — never returns scam", () => {
  it("does not return scam even for scammy text", () => {
    const r = detectIntent("Please buy a gift card and wire me the money right now.");
    expect(r.intent).not.toBe("scam");
  });
});
