import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import { MIGRATIONS } from "./migrations";

export type Row = Record<string, SqlValue>;
export type Params = SqlValue[] | Record<string, SqlValue>;

let sqlJs: Promise<initSqlJs.SqlJsStatic> | null = null;

function loadSqlJs(): Promise<initSqlJs.SqlJsStatic> {
  sqlJs ??= initSqlJs();
  return sqlJs;
}

/**
 * SQLite through sql.js (WASM). The database lives in memory and is written to disk after every
 * committed write. Each save goes to a temp file that is then renamed over the real one, so a
 * crash mid-save leaves the previous file intact.
 */
export class LocalDb {
  private depth = 0;

  private constructor(
    private readonly db: Database,
    private readonly filePath: string | null,
  ) {}

  /** Open (or create) the database at `filePath`, or an in-memory one for `null`. */
  static async open(filePath: string | null): Promise<LocalDb> {
    const SQL = await loadSqlJs();
    let bytes: Uint8Array | undefined;
    if (filePath && existsSync(filePath)) bytes = readFileSync(filePath);
    const db = new LocalDb(new SQL.Database(bytes), filePath);
    db.db.run("PRAGMA foreign_keys = ON");
    db.migrate();
    return db;
  }

  /** Run numbered migrations that haven't been applied yet, each in its own transaction. */
  private migrate(): void {
    this.db.run("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)");
    const applied = new Set(
      this.all<{ version: number }>("SELECT version FROM schema_migrations").map((r) => r.version),
    );
    for (const m of MIGRATIONS) {
      if (applied.has(m.version)) continue;
      this.transaction(() => {
        this.db.exec(m.sql);
        this.db.run("INSERT INTO schema_migrations (version) VALUES (?)", [m.version]);
      });
    }
  }

  get migrationVersion(): number {
    return (
      this.get<{ v: number | null }>("SELECT MAX(version) AS v FROM schema_migrations")?.v ?? 0
    );
  }

  all<T = Row>(sql: string, params: Params = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const out: T[] = [];
      while (stmt.step()) out.push(stmt.getAsObject() as T);
      return out;
    } finally {
      stmt.free();
    }
  }

  get<T = Row>(sql: string, params: Params = []): T | undefined {
    return this.all<T>(sql, params)[0];
  }

  /** Run a write statement. Outside a transaction it is saved to disk straight away. */
  run(sql: string, params: Params = []): number {
    if (this.depth === 0) return this.transaction(() => this.run(sql, params));
    this.db.run(sql, params);
    return this.db.getRowsModified();
  }

  /** Run `fn` atomically. Nested calls join the outer transaction. */
  transaction<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try {
        return fn();
      } finally {
        this.depth--;
      }
    }
    this.db.run("BEGIN");
    this.depth = 1;
    try {
      const result = fn();
      this.db.run("COMMIT");
      this.depth = 0;
      this.persist();
      return result;
    } catch (err) {
      this.depth = 0;
      this.db.run("ROLLBACK");
      throw err;
    }
  }

  private persist(): void {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, this.db.export());
    try {
      renameSync(tmp, this.filePath);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}
