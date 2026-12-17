import type { ExecutionResult, RequestDef } from "@dispatch/shared";
import type { HistoryEntry, HistoryListInput, HistorySummary } from "../../common/schemas";
import type { LocalDb } from "./db";

/** History keeps at most this many bytes of each response body. */
export const HISTORY_BODY_BYTES = 1024 * 1024;
export const DEFAULT_HISTORY_LIMIT = 500;

type HistoryRow = {
  id: string;
  executed_at: string;
  method: string;
  url: string;
  status: number | null;
  duration_ms: number | null;
  request: string;
  response_summary: string;
};

function summary(row: HistoryRow): HistorySummary {
  return {
    id: row.id,
    executedAt: row.executed_at,
    method: row.method,
    url: row.url,
    status: row.status,
    durationMs: row.duration_ms,
  };
}

/** Cap the stored body at 1 MB. */
export function capResultForHistory(result: ExecutionResult): HistoryEntry["result"] {
  if (!result.response) return result;
  const body = Buffer.from(result.response.bodyBase64, "base64");
  if (body.length <= HISTORY_BODY_BYTES) return result;
  return {
    ...result,
    bodyCutForHistory: true,
    response: {
      ...result.response,
      bodyBase64: body.subarray(0, HISTORY_BODY_BYTES).toString("base64"),
    },
  };
}

/** Local execution history (never synced). */
export class HistoryRepo {
  constructor(private readonly db: LocalDb) {}

  /**
   * Add an entry and drop the oldest ones beyond `limit`. The caller is responsible for masking
   * secrets in `request` and `result` first.
   */
  add(request: RequestDef, result: ExecutionResult, limit = DEFAULT_HISTORY_LIMIT): HistorySummary {
    const stored = capResultForHistory(result);
    const row: HistoryRow = {
      id: result.executionId,
      executed_at: new Date().toISOString(),
      method: request.method,
      url: result.request.url || request.url,
      status: result.response?.status ?? null,
      duration_ms: result.timing ? Math.round(result.timing.total) : null,
      request: JSON.stringify(request),
      response_summary: JSON.stringify(stored),
    };
    this.db.transaction(() => {
      this.db.run(
        `INSERT OR REPLACE INTO history (id, executed_at, method, url, status, duration_ms, request, response_summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id,
          row.executed_at,
          row.method,
          row.url,
          row.status,
          row.duration_ms,
          row.request,
          row.response_summary,
        ],
      );
      this.trim(limit);
    });
    return summary(row);
  }

  /** Keep only the newest `limit` entries. */
  trim(limit: number): void {
    this.db.run(
      `DELETE FROM history WHERE id NOT IN (
         SELECT id FROM history ORDER BY executed_at DESC, rowid DESC LIMIT ?
       )`,
      [limit],
    );
  }

  /** Newest first, optionally filtered by URL text and method. */
  list(input: HistoryListInput = {}): HistorySummary[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    const query = input?.query?.trim();
    if (query) {
      where.push("(url LIKE ? ESCAPE '\\' OR method LIKE ? ESCAPE '\\')");
      const like = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      params.push(like, like);
    }
    if (input?.method) {
      where.push("method = ?");
      params.push(input.method);
    }
    params.push(input?.limit ?? DEFAULT_HISTORY_LIMIT);
    return this.db
      .all<HistoryRow>(
        `SELECT id, executed_at, method, url, status, duration_ms, '' AS request, '' AS response_summary
         FROM history ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY executed_at DESC, rowid DESC LIMIT ?`,
        params,
      )
      .map(summary);
  }

  get(id: string): HistoryEntry | undefined {
    const row = this.db.get<HistoryRow>("SELECT * FROM history WHERE id = ?", [id]);
    if (!row) return undefined;
    const request = JSON.parse(row.request) as Partial<RequestDef>;
    return {
      ...summary(row),
      // Entries from before request chaining and WebSockets have no captures or protocol.
      request: {
        ...request,
        protocol: request.protocol ?? "http",
        captures: request.captures ?? [],
      } as RequestDef,
      result: JSON.parse(row.response_summary) as HistoryEntry["result"],
    };
  }

  clear(): void {
    this.db.run("DELETE FROM history");
  }

  count(): number {
    return this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM history")?.n ?? 0;
  }
}
