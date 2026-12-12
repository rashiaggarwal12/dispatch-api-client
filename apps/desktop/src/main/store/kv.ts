import type { LocalDb } from "./db";

/** Small key/value settings (open tabs, preferences), stored as JSON. */
export class KvRepo {
  constructor(private readonly db: LocalDb) {}

  get<T>(key: string): T | undefined {
    const row = this.db.get<{ value: string }>("SELECT value FROM kv WHERE key = ?", [key]);
    if (!row) return undefined;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return undefined;
    }
  }

  set(key: string, value: unknown): void {
    this.db.run(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, JSON.stringify(value)],
    );
  }

  /** Keys that start with `prefix`. */
  keys(prefix: string): string[] {
    const escaped = prefix.replace(/[\\%_]/g, (c) => `\\${c}`);
    return this.db
      .all<{ key: string }>("SELECT key FROM kv WHERE key LIKE ? ESCAPE '\\'", [`${escaped}%`])
      .map((r) => r.key);
  }

  delete(key: string): void {
    this.db.run("DELETE FROM kv WHERE key = ?", [key]);
  }
}
