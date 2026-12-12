/** Numbered schema migrations for the local database. Never edit one that has shipped. */
export const MIGRATIONS: { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
CREATE TABLE items (
  id TEXT PRIMARY KEY, workspace_id TEXT, parent_id TEXT, kind TEXT NOT NULL,
  name TEXT NOT NULL, sort_order REAL NOT NULL, data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_items_parent ON items(parent_id);
CREATE INDEX idx_items_ws ON items(workspace_id);

CREATE TABLE environments (
  id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT NOT NULL, data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE history (
  id TEXT PRIMARY KEY, executed_at TEXT NOT NULL, method TEXT NOT NULL, url TEXT NOT NULL,
  status INTEGER, duration_ms INTEGER, request TEXT NOT NULL, response_summary TEXT NOT NULL
);
CREATE INDEX idx_history_time ON history(executed_at DESC);

CREATE TABLE sync_state (workspace_id TEXT PRIMARY KEY, last_seq INTEGER NOT NULL DEFAULT 0);
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`,
  },
];
