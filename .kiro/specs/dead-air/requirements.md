# Dead Air — Requirements

## Product

Dead Air is a reusable AI phone engine that powers two applications from one foundation:

- **DeadRinger** — an AI receptionist for small businesses. It answers calls, works out what the caller wants, books appointments, and texts the owner a summary.
- **Saltline** — a scam-call shield for elders and anyone who wants a second opinion. It listens for known scam patterns, warns the person on the call, and alerts a trusted contact.

The project is submitted to the **Skeleton Crew** category: one lean engine, two distinct applications.

## Users

- **Sam** — a solo plumber. He is under a sink all day, misses calls, and loses jobs to whoever answers first.
- **Grace** — 78, lives alone, answers the landline, and has almost been scammed twice.
- **Ada** — Grace's daughter. She wants a quiet alert when something sounds wrong, not another dashboard to watch.

## Functional requirements

### R1 — Shared engine

- R1.1 The engine accepts a caller utterance as text and returns a structured reply.
- R1.2 The reply contains: intent, confidence, spoken reply, risk assessment, optional booking, optional alert, and a one-line summary.
- R1.3 The engine never throws on arbitrary input and always returns a non-empty reply.
- R1.4 The engine is pure and framework-free so both apps can share it.

### R2 — Intent detection

- R2.1 Detect `book`, `reschedule`, `cancel`, `quote`, `hours`, `emergency`, `scam`, and `unknown`.
- R2.2 `reschedule` must not be confused with `book` because of the shared word "schedule".
- R2.3 Confidence is a number between 0 and 1.

### R3 — Scam assessment

- R3.1 Score risk from 0 to 100 using explainable signals (gift cards, wire transfer, crypto, urgency, impersonation, secrecy, remote access, prizes, arrest threats, credential requests, refund stories, upfront fees).
- R3.2 Return `low`, `medium`, or `high` with human-readable reasons.
- R3.3 A `high` assessment must always include at least one reason.
- R3.4 Reasons are unique per assessment.

### R4 — Receptionist mode (DeadRinger)

- R4.1 Booking requests produce a booking object with service, optional name, and optional time.
- R4.2 Quote requests are forwarded to the owner as a summary.
- R4.3 Emergency calls are flagged and alerted immediately.
- R4.4 High-risk calls are refused and flagged to the owner.

### R5 — Guardian mode (Saltline)

- R5.1 High-risk calls produce a warning and an alert to the trusted contact.
- R5.2 Medium-risk calls produce a caution and a logged alert.
- R5.3 Low-risk calls produce a reassuring reply and no alert.

### R6 — Applications

- R6.1 DeadRinger renders a haunted-switchboard phone with a live transcript, owner summary, and booking card.
- R6.2 Saltline renders the same shell with a risk meter and family alert panel.
- R6.3 Both apps are keyboard accessible and use large, high-contrast type.

## Acceptance criteria (EARS)

- When the caller asks to book with a service and a time, the engine shall return intent `book` and a booking object.
- When the caller asks for a price, the engine shall return intent `quote` and notify the owner.
- When the caller reports an emergency, the engine shall return intent `emergency` and an alert.
- When the text contains a gift-card request and urgency language, the engine shall return risk `high` with reasons.
- When the engine is given arbitrary text, it shall return a valid reply without throwing.
- When Saltline sees a high-risk call, it shall show an alert addressed to the trusted contact.

## Non-goals

- Real telephony is a stretch goal, not required for the demo.
- No payments, accounts, or persistent storage in the first build.
- No LLM dependency is required; the engine is deterministic and testable. An LLM adapter can be added later.
