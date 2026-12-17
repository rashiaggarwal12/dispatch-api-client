import { useEffect, useMemo, useState } from "react";
import {
  bodyLinesForDiff,
  collapseUnchanged,
  diffHeaders,
  diffLines,
  diffStats,
  HttpMethodSchema,
  type DiffLine,
  type ExecutionResult,
} from "@dispatch/shared";
import type { HistoryEntry, HistorySummary } from "../../../../common/schemas";
import { errorMessage } from "../../lib/errors";
import { decodeBase64Bytes, formatBytes, formatMs } from "../../lib/format";
import { classifyBody } from "./body";
import styles from "./ResponseDiff.module.css";

/** Rows rendered at most, so a huge diff can't freeze the window. */
const MAX_ROWS = 2_000;

type Side = {
  status: number;
  statusText: string;
  headers: [string, string][];
  bytes: Uint8Array;
  text: string;
  json: boolean;
  binary: boolean;
  timeMs: number | undefined;
  sizeBytes: number;
  cut: boolean;
};

function sideOf(result: HistoryEntry["result"] | ExecutionResult): Side | null {
  const res = result.response;
  if (!res) return null;
  const bytes = decodeBase64Bytes(res.bodyBase64);
  const kind = classifyBody(res.contentType, bytes);
  return {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
    bytes,
    text: kind === "image" || kind === "binary" ? "" : new TextDecoder().decode(bytes),
    json: kind === "json",
    binary: kind === "image" || kind === "binary",
    timeMs: result.timing?.total,
    sizeBytes: res.sizeBytes.body,
    cut: "bodyCutForHistory" in result && result.bodyCutForHistory === true,
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function signed(n: number, format: (n: number) => string): string {
  if (n === 0) return "no change";
  return `${n > 0 ? "+" : "−"}${format(Math.abs(n))}`;
}

function optionLabel(s: HistorySummary): string {
  const when = new Date(s.executedAt).toLocaleString();
  const time = s.durationMs !== null ? ` · ${formatMs(s.durationMs)}` : "";
  return `${when} · ${s.status ?? "error"}${time}`;
}

function Row({ line }: { line: DiffLine }): JSX.Element {
  const sign = line.type === "add" ? "+" : line.type === "remove" ? "−" : "";
  const said = line.type === "add" ? "Added: " : line.type === "remove" ? "Removed: " : "";
  return (
    <tr data-type={line.type} data-testid="diff-line">
      <td className={styles.num}>{line.type !== "add" ? line.oldNo : ""}</td>
      <td className={styles.num}>{line.type !== "remove" ? line.newNo : ""}</td>
      <td className={styles.sign} aria-hidden="true">
        {sign}
      </td>
      <td className={styles.code}>
        {said && <span className={styles.srOnly}>{said}</span>}
        {line.text}
      </td>
    </tr>
  );
}

/**
 * Compare this response with an earlier one of the same request from history. Both sides come
 * from history, so secrets are masked the same way on each and never show up as changes.
 */
export function ResponseDiff({ result }: { result: ExecutionResult }): JSX.Element {
  const [candidates, setCandidates] = useState<HistorySummary[] | null>(null);
  const [current, setCurrent] = useState<HistoryEntry | null>(null);
  const [otherId, setOtherId] = useState<string | null>(null);
  const [other, setOther] = useState<HistoryEntry | null>(null);
  const [sortKeys, setSortKeys] = useState(true);
  const [ignoreVolatile, setIgnoreVolatile] = useState(true);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setCandidates(null);
    setError(null);
    void (async () => {
      try {
        const self = await window.api.history.get(result.executionId);
        const method = HttpMethodSchema.safeParse(result.request.method);
        const list = await window.api.history.list({
          ...(method.success ? { method: method.data } : {}),
          limit: 1000,
        });
        const url = self?.url ?? result.request.url;
        const found = list.filter(
          (s) => s.id !== result.executionId && s.url === url && s.status !== null,
        );
        if (!live) return;
        setCurrent(self ?? null);
        setCandidates(found);
        setOtherId(found[0]?.id ?? null);
      } catch (err) {
        if (live) setError(errorMessage(err));
      }
    })();
    return () => {
      live = false;
    };
  }, [result.executionId, result.request.method, result.request.url]);

  useEffect(() => {
    let live = true;
    setOther(null);
    setExpanded(new Set());
    if (!otherId) return;
    void window.api.history
      .get(otherId)
      .then((entry) => {
        if (live) setOther(entry ?? null);
      })
      .catch((err: unknown) => {
        if (live) setError(errorMessage(err));
      });
    return () => {
      live = false;
    };
  }, [otherId]);

  const before = useMemo(() => (other ? sideOf(other.result) : null), [other]);
  // A result that isn't in history (it was cleared) is compared as it came in.
  const after = useMemo(() => sideOf(current?.result ?? result), [current, result]);

  const body = useMemo(() => {
    if (!before || !after) return null;
    if (before.binary || after.binary) {
      return { kind: "binary" as const, same: sameBytes(before.bytes, after.bytes) };
    }
    const json = before.json && after.json;
    const lines = diffLines(
      bodyLinesForDiff(before.text, { json, sortKeys }),
      bodyLinesForDiff(after.text, { json, sortKeys }),
    );
    if (!lines) return { kind: "too-different" as const };
    return {
      kind: "text" as const,
      json,
      stats: diffStats(lines),
      rows: collapseUnchanged(lines),
    };
  }, [before, after, sortKeys]);

  const headers = useMemo(
    () => (before && after ? diffHeaders(before.headers, after.headers, { ignoreVolatile }) : []),
    [before, after, ignoreVolatile],
  );

  if (error) return <p className={styles.error}>{error}</p>;
  if (candidates === null) return <p className={styles.muted}>Loading history…</p>;
  if (candidates.length === 0) {
    return (
      <p className={styles.muted} data-testid="diff-empty">
        There is no earlier response to this request in history yet. Send it again to compare the
        two.
      </p>
    );
  }

  let rendered = 0;
  const rows: JSX.Element[] = [];
  if (body?.kind === "text") {
    body.rows.forEach((row, i) => {
      if (rendered >= MAX_ROWS) return;
      if (row.type !== "skip") {
        rendered++;
        rows.push(<Row key={i} line={row} />);
      } else if (expanded.has(i)) {
        row.lines.slice(0, MAX_ROWS - rendered).forEach((line, j) => {
          rows.push(<Row key={`${i}-${j}`} line={line} />);
        });
        rendered += row.lines.length;
      } else {
        rendered++;
        rows.push(
          <tr key={i} className={styles.skip}>
            <td colSpan={4}>
              <button
                type="button"
                className={styles.expand}
                onClick={() => setExpanded((s) => new Set(s).add(i))}
              >
                Show {row.count} unchanged lines
              </button>
            </td>
          </tr>,
        );
      }
    });
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <label className={styles.picker}>
          <span>Compare with</span>
          <select
            aria-label="Earlier response to compare with"
            value={otherId ?? ""}
            onChange={(e) => setOtherId(e.target.value)}
          >
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {optionLabel(c)}
              </option>
            ))}
          </select>
        </label>
        {body?.kind === "text" && body.json && (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={sortKeys}
              onChange={(e) => setSortKeys(e.target.checked)}
            />
            Ignore key order
          </label>
        )}
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={ignoreVolatile}
            onChange={(e) => setIgnoreVolatile(e.target.checked)}
          />
          Hide headers that change every time (Date, Age, …)
        </label>
      </div>

      {!before || !after ? (
        <p className={styles.muted}>Loading…</p>
      ) : (
        <>
          <dl className={styles.summary} data-testid="diff-summary">
            <div>
              <dt>Status</dt>
              <dd data-changed={before.status !== after.status}>
                {before.status === after.status
                  ? `${after.status} ${after.statusText} (same)`
                  : `${before.status} ${before.statusText} → ${after.status} ${after.statusText}`}
              </dd>
            </div>
            {before.timeMs !== undefined && after.timeMs !== undefined && (
              <div>
                <dt>Time</dt>
                <dd>
                  {formatMs(before.timeMs)} → {formatMs(after.timeMs)} (
                  {signed(Math.round(after.timeMs - before.timeMs), formatMs)})
                </dd>
              </div>
            )}
            <div>
              <dt>Size</dt>
              <dd>
                {formatBytes(before.sizeBytes)} → {formatBytes(after.sizeBytes)} (
                {signed(after.sizeBytes - before.sizeBytes, formatBytes)})
              </dd>
            </div>
          </dl>

          <h3 className={styles.heading}>Headers</h3>
          {headers.length === 0 ? (
            <p className={styles.muted}>No header changes.</p>
          ) : (
            <table className={styles.headers} aria-label="Header differences">
              <thead>
                <tr>
                  <th>Header</th>
                  <th>Before</th>
                  <th>After</th>
                </tr>
              </thead>
              <tbody>
                {headers.map((h) => (
                  <tr key={h.name} data-testid="header-change">
                    <td>{h.name}</td>
                    <td>{h.before ?? <span className={styles.muted}>(none)</span>}</td>
                    <td>{h.after ?? <span className={styles.muted}>(none)</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3 className={styles.heading}>
            Body
            {body?.kind === "text" && (
              <span className={styles.stats} data-testid="diff-stats">
                {body.stats.added === 0 && body.stats.removed === 0
                  ? "identical"
                  : `+${body.stats.added} −${body.stats.removed} lines`}
              </span>
            )}
          </h3>
          {(before.cut || after.cut) && (
            <p className={styles.muted}>
              History keeps the first 1 MB of each body; only that part is compared.
            </p>
          )}
          {body?.kind === "binary" && (
            <p data-testid="diff-binary">
              {body.same ? "The bodies are identical." : "The bodies differ (binary content)."}
            </p>
          )}
          {body?.kind === "too-different" && (
            <p className={styles.muted}>The bodies are too different to show line by line.</p>
          )}
          {body?.kind === "text" && rows.length > 0 && (
            <table className={styles.diff} aria-label="Body differences">
              <tbody>{rows}</tbody>
            </table>
          )}
          {rendered > MAX_ROWS && (
            <p className={styles.muted}>
              Only the first {MAX_ROWS.toLocaleString()} lines are shown.
            </p>
          )}
        </>
      )}
    </div>
  );
}
