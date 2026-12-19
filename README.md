# Dispatch

A desktop API client for REST, GraphQL and WebSocket APIs, built with Electron, React and TypeScript.

It works fully offline without an account. Signing in adds team workspaces that sync between devices.

**[Download for Windows](https://github.com/rashiaggarwal12/dispatch-api-client/releases/latest)**

The installer is unsigned, so Windows may show a warning. Click **More info**, then **Run anyway**.

![A request with a JSON response and passing assertions, dark theme](docs/screenshots/request-dark.png)

| ![POST request with the timing breakdown, light theme](docs/screenshots/timing-light.png) | ![Environment editor with a secret variable, dark theme](docs/screenshots/environments-dark.png) |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Timing breakdown                                                                          | Environments with an encrypted secret                                                            |

## Features

**Sending requests**

- All common HTTP methods, query params, headers, auth (basic, bearer, API key) and bodies: JSON, text, form, multipart with files and GraphQL.
- GraphQL schema fetching, with autocomplete and validation in the query editor.
- WebSockets: connect, send text or JSON messages, and watch a live message log.
- A timing breakdown for every response: DNS, connect, TLS, waiting and download.

**Working with responses**

- A collapsible JSON tree that stays smooth on large documents, plus raw view, headers, search and save to file.
- Assertions on the status, headers, JSON values, body text, time or size.
- A diff view that compares a response with an earlier one from history.

**Organising work**

- Collections and folders in a sidebar, with drag and drop and keyboard control.
- Environments and `{{variables}}`, with secret values encrypted by the OS keychain.
- Request chaining: save a value from one response (like a login token) and use it in the next request.
- A collection runner that sends every request in a folder and exports a CSV or JSON report.
- History, tabs that survive a restart, and a command palette (`Ctrl+K`).
- Import from Postman or cURL, export to Postman, and code snippets for cURL, fetch, axios and Python.

**Teams**

- Sign in to create workspaces, invite people and give them owner, editor or viewer roles.
- Changes sync in the background. If two people edit the same thing, both versions are kept.

## Tech stack

| Part        | Built with                                                      |
| ----------- | --------------------------------------------------------------- |
| Desktop app | Electron, React, TypeScript, Zustand, CodeMirror, SQLite (WASM) |
| API         | Node.js, Fastify, GraphQL (Mercurius), Zod                      |
| Database    | Supabase: Postgres with row-level security, Auth, Realtime      |
| Testing     | Vitest, Playwright, axe-core                                    |
| CI/CD       | GitHub Actions, electron-builder                                |

## Getting started

You need Node.js 22 and pnpm 9 (`corepack enable`, or `npm install -g pnpm@9`).

```sh
git clone https://github.com/rashiaggarwal12/dispatch-api-client.git
cd dispatch-api-client
pnpm install
pnpm dev
```

That runs the app in local-only mode, where everything except sign-in and sync works. To try requests against a local test server, run `pnpm dev:echo` in another terminal and send requests to `http://127.0.0.1:4555/echo`.

### Turning on sign-in and sync (optional)

1. Create a project at [supabase.com](https://supabase.com) and copy `.env.example` to `.env`.
2. Fill in the project URL, the `anon` key and the session pooler database URL from the Supabase dashboard. Never add the `service_role` key; nothing needs it.
3. Run `pnpm db:push` to create the tables and security policies.
4. Run `pnpm dev:server` to start the API, then `pnpm dev`. The app now shows "Sign in".

### Scripts

| Command                       | What it does                      |
| ----------------------------- | --------------------------------- |
| `pnpm dev`                    | Run the desktop app               |
| `pnpm dev:server`             | Run the API                       |
| `pnpm dev:echo`               | Run the local test server         |
| `pnpm test`                   | Unit and integration tests        |
| `pnpm test:e2e`               | End-to-end tests on the built app |
| `pnpm lint`, `pnpm typecheck` | Code checks                       |
| `pnpm package`                | Build an installer for your OS    |

## How it works

```mermaid
flowchart LR
  R["Renderer<br/>React, sandboxed"] -- "typed, validated IPC" --> M["Main process<br/>HTTP engine · SQLite · secrets · sync"]
  M -- "your requests" --> X[("Any API")]
  M -- "sync" --> S["Dispatch API<br/>Fastify REST + GraphQL"]
  M -- "sign-in, live updates" --> SB["Supabase"]
  S --> SB
```

- **Offline first.** Every change is saved to a local SQLite database first, so the app works with no network.
- **Requests go straight from your machine.** The main process sends them with Node's `http` module, which is how it gets real timing data. The Dispatch server never sees the URLs you call.
- **Sync uses versions, not timestamps.** Each edit records the version it was based on. If someone else changed the same item first, the server keeps their version and the app saves yours next to it as a "conflict copy", so no work is lost. Supabase Realtime tells other devices to pull straight away.

## Security

- The React app runs in a sandbox with no Node.js access. It can only call a small typed API, and every message it sends to the main process is validated with Zod.
- Secret variables are encrypted with the OS keychain, masked in history, logs and code snippets, and never synced.
- The app contains only public keys. Database credentials live only on the server, and every table has row-level security.
- The API checks Supabase tokens, enforces roles, rate-limits each user and limits request sizes and GraphQL query depth.

## Performance

Measured on a 2017 laptop (Intel Core i7-7600U, 16 GB RAM, Windows 10), using the production build.

| What                                    | Result                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| Start-up to a usable window             | 1.4–1.5 s                                                                     |
| Time the app adds to each request       | 6–9 ms                                                                        |
| JSON tree with a 14 MB document         | first rows in ~1 ms, no freeze over 10 ms                                     |
| 4.5 MB JSON response, from Send to tree | ~205 ms                                                                       |
| Sidebar with 2,000 requests             | scrolls at ~60 fps                                                            |
| An edit reaching a teammate's device    | ~3.4–4 s with a local API (2 s of it is a deliberate wait for typing to stop) |

The JSON tree draws 500 rows at a time and loads more as you expand, which keeps the window responsive. Responses over 5 MB open as plain text.

## Testing

- **534 unit and integration tests** (Vitest) cover the shared logic, the JSON viewer, the HTTP and WebSocket engines, sync and the API.
- **22 end-to-end tests** (Playwright) drive the real app, including accessibility checks (WCAG 2.1 AA) in light and dark themes.
- CI runs everything on Windows, macOS and Linux on every push.
- Line coverage: 99.6% for shared logic, 99.0% for the JSON viewer, 90.2% for the API and 89.8% for the desktop main process.

## Deploying

**The API** is a plain Node.js service, hosted on [Render](https://dispatch-api-nct7.onrender.com/docs). The free plan sleeps when idle, so the first request can take about 50 seconds. To host your own, use:

- Build: `corepack enable && pnpm install --frozen-lockfile --prod=false --filter "@dispatch/server..." && pnpm --filter @dispatch/server build`
- Start: `node apps/server/dist/index.js`
- Health check: `/api/v1/health`
- Environment: `NODE_ENV=production`, `HOST=0.0.0.0`, `SUPABASE_URL`, `DATABASE_URL`

**The desktop app:** pushing a version tag like `v0.2.0` builds the Windows installer and publishes it as a GitHub Release. Installed apps update themselves from there. The installer is unsigned, so Windows shows a warning the first time you open it. On macOS and Linux, run the app from source with `pnpm dev`.

## Project layout

```
apps/desktop          the Electron app
apps/server           the API
packages/shared       logic shared by both (schemas, variables, import/export, diff)
packages/json-viewer  the JSON tree component
supabase/migrations   database tables and security policies
tests/e2e             end-to-end tests
tests/echo-server     local server used by the tests
```
