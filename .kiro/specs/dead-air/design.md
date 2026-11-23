# Dead Air — Design

## Architecture

```
apps/deadringer  ─┐
                  ├──> packages/engine   (pure TypeScript, no UI)
apps/saltline    ─┘           │
                              └──> packages/ui (shared haunted shell)
```

- `packages/engine` owns all call logic: intent detection, scam scoring, booking extraction, reply generation, summaries.
- `packages/ui` owns the shared visual language: phone frame, transcript, risk meter, alert panel, theme tokens.
- Each app is a separate Vite + React workspace with its own `package.json`, satisfying the Skeleton Crew "two separate app folders" rule.

## Engine flow

```
text
  │
  ├─> assessRisk(text) ──> { level, score, reasons }
  ├─> detectIntent(text) ─> { intent, confidence }
  ├─> extractService / extractWhen / extractName
  │
  └─> mode === 'receptionist' ? receptionistReply() : guardianReply()
          │
          └─> EngineReply { intent, confidence, reply, risk, booking?, alert?, summary }
```

## Scam scoring

Each signal has a weight and a plain-English reason. Scores are summed and capped at 100.

- `high` at 60+
- `medium` at 25–59
- `low` below 25

Example: "gift card" (30) + "act now" (15) + "your bank" (20) = 65 → high.

The scoring is deliberately explainable: the app shows the reasons, not just a verdict. That is the difference between a blocker and scam forensics.

## Booking extraction

- Services come from the business profile and are matched case-insensitively.
- Times are matched with a small set of natural phrases (today, tomorrow, weekdays, `3pm`, `14:30`).
- Names are matched only from explicit phrases ("my name is", "this is") with a stop-word filter.

## Modes

- `receptionist` answers, books, quotes, and forwards summaries to the owner.
- `guardian` never books. It warns, explains, and alerts a trusted contact.

The same `respond()` function switches on mode, which is the Skeleton Crew argument: one engine, two products.

## Kiro usage

- Specs: this folder (`requirements.md`, `design.md`, `tasks.md`).
- Steering: product, tech, and structure documents.
- Hooks: test on engine save, typecheck on TypeScript save, and a stop hook that checks `.kiro` is tracked.
- Property-based testing: fast-check properties over arbitrary input for risk bounds, reason uniqueness, and reply safety.
- MCP: added when the Twilio stretch goal lands.

## Risks

- Two apps in twelve days is the main risk. The engine is built first and fully tested; app polish comes after.
- Spooky styling can hurt readability. The theme uses large type and high contrast, with spooky accents only.
- Simulated calls are honest but less impressive. A live Twilio number is the stretch goal.
