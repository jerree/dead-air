import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { createSession } from "./session.js";
import { respond } from "./engine.js";
import { assessRisk } from "./scam.js";
import { DEFAULT_BUSINESS, DEFAULT_GUARD } from "./index.js";
import type { RespondOptions } from "./types.js";

const receptionistOptions: RespondOptions = {
  mode: "receptionist",
  business: DEFAULT_BUSINESS,
};
const guardianOptions: RespondOptions = {
  mode: "guardian",
  guardian: DEFAULT_GUARD,
};

const receptionist = () => createSession(receptionistOptions);
const guardian = () => createSession(guardianOptions);

/** Drive a receptionist session to the read-back (pending === "confirm"). */
function toReadBack() {
  const s = receptionist();
  s.respond("I need someone to fix a blocked drain");
  s.respond("tomorrow at 10am");
  s.respond("Alice");
  return s;
}

/** Drive a receptionist session to a confirmed booking. */
function toConfirmed() {
  const s = toReadBack();
  s.respond("yes");
  return s;
}

// ---------------------------------------------------------------------------
// 1. Initial state
// ---------------------------------------------------------------------------
describe("session — initial state", () => {
  it("starts empty in receptionist mode", () => {
    expect(receptionist().getState()).toEqual({
      mode: "receptionist",
      callerText: [],
      booking: {},
      pending: null,
      confirmed: false,
      lastIntent: "unknown",
    });
  });

  it("starts empty in guardian mode", () => {
    expect(guardian().getState()).toEqual({
      mode: "guardian",
      callerText: [],
      booking: {},
      pending: null,
      confirmed: false,
      lastIntent: "unknown",
    });
  });

  it("getState returns a snapshot, not live state", () => {
    const s = receptionist();
    s.respond("I need someone to fix a blocked drain");
    const snap = s.getState();
    snap.callerText.push("tampered");
    snap.booking.service = "Hot water";
    expect(s.getState().callerText).toHaveLength(1);
    expect(s.getState().booking.service).toBe("Blocked drain");
  });

  it("throws at creation when the profile for the mode is missing", () => {
    expect(() => createSession({ mode: "receptionist" })).toThrow();
    expect(() => createSession({ mode: "guardian" })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// 2. Full booking flow
// ---------------------------------------------------------------------------
describe("session — full booking flow", () => {
  it("asks for when, then name, then confirmation, then books", () => {
    const s = receptionist();

    const r1 = s.respond("I need someone to fix a blocked drain");
    expect(r1.intent).toBe("book");
    expect(r1.pending).toBe("when");
    expect(r1.reply).toMatch(/when/i);
    expect(r1.booking).toEqual({ service: "Blocked drain" });
    expect(r1.confirmed).toBe(false);

    const r2 = s.respond("tomorrow at 10am");
    expect(r2.pending).toBe("name");
    expect(r2.reply).toMatch(/name/i);
    expect(r2.booking).toEqual({ service: "Blocked drain", when: "tomorrow" });

    const r3 = s.respond("Alice");
    expect(r3.pending).toBe("confirm");
    expect(r3.reply).toContain("Blocked drain");
    expect(r3.reply).toContain("tomorrow");
    expect(r3.reply).toContain("Alice");
    expect(r3.reply).toMatch(/right/i);
    expect(r3.confirmed).toBe(false);

    const r4 = s.respond("yes");
    expect(r4.confirmed).toBe(true);
    expect(r4.pending).toBeNull();
    expect(r4.booking).toEqual({
      service: "Blocked drain",
      when: "tomorrow",
      name: "Alice",
    });
    expect(s.getState().confirmed).toBe(true);
    expect(s.getState().lastIntent).toBe("book");
  });

  it("goes straight to the read-back when one sentence has every slot", () => {
    const s = receptionist();
    const r = s.respond(
      "Hi, my name is Alice. I'd like to book a leaking tap for tomorrow at 10am."
    );
    expect(r.pending).toBe("confirm");
    expect(r.reply).toContain("Leaking tap");
    expect(r.reply).toContain("Alice");
  });

  it("accepts 'that's right' and 'correct' as confirmation", () => {
    for (const phrase of ["that's right", "correct"]) {
      const s = toReadBack();
      expect(s.respond(phrase).confirmed).toBe(true);
    }
  });

  it("does not confirm on an unrelated reply", () => {
    const s = toReadBack();
    const r = s.respond("hmm");
    expect(r.confirmed).toBe(false);
    expect(r.pending).toBe("confirm");
    expect(r.reply).toMatch(/read that back/i);
  });

  it("asks what to change after a plain no", () => {
    const s = toReadBack();
    const r = s.respond("no");
    expect(r.confirmed).toBe(false);
    expect(r.pending).toBe("confirm");
    expect(r.reply).toMatch(/change/i);
  });
});

// ---------------------------------------------------------------------------
// 3. Bare slot answers
// ---------------------------------------------------------------------------
describe("session — bare slot answers", () => {
  it("accepts a bare service, day, and name with no booking keywords", () => {
    const s = receptionist();

    const r0 = s.respond("I need a plumber");
    expect(r0.pending).toBe("service");

    const r1 = s.respond("blocked drain");
    expect(r1.pending).toBe("when");
    expect(r1.booking?.service).toBe("Blocked drain");

    const r2 = s.respond("Friday at 3pm");
    expect(r2.pending).toBe("name");
    expect(r2.booking?.when).toBe("Friday");

    const r3 = s.respond("it's Sam");
    expect(r3.pending).toBe("confirm");
    expect(r3.booking?.name).toBe("Sam");
  });

  it("capitalises a lowercase name from speech recognition", () => {
    const s = receptionist();
    s.respond("I need someone to fix a leaking tap");
    s.respond("tomorrow");
    expect(s.respond("alice smith").booking?.name).toBe("Alice Smith");
  });

  it("does not take a yes/no or a service phrase as a name", () => {
    const s = receptionist();
    s.respond("I need someone to fix a leaking tap");
    s.respond("tomorrow");
    expect(s.respond("yes").pending).toBe("name");
    expect(s.respond("hot water").booking?.name).toBeUndefined();
  });

  it("re-asks the open question when the reply does not answer it", () => {
    const s = receptionist();
    s.respond("I need a plumber");
    const r = s.respond("umm");
    expect(r.pending).toBe("service");
    expect(r.reply).toMatch(/didn't catch/i);
  });
});

// ---------------------------------------------------------------------------
// 4. Correction before confirmation
// ---------------------------------------------------------------------------
describe("session — correction before confirmation", () => {
  it("'actually Friday' updates the day and re-confirms", () => {
    const s = toReadBack();
    const r = s.respond("actually Friday");
    expect(r.pending).toBe("confirm");
    expect(r.confirmed).toBe(false);
    expect(r.booking?.when).toBe("Friday");
    expect(r.reply).toContain("Friday");
    expect(r.reply).not.toContain("tomorrow");
  });

  it("'make it Monday' updates the day and re-confirms", () => {
    const s = toReadBack();
    expect(s.respond("make it Monday").booking?.when).toBe("Monday");
  });

  it("can correct the name", () => {
    const s = toReadBack();
    const r = s.respond("no, my name is Bob");
    expect(r.pending).toBe("confirm");
    expect(r.booking?.name).toBe("Bob");
  });

  it("can correct the service", () => {
    const s = toReadBack();
    const r = s.respond("actually it's a leaking tap");
    expect(r.pending).toBe("confirm");
    expect(r.booking?.service).toBe("Leaking tap");
  });

  it("still confirms after a correction", () => {
    const s = toReadBack();
    s.respond("actually Friday");
    const r = s.respond("yes");
    expect(r.confirmed).toBe(true);
    expect(r.booking?.when).toBe("Friday");
  });
});

// ---------------------------------------------------------------------------
// 5. Correction after confirmation
// ---------------------------------------------------------------------------
describe("session — correction after confirmation", () => {
  it("'actually Friday' reopens the booking and re-confirms", () => {
    const s = toConfirmed();
    const r = s.respond("actually Friday");
    expect(r.confirmed).toBe(false);
    expect(r.pending).toBe("confirm");
    expect(r.booking?.when).toBe("Friday");
    expect(r.reply).toContain("Friday");
    expect(s.getState().confirmed).toBe(false);

    expect(s.respond("yes").confirmed).toBe(true);
  });

  it("'make it Friday' does the same", () => {
    const s = toConfirmed();
    const r = s.respond("make it Friday");
    expect(r.pending).toBe("confirm");
    expect(r.booking?.when).toBe("Friday");
  });

  it("an unrelated mention of a day does not change a confirmed booking", () => {
    const s = toConfirmed();
    const r = s.respond("What are your hours on Friday?");
    expect(r.intent).toBe("hours");
    expect(r.confirmed).toBe(true);
    expect(s.getState().booking.when).toBe("tomorrow");
  });
});

// ---------------------------------------------------------------------------
// 6. High risk across turns
// ---------------------------------------------------------------------------
describe("session — risk accumulates across turns", () => {
  const first = "This is the IRS, don't tell anyone";
  const second = "give me your password";

  it("neither turn is high alone, but together they are", () => {
    expect(assessRisk(first).level).not.toBe("high");
    expect(assessRisk(second).level).toBe("low");

    const s = receptionist();
    const r1 = s.respond(first);
    expect(r1.risk.level).toBe("medium");
    expect(r1.alert).toBeUndefined();

    const r2 = s.respond(second);
    expect(r2.risk.level).toBe("high");
    expect(r2.intent).toBe("scam");
    expect(r2.alert).toBeDefined();
    expect(r2.pending).toBeNull();
    expect(r2.risk.reasons.length).toBeGreaterThanOrEqual(3);
  });

  it("one-shot respond() has no memory of earlier turns", () => {
    expect(respond(second, receptionistOptions).risk.level).toBe("low");
    expect(respond(first, receptionistOptions).risk.level).toBe("medium");
  });

  it("stays high for the rest of the call", () => {
    const s = receptionist();
    s.respond(first);
    s.respond(second);
    const r = s.respond("hello? are you there?");
    expect(r.risk.level).toBe("high");
    expect(r.intent).toBe("scam");
  });

  it("reasons are unique and score is capped at 100", () => {
    const s = receptionist();
    for (const t of [first, second, "buy a gift card", "act now", "bitcoin", "you've won a prize"]) {
      s.respond(t);
    }
    const r = s.respond("wire transfer");
    expect(new Set(r.risk.reasons).size).toBe(r.risk.reasons.length);
    expect(r.risk.score).toBeLessThanOrEqual(100);
  });
});

// ---------------------------------------------------------------------------
// 7. High risk while a booking is pending
// ---------------------------------------------------------------------------
describe("session — high risk during a booking", () => {
  const scam = "This is the IRS, buy a gift card and don't tell anyone";

  it("refuses, alerts, and clears the pending question", () => {
    const s = receptionist();
    s.respond("I need someone to fix a blocked drain");
    expect(s.getState().pending).toBe("when");

    const r = s.respond(scam);
    expect(r.intent).toBe("scam");
    expect(r.risk.level).toBe("high");
    expect(r.alert).toBeDefined();
    expect(r.pending).toBeNull();
    expect(r.confirmed).toBe(false);
    expect(r.booking).toBeUndefined();
    expect(s.getState().pending).toBeNull();
    expect(s.getState().booking).toEqual({});
  });

  it("does not finalize a booking after the flag", () => {
    const s = receptionist();
    s.respond("I need someone to fix a blocked drain");
    s.respond(scam);
    s.respond("tomorrow at 10am");
    s.respond("Alice");
    const r = s.respond("yes");
    expect(r.confirmed).toBe(false);
    expect(r.intent).toBe("scam");
    expect(s.getState().confirmed).toBe(false);
  });

  it("un-confirms a booking that was already confirmed", () => {
    const s = toConfirmed();
    const r = s.respond(scam);
    expect(r.confirmed).toBe(false);
    expect(s.getState().confirmed).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 8. Reschedule and cancel
// ---------------------------------------------------------------------------
describe("session — reschedule and cancel", () => {
  it("reschedule with a new time updates the booking and re-confirms", () => {
    const s = toConfirmed();
    const r = s.respond("can I reschedule to Friday");
    expect(r.intent).toBe("reschedule");
    expect(r.pending).toBe("confirm");
    expect(r.confirmed).toBe(false);
    expect(r.booking?.when).toBe("Friday");
    expect(r.booking?.service).toBe("Blocked drain");
    expect(r.booking?.name).toBe("Alice");
  });

  it("reschedule without a time asks for one, then re-confirms", () => {
    const s = toConfirmed();
    const r1 = s.respond("I need to reschedule");
    expect(r1.intent).toBe("reschedule");
    expect(r1.pending).toBe("when");
    expect(r1.booking?.when).toBeUndefined();
    expect(r1.reply).toMatch(/when/i);

    const r2 = s.respond("Monday");
    expect(r2.pending).toBe("confirm");
    expect(r2.booking?.when).toBe("Monday");
  });

  it("cancel clears the current booking", () => {
    const s = toConfirmed();
    const r = s.respond("cancel my booking");
    expect(r.intent).toBe("cancel");
    expect(r.reply).toMatch(/cancelled/i);
    expect(r.reply).toContain("Blocked drain");
    expect(r.pending).toBeNull();
    expect(r.confirmed).toBe(false);
    expect(r.booking).toBeUndefined();
    expect(s.getState().booking).toEqual({});
  });

  it("cancel mid-booking drops the partial booking", () => {
    const s = receptionist();
    s.respond("I need someone to fix a blocked drain");
    const r = s.respond("actually cancel that");
    expect(r.intent).toBe("cancel");
    expect(s.getState().booking).toEqual({});
    expect(s.getState().pending).toBeNull();
  });

  it("cancel without a booking asks which appointment", () => {
    const s = receptionist();
    const r = s.respond("I want to cancel my appointment");
    expect(r.intent).toBe("cancel");
    expect(r.reply).toMatch(/don't have a booking/i);
    expect(r.reply).toMatch(/which/i);
    expect(r.pending).toBeNull();
    expect(s.getState().booking).toEqual({});
  });

  it("reschedule without a booking asks which appointment", () => {
    const s = receptionist();
    const r = s.respond("I need to reschedule");
    expect(r.intent).toBe("reschedule");
    expect(r.reply).toMatch(/don't have a booking/i);
    expect(r.reply).toMatch(/which/i);
    expect(r.pending).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 9. Quote, hours, emergency
// ---------------------------------------------------------------------------
describe("session — one-shot intents keep their behaviour", () => {
  it("quote forwards to the owner, and the session continues", () => {
    const s = receptionist();
    const q = s.respond("How much do you charge for a blocked drain?");
    expect(q.intent).toBe("quote");
    expect(q.alert).toContain("the owner");
    expect(q.pending).toBeNull();

    const b = s.respond("I need someone to fix a blocked drain");
    expect(b.intent).toBe("book");
    expect(b.pending).toBe("when");
  });

  it("hours answers with the business hours", () => {
    const s = receptionist();
    const r = s.respond("When are you open?");
    expect(r.intent).toBe("hours");
    expect(r.reply).toContain(DEFAULT_BUSINESS.name);
  });

  it("emergency alerts immediately", () => {
    const s = receptionist();
    const r = s.respond("Emergency! My pipe has burst and water is flooding the kitchen!");
    expect(r.intent).toBe("emergency");
    expect(r.alert).toBeDefined();
  });

  it("a quote mid-booking is answered and the open question is asked again", () => {
    const s = receptionist();
    s.respond("I need someone to fix a blocked drain");
    const r = s.respond("How much do you charge?");
    expect(r.intent).toBe("quote");
    expect(r.alert).toBeDefined();
    expect(r.pending).toBe("when");
    expect(r.reply).toMatch(/when would you like/i);

    expect(s.respond("tomorrow at 10am").pending).toBe("name");
  });

  it("an emergency mid-booking still alerts and keeps the booking open", () => {
    for (const pendingSetup of [
      (s: ReturnType<typeof receptionist>) => s.respond("I need a plumber"),
      (s: ReturnType<typeof receptionist>) => {
        s.respond("I need someone to fix a blocked drain");
        s.respond("tomorrow");
      },
      toReadBackInto,
    ]) {
      const s = receptionist();
      pendingSetup(s);
      const before = s.getState().pending;
      const r = s.respond("Emergency! There is no hot water and water is flooding the kitchen");
      expect(r.intent).toBe("emergency");
      expect(r.alert).toBeDefined();
      expect(s.getState().pending).toBe(before);
    }
  });
});

function toReadBackInto(s: ReturnType<typeof receptionist>) {
  s.respond("I need someone to fix a blocked drain");
  s.respond("tomorrow at 10am");
  s.respond("Alice");
}

// ---------------------------------------------------------------------------
// 10. Reset
// ---------------------------------------------------------------------------
describe("session — reset", () => {
  it("clears booking, pending, confirmed, and caller text", () => {
    const s = toConfirmed();
    s.reset();
    expect(s.getState()).toEqual({
      mode: "receptionist",
      callerText: [],
      booking: {},
      pending: null,
      confirmed: false,
      lastIntent: "unknown",
    });
  });

  it("forgets accumulated risk", () => {
    const s = receptionist();
    s.respond("This is the IRS, don't tell anyone");
    s.respond("give me your password");
    s.reset();
    expect(s.respond("give me your password").risk.level).toBe("low");
  });

  it("allows a fresh booking afterwards", () => {
    const s = toConfirmed();
    s.reset();
    const r = s.respond("I need someone to fix a leaking tap");
    expect(r.pending).toBe("when");
    expect(r.booking).toEqual({ service: "Leaking tap" });
  });
});

// ---------------------------------------------------------------------------
// 11. Guardian mode
// ---------------------------------------------------------------------------
describe("session — guardian mode", () => {
  it("accumulates risk across turns and alerts Ada once it is high", () => {
    const s = guardian();
    const r1 = s.respond("This is the IRS, don't tell anyone");
    expect(r1.risk.level).toBe("medium");
    expect(r1.alert).toContain("Ada (daughter)");

    const r2 = s.respond("give me your password");
    expect(r2.risk.level).toBe("high");
    expect(r2.intent).toBe("scam");
    expect(r2.reply).toContain("Grace");
    expect(r2.alert).toContain("Ada (daughter)");
    expect(r2.pending).toBeNull();
  });

  it("low risk stays reassuring with no alert", () => {
    const r = guardian().respond("Hello Grace, it's Dr Patel's office about Thursday at 2pm.");
    expect(r.risk.level).toBe("low");
    expect(r.alert).toBeUndefined();
    expect(r.reply).toContain("Grace");
  });

  it("never runs the booking flow", () => {
    const s = guardian();
    const r = s.respond("I need someone to fix a blocked drain");
    expect(r.booking).toBeUndefined();
    expect(r.pending).toBeNull();
    expect(r.confirmed).toBe(false);
    expect(s.getState().booking).toEqual({});
  });

  it("score never drops as the call goes on", () => {
    const s = guardian();
    const scores = ["send me bitcoin", "hello", "okay thanks"].map(
      (t) => s.respond(t).risk.score
    );
    expect(scores[1]).toBeGreaterThanOrEqual(scores[0] ?? 0);
    expect(scores[2]).toBeGreaterThanOrEqual(scores[1] ?? 0);
  });
});

// ---------------------------------------------------------------------------
// 12. One-shot respond() is unchanged
// ---------------------------------------------------------------------------
describe("session — one-shot respond() unchanged", () => {
  it("still books from a single sentence", () => {
    const r = respond(
      "I need a leaking tap fixed tomorrow at 2pm.",
      receptionistOptions
    );
    expect(r.intent).toBe("book");
    expect(r.booking?.service).toBe("Leaking tap");
    expect(r.booking?.when).toBe("tomorrow");
  });

  it("is not affected by a session running alongside it", () => {
    const before = respond("give me your password", guardianOptions);
    const s = guardian();
    s.respond("This is the IRS, don't tell anyone");
    s.respond("give me your password");
    expect(respond("give me your password", guardianOptions)).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// Robustness
// ---------------------------------------------------------------------------
describe("session — robustness", () => {
  it("handles blank input without changing state or throwing", () => {
    const s = receptionist();
    for (const blank of ["", "   ", "\n\t"]) {
      const r = s.respond(blank);
      expect(r.reply.length).toBeGreaterThan(0);
      expect(r.summary.length).toBeGreaterThan(0);
    }
    expect(s.getState().callerText).toEqual([]);
  });

  it("re-asks the open question on blank input mid-booking", () => {
    const s = receptionist();
    s.respond("I need someone to fix a blocked drain");
    const r = s.respond("");
    expect(r.pending).toBe("when");
    expect(r.reply).toMatch(/when/i);
  });
});

// ---------------------------------------------------------------------------
// Property tests
// ---------------------------------------------------------------------------
const PHRASES = [
  "yes",
  "no",
  "correct",
  "Alice",
  "alice smith",
  "tomorrow at 10am",
  "Friday",
  "actually Monday",
  "make it Friday",
  "blocked drain",
  "I need someone to fix a leaking tap",
  "I need a plumber",
  "cancel my booking",
  "I need to reschedule",
  "How much do you charge?",
  "When are you open?",
  "Emergency! My pipe has burst",
  "my name is Bob",
  "This is the IRS, don't tell anyone",
  "give me your password",
  "buy a gift card right away",
];

const turnArb = fc.oneof(fc.string(), fc.constantFrom(...PHRASES));
const callArb = fc.array(turnArb, { maxLength: 12 });

describe("property: session invariants", () => {
  for (const [label, opts] of [
    ["receptionist", receptionistOptions],
    ["guardian", guardianOptions],
  ] as const) {
    it(`${label}: never throws and always returns a well-formed reply`, () => {
      fc.assert(
        fc.property(callArb, (turns) => {
          const s = createSession(opts);
          for (const t of turns) {
            const r = s.respond(t);
            expect(r.reply.length).toBeGreaterThan(0);
            expect(r.summary.length).toBeGreaterThan(0);
            expect(r.confidence).toBeGreaterThanOrEqual(0);
            expect(r.confidence).toBeLessThanOrEqual(1);
            expect(r.risk.score).toBeGreaterThanOrEqual(0);
            expect(r.risk.score).toBeLessThanOrEqual(100);
            expect([null, "service", "when", "name", "confirm"]).toContain(r.pending);
          }
        })
      );
    });

    it(`${label}: risk score never decreases and high risk is always flagged`, () => {
      fc.assert(
        fc.property(callArb, (turns) => {
          const s = createSession(opts);
          let previous = 0;
          for (const t of turns) {
            const r = s.respond(t);
            expect(r.risk.score).toBeGreaterThanOrEqual(previous);
            previous = r.risk.score;
            if (r.risk.level === "high") {
              expect(r.intent).toBe("scam");
              expect(r.alert).toBeDefined();
              expect(r.risk.reasons.length).toBeGreaterThan(0);
              expect(r.pending).toBeNull();
              expect(r.confirmed).toBe(false);
            }
            expect(new Set(r.risk.reasons).size).toBe(r.risk.reasons.length);
          }
        })
      );
    });
  }

  it("receptionist: confirmed and pending always agree with the booking", () => {
    fc.assert(
      fc.property(callArb, (turns) => {
        const s = createSession(receptionistOptions);
        for (const t of turns) {
          const r = s.respond(t);
          const st = s.getState();
          expect(r.pending).toBe(st.pending);
          expect(r.confirmed).toBe(st.confirmed);

          if (st.confirmed) {
            expect(st.pending).toBeNull();
            expect(st.booking.service).toBeDefined();
            expect(st.booking.when).toBeDefined();
            expect(st.booking.name).toBeDefined();
          }
          if (st.pending === "confirm") {
            expect(st.booking.service).toBeDefined();
            expect(st.booking.when).toBeDefined();
            expect(st.booking.name).toBeDefined();
          }
          if (st.pending === "service" || st.pending === "when" || st.pending === "name") {
            expect(st.booking[st.pending]).toBeUndefined();
          }
        }
      })
    );
  });

  it("guardian: never books", () => {
    fc.assert(
      fc.property(callArb, (turns) => {
        const s = createSession(guardianOptions);
        for (const t of turns) {
          const r = s.respond(t);
          expect(r.booking).toBeUndefined();
          expect(r.pending).toBeNull();
        }
        expect(s.getState().booking).toEqual({});
      })
    );
  });

  it("reset always returns to the initial state", () => {
    fc.assert(
      fc.property(callArb, (turns) => {
        const s = createSession(receptionistOptions);
        for (const t of turns) s.respond(t);
        s.reset();
        expect(s.getState()).toEqual({
          mode: "receptionist",
          callerText: [],
          booking: {},
          pending: null,
          confirmed: false,
          lastIntent: "unknown",
        });
      })
    );
  });
});
