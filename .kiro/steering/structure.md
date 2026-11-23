---
inclusion: always
---

# Structure steering

## Repository layout

```
dead-air/
  .kiro/                 specs, steering, hooks
  apps/
    deadringer/          business receptionist app
    saltline/            scam shield app
  packages/
    engine/              pure call logic and tests
    ui/                  shared haunted shell and theme
  package.json           workspace root
```

## Naming

- Packages: `@dead-air/<name>`.
- React components: PascalCase files (`PhoneFrame.tsx`).
- Engine modules: lowercase (`scam.ts`, `intent.ts`, `booking.ts`).
- CSS classes: `da-` prefix, BEM-ish (`da-phone__head`).
- Tests: `*.test.ts` beside the engine tests folder.

## Imports

- Cross-package imports use the package name.
- Within the engine, use relative imports without extensions.
- Apps never import engine internals; only the public `@dead-air/engine` entry.

## Where things go

- New scam signal: `packages/engine/src/scam.ts` plus a test.
- New intent: `packages/engine/src/intent.ts` plus a test.
- New shared visual: `packages/ui/src`.
- App-only layout: that app's `src/app.css`.

## Do not

- Do not duplicate engine logic inside an app.
- Do not edit generated `dist/` folders.
- Do not add `.kiro/` to `.gitignore`.
