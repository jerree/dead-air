# Dead Air

One phone-call engine, two apps.

- **DeadRinger** answers calls for a small business: it books jobs, quotes, and texts the owner.
- **Saltline** shields people from scam calls and alerts a trusted contact.

Both run on the same deterministic engine in `packages/engine`, with a shared
landing page in `apps/landing`.

## Quick start

```powershell
npm install
npm run dev:landing      # http://localhost:5175
npm run dev:deadringer   # http://localhost:5173
npm run dev:saltline     # http://localhost:5174
npm test
npm run typecheck
npm run build
```

Everything works with no API key and no network. Voice needs Chrome or Edge on
`localhost`; typed input and the preset buttons work in any browser.

## What makes it different

- The call engine is deterministic: risk scoring, booking state, alerts, and
  summaries never depend on a remote model.
- The two apps share one engine and one UI system, but have separate voices,
  controls, and readouts.
- The demo runs fully locally in the browser.

## Repository layout

```
apps/landing/      shared landing page
apps/deadringer/   business receptionist app
apps/saltline/     scam shield app
packages/engine/   deterministic call logic, sessions, tests
packages/ui/       shared console UI and voice hooks
.kiro/             specs, steering, hooks
```
