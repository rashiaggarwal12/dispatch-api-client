# Dispatch

A fast, offline-first desktop API client built with Electron, React and TypeScript.

> Work in progress. Done so far: the HTTP engine, a full request builder (params, headers, every body type, auth, settings, assertions), a response viewer (JSON tree, raw, headers, timing waterfall, assertion results, image preview), tabs that survive restarts, local history, collections with folders and drag-and-drop, environments with encrypted secret variables, Postman v2.1 and cURL import, Dispatch/Postman export, code snippets, GraphQL mode with schema introspection, a command palette, and the backend API (REST + GraphQL, sync push/pull) for team workspaces. The desktop app doesn't talk to the backend yet.

## Features

- **Collections:** a sidebar tree of collections, folders (any depth) and requests. Drag rows to reorder or move them, or use the `⋯` menu: new request here, new folder, rename, duplicate, delete, auth and variables, export. With the keyboard: `Alt+↑/↓` reorders, `F2` renames, `Delete` deletes, `←/→` collapses and expands.
- **Variables:** write `{{name}}` anywhere in a request. Values come from the active environment, then the collection's variables, then `Globals`. Dynamic variables: `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomEmail}}`. Variables in the URL, params and headers are highlighted green (resolved) or red (unresolved); hover to see their values, with secrets masked. The status bar warns about unresolved ones.
- **Secrets:** mark an environment variable as secret and its value is encrypted with the OS keychain (Electron `safeStorage`), kept out of the environments table, masked in history and logs, and never synced.
- **Assertions:** check the status, a header, a JSONPath value, the body text, the response time or the size after every send. Results show in the response pane.
- **Import / export:** Import a Postman Collection v2.1 or Dispatch JSON file, or paste collection JSON or a cURL command into the Import dialog. Pasting a cURL command into the URL bar replaces the request. Export a collection as Dispatch JSON or Postman v2.1 from its menu.
- **Code snippets:** "Code" turns the current request into cURL, JavaScript fetch, axios or Python requests, with variables resolved and secrets masked unless you turn masking off.
- **GraphQL:** the GraphQL body type has "Fetch schema", which sends the introspection query with the request's headers and auth and caches the schema per URL; the query editor then autocompletes and validates. GraphQL `errors[]` in a response are listed above the body.
- **Command palette:** `Ctrl+K` searches saved requests and actions (send, save, import, code snippet, switch environment, …).

## Keyboard shortcuts

| Keys         | Action                      |
| ------------ | --------------------------- |
| `Ctrl+Enter` | Send                        |
| `Esc`        | Cancel the running request  |
| `Ctrl+S`     | Save                        |
| `Ctrl+T`     | New tab                     |
| `Ctrl+W`     | Close tab                   |
| `Ctrl+Tab`   | Next tab (`Shift` for back) |
| `Ctrl+L`     | Focus the URL               |
| `Ctrl+K`     | Command palette             |

On macOS, `Cmd` replaces `Ctrl`.

## Requirements

- Node.js 22 LTS
- pnpm (through corepack: `corepack enable`, or run any command as `corepack pnpm <cmd>`)

## Getting started

```sh
pnpm install
pnpm dev          # desktop app with hot reload
pnpm dev:echo     # local echo server on http://127.0.0.1:4555 (HTTPS on 4556)
pnpm dev:server   # backend API on http://127.0.0.1:4000 (needs .env, see below)
```

## Backend (`apps/server`)

Fastify + Mercurius on a hosted Supabase project (no Docker needed).

1. Create a Supabase project. Copy `.env.example` to `.env` at the repo root and fill in `SUPABASE_URL` (Project Settings → API) and `DATABASE_URL` (Connect → Session pooler URI, with your database password). Never put the `service_role` key in `.env`; the server doesn't need it.
2. `pnpm db:push` applies `supabase/migrations` to that database with the Supabase CLI.
3. `pnpm dev:server` starts the API. OpenAPI docs are at <http://127.0.0.1:4000/docs>, GraphQL at `/graphql`.

What it serves:

- **REST** under `/api/v1`: `health`, `me`, workspaces, invites, members, and `sync/push` / `sync/pull`. Every request except `health` needs `Authorization: Bearer <Supabase access token>`; tokens are checked against the project's JWKS. Errors always look like `{ "error": { "code", "message", "field?" } }`.
- **GraphQL** at `/graphql`: `me`, `workspace(id)` with members, collections (with request and folder counts), activity and stats, plus `renameWorkspace` and `updateMemberRole`. Lookups are batched with DataLoader, so the query count doesn't grow with the number of collections. Depth is limited to 6, and introspection is off in production.
- **Roles:** viewers pull and query, editors also push, owners also invite, change roles, remove members, and rename or delete the workspace.
- **Sync:** a push holds up to 500 changes and is applied in one transaction; rows whose version doesn't match come back as conflicts. Secret variable values are rejected, so they never reach the server. Each push writes one activity event, and events older than 30 days are deleted daily.
- **Limits:** 100 requests a minute per user (10 for invites), 2 MB bodies (5 MB for push).

The database has row-level security on every table: members can read their own workspaces' rows (for Realtime), and clients can't write anything directly.

## Scripts

| Script                                               | Does                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------- |
| `pnpm dev`                                           | Runs the desktop app in dev mode                              |
| `pnpm build`                                         | Builds every package and app                                  |
| `pnpm lint` / `pnpm format:check` / `pnpm typecheck` | Quality checks                                                |
| `pnpm test`                                          | Vitest in every package                                       |
| `pnpm test:e2e`                                      | Builds the desktop app and runs the Playwright Electron tests |
| `pnpm dev:server`                                    | Runs the backend API with reload                              |
| `pnpm db:push`                                       | Applies the Supabase migrations to `DATABASE_URL`             |

## Layout

```
apps/desktop          Electron app (main, preload, renderer)
apps/server           backend API (Fastify REST + Mercurius GraphQL)
supabase/migrations   database schema, RLS policies and triggers
packages/shared       zod schemas and pure shared logic
packages/json-viewer  framework-free <json-viewer> web component
tests/echo-server     local HTTP/HTTPS/GraphQL server for engine and e2e tests
tests/e2e             Playwright Electron tests
docs/                 decisions and pending verification notes
```

## Local data

Everything is stored locally in `dispatch.db` inside the app's user data folder (on Windows `%APPDATA%\@dispatch\desktop`). The database is SQLite running in WASM (`sql.js`); it's saved after every change through a temp file and a rename, so a crash never leaves a half-written file. History keeps the last 500 sends, with credentials, sensitive headers and secret variable values masked. Secret values themselves live encrypted in the `kv` table under `secret:` keys; if the OS can't encrypt (some Linux setups) they are kept only until the app closes, and the environment editor says so.

## Security

The renderer runs with `contextIsolation`, `sandbox` and `webSecurity` on and `nodeIntegration` off. It talks to the main process only through a typed `window.api` bridge, and every IPC handler validates its input with zod. Navigation and `window.open` are blocked.
