# Dead Air — Tasks

> Build order for Kiro. Work one task at a time. After each task, run the tests and typecheck,
> then stop and summarise the diff before starting the next task.

## Phase 1 — Foundation

- [ ] Scaffold an npm workspaces monorepo at the repo root with `packages/*` and `apps/*`
- [ ] Add root scripts: `dev:deadringer`, `dev:saltline`, `test`, `typecheck`, `build`
- [ ] Add a strict shared `tsconfig.base.json`
- [ ] Create `packages/engine` with `types.ts`, `scam.ts`, `intent.ts`, `booking.ts`, `engine.ts`, `index.ts`
- [ ] Implement the scam risk scorer from the signals listed in `design.md`
- [ ] Implement intent detection for `book`, `reschedule`, `cancel`, `quote`, `hours`, `emergency`, `unknown`
- [ ] Implement service, time, and name extraction for bookings
- [ ] Implement `respond()` with `receptionist` and `guardian` modes
- [ ] Add unit tests for risk, intent, booking, and both modes
- [ ] Add property-based tests with fast-check for risk bounds, reason uniqueness, and reply safety

## Phase 2 — Shared shell

- [ ] Create `packages/ui` with `PhoneFrame`, `Transcript`, `RiskMeter`, and `AlertPanel`
- [ ] Add `theme.css` design tokens with large type, high contrast, and visible focus states
- [ ] Ensure every interactive element is keyboard accessible and labelled for screen readers

## Phase 3 — Applications

- [ ] Create `apps/deadringer` (Vite + React) using `@dead-air/engine` and `@dead-air/ui`
- [ ] Add preset caller lines, live transcript, owner summary, booking card, risk meter, alert panel, and reset
- [ ] Create `apps/saltline` (Vite + React) using the same packages
- [ ] Add scam-call and safe-call presets, a prominent risk meter, and a "why this call is risky" list
- [ ] Verify both apps run with `npm run dev:deadringer` and `npm run dev:saltline`

## Phase 4 — Evidence

- [ ] Write a README with the pitch, architecture, run instructions, and Kiro usage notes
- [ ] Record a three-minute demo showing both apps end-to-end
- [ ] Publish the blog post mentioning Kiroween 2026
- [ ] Publish the social post starting with `#KiroweenHackathon26`
- [ ] Add student proof and submission details

## Stretch

- [ ] Add a live Twilio number and an MCP server for call events
- [ ] Add an optional LLM adapter behind the same engine interface
- [ ] Add a call-history export for the owner
