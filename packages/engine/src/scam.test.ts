import { describe, it, expect } from "vitest";
import { assessRisk } from "./scam.js";

describe("assessRisk — level bands", () => {
  it("returns low for benign text", () => {
    const r = assessRisk("Hi, I'd like to book a plumber for tomorrow morning.");
    expect(r.level).toBe("low");
    expect(r.score).toBeLessThan(25);
    expect(r.reasons).toHaveLength(0);
  });

  it("returns medium for a single medium-weight signal", () => {
    const r = assessRisk("Your bank account has been compromised, please call us back urgently.");
    expect(r.level).toBe("medium");
    expect(r.score).toBeGreaterThanOrEqual(25);
    expect(r.score).toBeLessThan(60);
  });

  it("returns high for gift card + urgency", () => {
    const r = assessRisk("You owe taxes — buy a $500 iTunes card and act now or face arrest.");
    expect(r.level).toBe("high");
    expect(r.score).toBeGreaterThanOrEqual(60);
  });

  it("caps score at 100", () => {
    const r = assessRisk(
      "Buy gift cards, wire transfer funds, send bitcoin, act now immediately, " +
        "this is the IRS, don't tell anyone, install TeamViewer, " +
        "you've won a lottery prize, arrest warrant, give me your SSN, " +
        "refund story, pay an upfront fee"
    );
    expect(r.score).toBe(100);
  });
});

describe("assessRisk — individual signals", () => {
  it("flags gift card", () => {
    const r = assessRisk("Please go buy a gift card.");
    expect(r.reasons).toContain("Requests payment by gift card");
  });

  it("flags wire transfer", () => {
    const r = assessRisk("We need you to do a wire transfer.");
    expect(r.reasons).toContain("Requests a wire transfer");
  });

  it("flags crypto", () => {
    const r = assessRisk("Please send bitcoin to this wallet address.");
    expect(r.reasons).toContain("Requests cryptocurrency payment");
  });

  it("flags urgency", () => {
    const r = assessRisk("Act now, this expires tonight!");
    expect(r.reasons).toContain("Uses urgency or pressure tactics");
  });

  it("flags impersonation", () => {
    const r = assessRisk("This is the IRS calling.");
    expect(r.reasons).toContain("Impersonates a government or official body");
  });

  it("flags secrecy", () => {
    const r = assessRisk("Don't tell your family about this.");
    expect(r.reasons).toContain("Instructs the caller to keep the call secret");
  });

  it("flags remote access", () => {
    const r = assessRisk("Please download AnyDesk so we can fix your computer.");
    expect(r.reasons).toContain("Requests remote access to a device");
  });

  it("flags prize claims", () => {
    const r = assessRisk("Congratulations, you've won a prize!");
    expect(r.reasons).toContain("Claims a prize or lottery win");
  });

  it("flags arrest threats", () => {
    const r = assessRisk("There is a warrant for your arrest.");
    expect(r.reasons).toContain("Threatens arrest or legal action");
  });

  it("flags credential requests", () => {
    const r = assessRisk("Can I get your bank account number please?");
    expect(r.reasons).toContain("Requests sensitive personal or financial credentials");
  });

  it("flags refund story", () => {
    const r = assessRisk("We overpaid you and need a refund.");
    expect(r.reasons).toContain("Uses a fake refund or overpayment story");
  });

  it("flags upfront fee", () => {
    const r = assessRisk("You need to pay an upfront fee to claim your prize.");
    expect(r.reasons).toContain("Demands an upfront or processing fee");
  });
});

describe("assessRisk — high must have reasons (R3.3)", () => {
  it("high assessment always has at least one reason", () => {
    const r = assessRisk("Gift card, wire transfer, bitcoin, act now urgently, IRS.");
    expect(r.level).toBe("high");
    expect(r.reasons.length).toBeGreaterThan(0);
  });
});

describe("assessRisk — reason uniqueness (R3.4)", () => {
  it("returns no duplicate reasons", () => {
    const r = assessRisk(
      "Buy an iTunes card or a gift card right now, this is urgent!"
    );
    const unique = new Set(r.reasons);
    expect(unique.size).toBe(r.reasons.length);
  });
});
