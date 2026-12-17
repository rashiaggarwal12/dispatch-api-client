import { useLayoutEffect, useRef, useState } from "react";
import type { Tab } from "../../../../common/schemas";
import { CodeEditor } from "../../components/CodeEditor";
import { decodeBase64Bytes, formatBytes } from "../../lib/format";
import { useTabsStore } from "../../store/useTabsStore";
import { composedMessage, useTabWs, useWsStore, type WsLogEntry } from "../../store/useWsStore";
import btn from "../../components/Button.module.css";
import styles from "./WsPane.module.css";

const CLOSE_CODES: Record<number, string> = {
  1000: "normal closure",
  1001: "going away",
  1002: "protocol error",
  1003: "unsupported data",
  1005: "no status code",
  1006: "connection lost",
  1007: "invalid data",
  1008: "policy violation",
  1009: "message too big",
  1011: "server error",
};

const PREVIEW_CHARS = 300;

function clock(at: number): string {
  const d = new Date(at);
  const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function hex(base64: string, max = 32): string {
  const bytes = decodeBase64Bytes(base64).subarray(0, max);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ");
}

/** The full text of a message, pretty-printed when it is JSON. */
function fullText(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function closeLabel(e: Extract<WsLogEntry, { kind: "close" }>): string {
  const what = CLOSE_CODES[e.code];
  const code = what ? `${e.code} (${what})` : String(e.code);
  const who = e.byUser ? "Disconnected" : "Closed by the server";
  return `${e.code === 1006 && !e.byUser ? "Connection lost" : who}: ${code}${e.reason ? ` — ${e.reason}` : ""}`;
}

function Entry({ entry }: { entry: WsLogEntry }): JSX.Element {
  const [open, setOpen] = useState(false);
  if (entry.kind !== "message") {
    const text =
      entry.kind === "open"
        ? `Connected to ${entry.url}${entry.protocol ? ` using ${entry.protocol}` : ""}`
        : entry.kind === "close"
          ? closeLabel(entry)
          : entry.message;
    return (
      <li className={styles.system} data-testid="ws-entry" data-kind={entry.kind}>
        <span className={styles.time}>{clock(entry.at)}</span>
        <span>{text}</span>
      </li>
    );
  }
  const sent = entry.direction === "out";
  const preview = entry.binary
    ? `Binary: ${hex(entry.base64 ?? "")}${entry.size > 32 ? " …" : ""}`
    : (entry.text ?? "").replace(/\s+/g, " ").slice(0, PREVIEW_CHARS);
  const expandable =
    !entry.binary &&
    ((entry.text ?? "").length > PREVIEW_CHARS || /\n|^\s*[{[]/.test(entry.text ?? ""));
  return (
    <li
      className={styles.message}
      data-testid="ws-entry"
      data-kind="message"
      data-direction={entry.direction}
    >
      <button
        type="button"
        className={styles.row}
        aria-expanded={expandable ? open : undefined}
        onClick={() => expandable && setOpen((o) => !o)}
      >
        <span className={styles.arrow} data-direction={entry.direction} aria-hidden="true">
          {sent ? "↑" : "↓"}
        </span>
        <span className={styles.srOnly}>{sent ? "Sent: " : "Received: "}</span>
        <span className={styles.preview}>{preview}</span>
        <span className={styles.meta}>
          {formatBytes(entry.size)}
          {entry.truncated ? " (cut)" : ""}
        </span>
        <span className={styles.time}>{clock(entry.at)}</span>
      </button>
      {open && entry.text !== undefined && (
        <pre className={styles.full} data-testid="ws-entry-full">
          {fullText(entry.text)}
        </pre>
      )}
    </li>
  );
}

/** The WebSocket side of a tab: connection status, the message log and the composer. */
export function WsPane({ tab }: { tab: Tab }): JSX.Element {
  const ws = useTabWs(tab.id);
  const { send, clear } = useWsStore.getState();
  const { updateDraft } = useTabsStore.getState();
  const logRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const message = composedMessage(tab.draft);
  const format = tab.draft.body.type === "json" ? "json" : "text";
  const open = ws.state === "open";

  // Follow new messages unless the user scrolled up to read older ones.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [ws.log]);

  const setMessage = (text: string, type: "json" | "text" = format): void =>
    updateDraft(tab.id, (d) => {
      d.body = { type, text };
    });
  const counts = ws.log.reduce(
    (c, e) => (e.kind === "message" ? { ...c, [e.direction]: c[e.direction] + 1 } : c),
    { in: 0, out: 0 },
  );
  // An error since the last successful connection explains why it isn't connected.
  let lastError: Extract<WsLogEntry, { kind: "error" }> | undefined;
  for (let i = ws.log.length - 1; i >= 0; i--) {
    const e = ws.log[i];
    if (!e || e.kind === "open") break;
    if (e.kind === "error") {
      lastError = e;
      break;
    }
  }
  const status =
    ws.state === "open"
      ? "Connected"
      : ws.state === "connecting"
        ? "Connecting…"
        : ws.state === "closing"
          ? "Disconnecting…"
          : ws.state === "closed"
            ? lastError
              ? `Not connected: ${lastError.message}`
              : "Disconnected"
            : "Not connected";
  const invalidJson =
    format === "json" &&
    message.trim() !== "" &&
    (() => {
      try {
        JSON.parse(message);
        return false;
      } catch {
        return true;
      }
    })();

  return (
    <section className={styles.pane} aria-label="WebSocket">
      <div className={styles.status}>
        <span className={styles.dot} data-state={ws.state} aria-hidden="true" />
        <span role="status" data-testid="ws-status" className={styles.statusText}>
          {status}
        </span>
        <span className={styles.counts} aria-label={`${counts.out} sent, ${counts.in} received`}>
          ↑ {counts.out} ↓ {counts.in}
        </span>
        <button
          type="button"
          className={`${btn.button} ${btn.small}`}
          onClick={() => clear(tab.id)}
          disabled={ws.log.length === 0}
        >
          Clear
        </button>
      </div>

      <ol
        ref={logRef}
        className={styles.log}
        aria-label="Messages"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {ws.dropped > 0 && (
          <li className={styles.system}>
            {ws.dropped.toLocaleString()} older entries were removed to keep the log short.
          </li>
        )}
        {ws.log.length === 0 && ws.dropped === 0 && (
          <li className={styles.empty}>
            {open
              ? "Connected. Messages you send and receive appear here."
              : "Press Connect to open the connection. Messages you send and receive appear here."}
          </li>
        )}
        {ws.log.map((e) => (
          <Entry key={e.id} entry={e} />
        ))}
      </ol>

      <form
        className={styles.composer}
        onSubmit={(e) => {
          e.preventDefault();
          if (open && message !== "") void send(tab.id, message);
        }}
      >
        <div className={styles.composerBar}>
          <select
            aria-label="Message format"
            className={styles.format}
            value={format}
            onChange={(e) => setMessage(message, e.target.value as "json" | "text")}
          >
            <option value="text">Text</option>
            <option value="json">JSON</option>
          </select>
          <span className={styles.hint}>
            {invalidJson ? (
              <span className={styles.warn}>This isn&apos;t valid JSON.</span>
            ) : (
              <>
                Ctrl+Enter sends. <code>{"{{variables}}"}</code> are filled in.
              </>
            )}
          </span>
          <button
            type="submit"
            className={`${btn.button} ${btn.primary}`}
            disabled={!open || message === ""}
          >
            Send
          </button>
        </div>
        <div className={styles.editor}>
          <CodeEditor
            label="Message"
            value={message}
            onChange={(text) => setMessage(text)}
            language={format}
            placeholder='{"type": "ping"}'
          />
        </div>
      </form>
    </section>
  );
}
