---
inclusion: always
---

# Technology steering

## Stack

- TypeScript, strict mode, ES modules.
- npm workspaces monorepo.
- Vite + React 18 for both apps.
- Vitest + fast-check for tests, including property-based tests.
- No runtime UI framework beyond React. No CSS framework.

## Commands

- `npm install` — install all workspaces.
- `npm run dev:deadringer` — DeadRinger on port 5173.
- `npm run dev:saltline` — Saltline on port 5174.
- `npm test` — engine unit and property tests.
- `npm run typecheck` — typecheck every workspace.
- `npm run build` — typecheck and build both apps.

## Rules

- The engine is pure: no React, no DOM, no network, no `Date.now()` inside logic.
- All user-facing strings live in the engine or the app, never in tests.
- Every new engine behaviour needs a unit test and, where input is unbounded, a property test.
- Keep dependencies minimal. Ask before adding a package.
- Import shared code as `@dead-air/engine` and `@dead-air/ui`, never by relative path across packages.
- Never put secrets in the repo. Use `.env` locally and keep it gitignored.

## Kiro expectations

- Use spec-driven development: update `requirements.md` before changing behaviour.
- Keep steering current when the stack changes.
- Hooks must run tests and typecheck automatically.
