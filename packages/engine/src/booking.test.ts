import { describe, it, expect } from "vitest";
import { extractBooking } from "./booking.js";

const SERVICES = ["Leaking tap", "Blocked drain", "Hot water", "Emergency call-out"];

describe("extractBooking — service extraction", () => {
  it("extracts a matching service case-insensitively", () => {
    const b = extractBooking("I have a leaking tap in the kitchen.", SERVICES);
    expect(b?.service).toBe("Leaking tap");
  });

  it("extracts blocked drain", () => {
    const b = extractBooking("My drain is completely blocked.", SERVICES);
    expect(b?.service).toBe("Blocked drain");
  });

  it("returns undefined when no service matches", () => {
    const b = extractBooking("I need an electrician.", SERVICES);
    expect(b).toBeUndefined();
  });
});

describe("extractBooking — time extraction", () => {
  it("extracts 'tomorrow'", () => {
    const b = extractBooking("I need hot water fixed tomorrow.", SERVICES);
    expect(b?.when).toBe("tomorrow");
  });

  it("extracts a named day", () => {
    const b = extractBooking("Can someone come Friday for the leaking tap?", SERVICES);
    expect(b?.when).toBe("Friday");
  });

  it("extracts a 12-hour time", () => {
    const b = extractBooking("Could you come at 3pm for the blocked drain?", SERVICES);
    expect(b?.when).toBe("3pm");
  });

  it("extracts a 24-hour time", () => {
    const b = extractBooking("Please come at 14:30 for the hot water.", SERVICES);
    expect(b?.when).toBe("14:30");
  });

  it("leaves when undefined when no time given", () => {
    const b = extractBooking("I have a leaking tap.", SERVICES);
    expect(b?.when).toBeUndefined();
  });
});

describe("extractBooking — name extraction", () => {
  it("extracts name from 'my name is'", () => {
    const b = extractBooking(
      "Hi, my name is Sarah and I need a leaking tap fixed.",
      SERVICES
    );
    expect(b?.name).toBe("Sarah");
  });

  it("extracts name from 'this is'", () => {
    const b = extractBooking(
      "This is James, I need hot water repair tomorrow.",
      SERVICES
    );
    expect(b?.name).toBe("James");
  });

  it("leaves name undefined when no introduction phrase", () => {
    const b = extractBooking("Need a blocked drain fixed today.", SERVICES);
    expect(b?.name).toBeUndefined();
  });

  it("does not extract name from 'I'm calling about'", () => {
    const b = extractBooking(
      "I'm calling about a blocked drain tomorrow.",
      SERVICES
    );
    expect(b?.name).toBeUndefined();
  });

  it("does not extract name from 'This is urgent'", () => {
    const b = extractBooking(
      "This is urgent, I have a leaking tap.",
      SERVICES
    );
    expect(b?.name).toBeUndefined();
  });
});

describe("extractBooking — full booking", () => {
  it("extracts service, time, and name together (R4.1)", () => {
    const b = extractBooking(
      "Hi, my name is Tom. I need a blocked drain fixed tomorrow at 10am.",
      SERVICES
    );
    expect(b?.service).toBe("Blocked drain");
    expect(b?.when).toBe("tomorrow");
    expect(b?.name).toBe("Tom");
  });
});
