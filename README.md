# Dispatch

A fast, offline-first desktop API client built with Electron, React and TypeScript. Everything works without an account; signing in adds team workspaces that sync in the background.

![A request with a JSON response and passing assertions, dark theme](docs/screenshots/request-dark.png)

## Screenshots

|                                                                                                           |                                                                                                  |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| ![POST request with a JSON body and the timing waterfall, light theme](docs/screenshots/timing-light.png) | ![Environment editor with a secret variable, dark theme](docs/screenshots/environments-dark.png) |
| Timing breakdown, light theme                                                                             | Environments with an encrypted secret                                                            |

The screenshots are of the real app sending requests to the local echo server (`pnpm dev:echo`). There is no GIF yet.

## Features

- **Requests:** every common method, query params kept in sync with the URL, headers, bodies (JSON, text, form URL-encoded, multipart with files, GraphQL), auth (basic, bearer, API key, inherited from the folder or collection), and per-request timeout, redirect and TLS settings. Requests are sent from the main process with `node:http`, so the response shows a real DNS, connect, TLS, waiting and download breakdown.
- **Responses:** a collapsible JSON tree (a framework-free `<json-viewer>` web component that handles 10 MB), raw view, headers, the timing waterfall, assertion results, what was actually sent, image preview, search, copy and save to file.
- **Response diff:** the Diff view compares a response with an earlier one of the same request from history: status, time, size, the headers that changed, and a line-by-line body diff (Myers' algorithm) with unchanged lines folded. JSON is pretty-printed first, and "Ignore key order" hides reordered keys. Both sides come from history, so secrets are masked the same way on each.
- **Collections:** a sidebar tree of collections, folders (any depth) and requests. Drag rows to reorder or move them, or use the `⋯` menu: new request here, new folder, rename, duplicate, delete, auth and variables, export. With the keyboard: `Alt+↑/↓` reorders, `F2` renames, `Delete` deletes, `←/→` collapses and expands.
- **Tabs and history:** open tabs, including unsaved drafts, survive a restart, and closing a tab with changes asks first. History keeps the last 500 sends (adjustable), with credentials masked.
- **Variables:** write `{{name}}` anywhere in a request. Values come from the active environment, then the collection's variables, then `Globals`. Dynamic variables: `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomEmail}}`. Variables in the URL, params and headers are highlighted green (resolved) or red (unresolved); hover to see their values, with secrets masked. The status bar warns about unresolved ones.
- **Secrets:** mark an environment variable as secret and its value is encrypted with the OS keychain (Electron `safeStorage`), kept out of the environments table, masked in history and logs, and never synced.
- **Assertions:** check the status, a header, a JSONPath value, the body text, the response time or the size after every send.
- **WebSockets:** choose `WS` as the method (or type a `ws://` or `wss://` URL) to connect. The handshake uses the request's params, headers, auth (including inherited auth), variables and TLS settings; a `Sec-WebSocket-Protocol` header picks subprotocols. The tab shows a live log of sent and received messages (text, JSON pretty-printed when opened, binary as hex) with times, sizes and close codes, and a composer for text or JSON messages with `{{variables}}`. Ctrl+Enter connects, or sends when connected. Messages are batched on their way to the window, so a fast server can't flood it, and the log keeps the last 2,000 entries. WebSocket requests can be saved in collections like any other; the collection runner and the Postman export skip them.
- **Request chaining:** the Capture tab saves values from a response (a JSONPath, a header, the status or the whole body) into variables after each send, so the next requests can use them as `{{name}}`, for example a login token. Values go into the active environment, or Globals when none is active. A variable that is secret stays secret, and the capture's Secret box creates new variables as secrets. Like assertions, captures are declarative: no script runs.
- **Collection runner:** "Run…" in a collection's or folder's `⋯` menu sends its saved requests in sidebar order with the active environment and shows each one's outcome, status, time and failed assertions, with a pass/fail summary. Values captured by one request are used by the ones after it, and a capture that finds nothing fails its request. "Stop on the first failure or error" ends the run early. The report can be saved as CSV or JSON, with secret values masked and the saved `{{variable}}` URLs kept instead of resolved ones.
- **Import / export:** import a Postman Collection v2.1 or Dispatch JSON file, or paste collection JSON or a cURL command into the Import dialog. Pasting a cURL command into the URL bar replaces the request. Export a collection as Dispatch JSON or Postman v2.1 from its menu.
- **Code snippets:** "Code" turns the current request into cURL, JavaScript fetch, axios or Python requests, with variables resolved and secrets masked unless you turn masking off.
- **GraphQL:** the GraphQL body type has "Fetch schema", which sends the introspection query with the request's headers and auth and caches the schema per URL; the query editor then autocompletes and validates. GraphQL `errors[]` in a response are listed above the body.
- **Accounts and workspaces:** sign in (password or emailed code) from the account button. "Personal (this device)" stays local; team workspaces sync. The workspace menu creates and joins workspaces and opens a workspace's members and activity panel, where owners invite people (an invite gives a `dispatch://invite/…` link), change roles and remove members. Viewers can browse but not edit. "Move to workspace…" moves a Personal collection into a workspace.
- **Sync:** changes are pushed 2 s after the last edit, every 60 s, and right away when another member's change arrives over Supabase Realtime. If someone else changed the same thing first, their version is kept and yours is saved next to it as "… (conflict copy)". The status bar shows whether you're synced, offline, syncing or have pending changes.
- **Settings** (`Ctrl+,` or the gear button): theme (match the system, dark or light), font size, timeout and TLS verification for new requests, how much history to keep, and your account.
- **Command palette:** `Ctrl+K` searches saved requests and actions (send, save, import, code snippet, switch environment or workspace, settings, …).
- **Updates:** installed builds download new releases in the background and offer "Restart to update".

## Keyboard shortcuts

| Keys         | Action                                   |
| ------------ | ---------------------------------------- |
| `Ctrl+Enter` | Send (WebSocket: connect, or send)       |
| `Esc`        | Cancel the running request               |
| `Ctrl+S`     | Save                                     |
| `Ctrl+T`     | New tab                                  |
| `Ctrl+W`     | Close tab (or `Delete` on a focused tab) |
| `Ctrl+Tab`   | Next tab (`Shift` for back)              |
| `Ctrl+L`     | Focus the URL                            |
| `Ctrl+K`     | Command palette                          |
| `Ctrl+,`     | Settings                                 |

On macOS, `Cmd` replaces `Ctrl`. Everything is reachable from the keyboard: tabs, trees and menus use ARIA roles with arrow-key navigation, and focus is always visible.

## Architecture

```mermaid
flowchart LR
  R["Renderer<br/>React, sandboxed"] -- "window.api<br/>(zod-validated IPC)" --> M["Main process<br/>HttpEngine · SQLite · SecretStore<br/>SyncEngine · updater"]
  M -- "user requests" --> X[("Any HTTP API")]
  M -- "push / pull<br/>Bearer JWT" --> S["Dispatch API<br/>Fastify REST + GraphQL"]
  M -- "sign-in, Realtime" --> SB["Supabase<br/>Auth · Postgres + RLS · Realtime"]
  S -- SQL --> SB
```

- **Offline first.** Everything is written to a local SQLite database before anything else happens. The app works fully when signed out or offline.
- **Requests never go through the server.** The desktop main process sends them; the backend never contacts URLs a user typed.
- **The server is small and stateless.** It checks Supabase JWTs, enforces roles, and applies sync pushes in one transaction per batch. Clients can read their own workspaces' rows (for Realtime) but can't write to Postgres directly.

## How sync works

1. Every synced row has a `version`, and local rows have a `dirty` flag that is set on each edit.
2. A sync first **pulls** everything newer than the last sequence number it saw, skipping rows the user has edited locally. Then it **pushes** dirty rows with the version each edit was based on.
3. The server applies a push in one transaction under a per-workspace lock and writes one `sync_events` row per batch. Supabase Realtime broadcasts that row to other members, whose apps pull right away.
4. If the server's version of a row moved on, the server keeps its row and returns it as a conflict. The app adopts the server's row and saves the local edit beside it as "… (conflict copy)", so nothing is lost. A copy whose folder was deleted goes into a "Conflict copies" collection.
5. Secret values are stripped before a push, and the server refuses any that slip through. Pulled environments keep the device's own secret values.
6. A failed sync retries after 5 s, doubling up to 5 minutes. Measured between two real clients: an edit appears on the other device in about 3.4–4 s from a local API to a Supabase project in Tokyo; most of that is the 2 s edit debounce.

## Security

- The renderer runs with `contextIsolation`, `sandbox` and `webSecurity` on and `nodeIntegration` off. It talks to the main process only through a typed `window.api` bridge; `ipcRenderer` is never exposed. Every IPC handler validates its input with zod and only answers the app's own page. Navigation, `window.open` and `<webview>` are blocked.
- Secret variables and the auth session are encrypted with Electron `safeStorage`. Secret values are masked in history, logs and code snippets, and never synced.
- The desktop build contains only public values (Supabase URL, anon key and API URL). The database URL and password are only ever in the server's environment, and the `service_role` key isn't used anywhere.
- The API verifies tokens against the project's JWKS, rate-limits per user, limits body sizes and GraphQL depth, turns introspection off in production, and redacts tokens and invite links in its logs. Row-level security is on for every table.
- `pnpm audit --prod` reports no known vulnerabilities in production dependencies (Fastify 5, Mercurius 16, zod 4).

## Requirements

- Node.js 22 LTS
- pnpm 9 on your `PATH`: run `corepack enable` (from an administrator terminal on Windows if it fails with `EPERM`), or `npm install -g pnpm@9`. The scripts call `pnpm` themselves, so `corepack pnpm <cmd>` alone isn't enough.

## Getting started

```sh
git clone <this repository> dispatch
cd dispatch
pnpm install
pnpm dev          # the desktop app with hot reload
```

Without a `.env` the app runs local-only: everything except sign-in and sync works. Two more things are useful while developing:

```sh
pnpm dev:echo     # local echo server on http://127.0.0.1:4555 (HTTPS on 4556), for trying requests
pnpm dev:server   # the backend API on http://127.0.0.1:4000 (needs .env, see below)
```

## Setting up Supabase

1. Create a project at [supabase.com](https://supabase.com). Copy `.env.example` to `.env` at the repo root.
2. Fill in, from the dashboard:
   - `SUPABASE_URL` and `VITE_SUPABASE_URL`: Project Settings → API → Project URL.
   - `VITE_SUPABASE_ANON_KEY`: the `anon` public key on the same page.
   - `DATABASE_URL`: Connect → Session pooler URI, with your database password. Use the session pooler (port 5432); with the transaction pooler (port 6543) prepared statements are switched off and every query is slower.
   - `VITE_API_BASE_URL`: where the API runs, `http://localhost:4000` locally.

   Never put the `service_role` key in `.env`; nothing needs it.

3. `pnpm db:push` applies `supabase/migrations` (tables, row-level security, the profile trigger and the Realtime publication) with the Supabase CLI. Docker isn't needed.
4. Optional: set `SUPABASE_TEST_DB_URL` (it can be the same as `DATABASE_URL`) to run the Postgres integration tests as part of `pnpm test`.
5. `pnpm dev:server` starts the API (OpenAPI docs at <http://127.0.0.1:4000/docs>, GraphQL at `/graphql`), and `pnpm dev` now shows "Sign in".

The app reads the `VITE_*` values at build time; real environment variables override them when it starts. `DISPATCH_CLOUD=off` forces local-only.

## The API (`apps/server`)

- **REST** under `/api/v1`: `health`, `me`, workspaces, invites, members, and `sync/push` / `sync/pull`. Every request except `health` needs `Authorization: Bearer <Supabase access token>`. Errors always look like `{ "error": { "code", "message", "field?" } }`.
- **GraphQL** at `/graphql`: `me`, `workspace(id)` with members, collections (with request and folder counts), activity and stats, plus `renameWorkspace` and `updateMemberRole`. Lookups are batched with DataLoader, so the query count doesn't grow with the number of collections. Depth is limited to 6.
- **Roles:** viewers pull and query, editors also push, owners also invite, change roles, remove members, and rename or delete the workspace.
- **Limits:** 100 requests a minute per user (10 for invites), 2 MB bodies (5 MB for push), 500 changes per push. Activity events older than 30 days are deleted daily.

## Deploying the API

The API is a plain Node service; no Docker needed. On [Render](https://render.com) (Web Service) or [Railway](https://railway.app):

| Setting           | Value                                                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build command     | `corepack enable && pnpm install --frozen-lockfile && pnpm --filter @dispatch/server build`                                                         |
| Start command     | `node apps/server/dist/index.js`                                                                                                                    |
| Health check path | `/api/v1/health`                                                                                                                                    |
| Environment       | `NODE_ENV=production`, `HOST=0.0.0.0`, `SUPABASE_URL`, `DATABASE_URL`, `APP_INVITE_BASE_URL=dispatch://invite` (`PORT` is provided by the platform) |

Pick a region close to your Supabase project: every push and pull makes a few round trips to the database. Then build the desktop app with `VITE_API_BASE_URL` set to the service's HTTPS URL.

## Releases and installers

- `pnpm package` builds an installer for the current OS into `apps/desktop/release/` (NSIS on Windows, DMG and zip on macOS, AppImage on Linux). Local builds don't check for updates.
- Pushing a tag such as `v0.2.0` (matching `apps/desktop/package.json`) runs `.github/workflows/release.yml`. It builds all three on GitHub's runners and publishes them, with the `latest*.yml` files electron-updater reads, as a GitHub Release. Installed apps check that feed 10 s after starting and every 6 hours. Set the repository variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_BASE_URL` for builds that can sign in.
- Builds are **unsigned** unless you add `CSC_LINK` and `CSC_KEY_PASSWORD` secrets, so Windows SmartScreen and macOS Gatekeeper warn when you first open them. On macOS, right-click the app and choose Open, and note that auto-update on macOS needs a signed build.
- `.github/workflows/ci.yml` runs lint, typecheck, unit tests and the build on every push and pull request, and the Playwright tests on Windows and Ubuntu, plus macOS on pushes to `main`.

## Scripts

| Script                                               | Does                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| `pnpm dev`                                           | Runs the desktop app in dev mode                              |
| `pnpm build`                                         | Builds every package and app                                  |
| `pnpm lint` / `pnpm format:check` / `pnpm typecheck` | Quality checks                                                |
| `pnpm test`                                          | Vitest in every package                                       |
| `pnpm test:e2e`                                      | Builds the desktop app and runs the Playwright Electron tests |
| `pnpm package`                                       | Builds an installer for the current OS                        |
| `pnpm dev:server`                                    | Runs the backend API with reload                              |
| `pnpm dev:echo`                                      | Runs the local echo server                                    |
| `pnpm db:push`                                       | Applies the Supabase migrations to `DATABASE_URL`             |

## Testing

- **Unit and integration** (`pnpm test`): the shared logic (variables, cURL, Postman, codegen, assertions), the JSON viewer, the HTTP engine against a real local echo server, IPC validation, the sync engine against the real server code with an in-memory repository, and the API's routes. The Postgres repository and RLS policies run against Supabase when `SUPABASE_TEST_DB_URL` is set.
- **End to end** (`pnpm test:e2e`): Playwright drives the built Electron app through the main flows, keyboard use, settings, and axe-core WCAG 2.1 AA checks in both themes. It also measures startup (under 2 s), the app's own overhead per request (under 15 ms) and a 2,000-item sidebar; those are skipped on CI runners.
- **Against real services** (skipped unless configured): `tests/e2e/live-sync.spec.ts` runs two app instances as two Supabase users (`DISPATCH_LIVE_MAX_LATENCY_MS` sets how long an edit may take to arrive, 4 s by default), and `tests/e2e/installed.spec.ts` checks an installed build (`DISPATCH_APP_EXE`), including a `dispatch://` link opened by Windows.

## Layout

```
apps/desktop          Electron app (main, preload, renderer) and installer config
apps/server           backend API (Fastify REST + Mercurius GraphQL)
supabase/migrations   database schema, RLS policies and triggers
packages/shared       zod schemas and pure shared logic
packages/json-viewer  framework-free <json-viewer> web component
tests/echo-server     local HTTP/HTTPS/GraphQL server for engine and e2e tests
tests/e2e             Playwright Electron tests
docs/                 architecture, decisions, screenshots and pending verification
.github/workflows     CI and release
```

## Local data

Everything is stored in `dispatch.db` inside the app's user data folder (`%APPDATA%\Dispatch` for installed builds on Windows, `%APPDATA%\@dispatch\desktop` in development). The database is SQLite running in WASM (`sql.js`); it's saved after every change through a temp file and a rename, so a crash never leaves a half-written file. Synced rows carry a version and a dirty flag, and the last pulled sequence number is kept per workspace. Signing in as a different user removes the previous user's workspace data, and leaving a workspace removes its local copy. Secret values live encrypted in the `kv` table under `secret:` keys; if the OS can't encrypt (some Linux setups) they are kept only until the app closes, and the environment editor says so.
