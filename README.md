# Dispatch

A fast, offline-first desktop API client built with Electron, React and TypeScript.

> Work in progress. Phase 1 so far: monorepo foundation, the HTTP engine and a minimal request UI.

## Requirements

- Node.js 22 LTS
- pnpm (through corepack: `corepack enable`, or run any command as `corepack pnpm <cmd>`)

## Getting started

```sh
pnpm install
pnpm dev          # desktop app with hot reload
pnpm dev:echo     # local echo server on http://127.0.0.1:4555 (HTTPS on 4556)
```

## Scripts

| Script                                               | Does                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| `pnpm dev`                                           | Runs the desktop app in dev mode                              |
| `pnpm build`                                         | Builds every package and app                                  |
| `pnpm lint` / `pnpm format:check` / `pnpm typecheck` | Quality checks                                                |
| `pnpm test`                                          | Vitest in every package                                       |
| `pnpm test:e2e`                                      | Builds the desktop app and runs the Playwright Electron tests |

## Layout

```
apps/desktop          Electron app (main, preload, renderer)
packages/shared       zod schemas and pure shared logic
tests/echo-server     local HTTP/HTTPS/GraphQL server for engine and e2e tests
tests/e2e             Playwright Electron tests
docs/                 decisions and pending verification notes
```

## Security

The renderer runs with `contextIsolation`, `sandbox` and `webSecurity` on and `nodeIntegration` off. It talks to the main process only through a typed `window.api` bridge, and every IPC handler validates its input with zod. Navigation and `window.open` are blocked.
