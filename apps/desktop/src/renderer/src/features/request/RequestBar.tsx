import { useState, type ClipboardEvent } from "react";
import { HTTP_METHODS, looksLikeCurl, parseCurl, type HttpMethod } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { VariableInput } from "../../components/VariableInput";
import { errorMessage } from "../../lib/errors";
import { useVariableContext } from "../../lib/variables";
import { useExecutionStore, useTabExecution } from "../../store/useExecutionStore";
import { useTabsStore } from "../../store/useTabsStore";
import { useTabWs, useWsStore } from "../../store/useWsStore";
import styles from "./RequestBar.module.css";

type Props = { tab: Tab; onSave: () => void; onSaveAs: () => void; onCode: () => void };

type Notice = { kind: "info" | "error"; text: string } | null;

/** The dropdown's value for a WebSocket request. */
const WS = "WS";

/** Swap http(s):// and ws(s):// when the protocol changes, so the URL keeps working. */
function swapScheme(url: string, toWebSocket: boolean): string {
  return toWebSocket
    ? url.replace(/^http(s?):\/\//i, "ws$1://")
    : url.replace(/^ws(s?):\/\//i, "http$1://");
}

export function RequestBar({ tab, onSave, onSaveAs, onCode }: Props): JSX.Element {
  const running = useTabExecution(tab.id).runningId !== null;
  const { updateDraft, setUrl } = useTabsStore.getState();
  const { send, cancel } = useExecutionStore.getState();
  const variables = useVariableContext(tab.itemId);
  const [notice, setNotice] = useState<Notice>(null);
  const isWs = tab.draft.protocol === "websocket";
  const wsState = useTabWs(tab.id).state;
  const { disconnect } = useWsStore.getState();

  /** A cURL command pasted into the URL bar replaces the whole request. */
  const onPaste = (e: ClipboardEvent<HTMLInputElement>): void => {
    const text = e.clipboardData.getData("text");
    if (!looksLikeCurl(text)) return;
    e.preventDefault();
    try {
      const { request, warnings } = parseCurl(text);
      updateDraft(tab.id, (d) => {
        Object.assign(d, request);
      });
      setNotice({
        kind: "info",
        text: ["Imported from cURL.", ...warnings].join(" "),
      });
    } catch (err) {
      setNotice({ kind: "error", text: `Could not read the cURL command: ${errorMessage(err)}` });
    }
  };

  return (
    <>
      <form
        className={styles.bar}
        onSubmit={(e) => {
          e.preventDefault();
          void send(tab.id);
        }}
      >
        <select
          aria-label="HTTP method"
          className={`${styles.method} ${styles[`m${isWs ? WS : tab.draft.method}`] ?? ""}`}
          value={isWs ? WS : tab.draft.method}
          onChange={(e) => {
            const value = e.target.value;
            const toWs = value === WS;
            if (toWs !== isWs) setUrl(tab.id, swapScheme(tab.draft.url, toWs));
            updateDraft(tab.id, (d) => {
              d.protocol = toWs ? "websocket" : "http";
              if (!toWs) d.method = value as HttpMethod;
            });
          }}
        >
          {HTTP_METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
          <option value={WS} title="WebSocket">
            WS
          </option>
        </select>
        <VariableInput
          id="request-url"
          aria-label="Request URL"
          className={styles.url}
          placeholder={
            isWs
              ? "wss://example.com/socket"
              : "https://api.example.com/users or paste a cURL command"
          }
          value={tab.draft.url}
          variables={variables}
          onChange={(url) => {
            setUrl(tab.id, url);
            // Typing a ws:// or wss:// URL makes it a WebSocket request.
            if (!isWs && /^wss?:\/\//i.test(url.trim())) {
              updateDraft(tab.id, (d) => {
                d.protocol = "websocket";
              });
            }
          }}
          onPaste={onPaste}
        />
        {isWs ? (
          wsState === "open" || wsState === "connecting" || wsState === "closing" ? (
            <button
              type="button"
              className={`${styles.button} ${styles.cancel}`}
              disabled={wsState === "closing"}
              onClick={() => void disconnect(tab.id)}
            >
              {wsState === "connecting"
                ? "Cancel"
                : wsState === "closing"
                  ? "Closing…"
                  : "Disconnect"}
            </button>
          ) : (
            <button type="submit" className={styles.button} disabled={tab.draft.url.trim() === ""}>
              Connect
            </button>
          )
        ) : running ? (
          <button
            type="button"
            className={`${styles.button} ${styles.cancel}`}
            onClick={() => void cancel(tab.id)}
          >
            Cancel
          </button>
        ) : (
          <button type="submit" className={styles.button} disabled={tab.draft.url.trim() === ""}>
            Send
          </button>
        )}
        <button
          type="button"
          className={styles.secondary}
          onClick={onSave}
          title="Save (Ctrl+S)"
          disabled={tab.itemId !== null && !tab.dirty}
        >
          Save
        </button>
        <button type="button" className={styles.secondary} onClick={onSaveAs}>
          Save as…
        </button>
        <button
          type="button"
          className={styles.secondary}
          onClick={onCode}
          disabled={isWs}
          title={isWs ? "Code snippets are for HTTP requests" : "Generate a code snippet"}
        >
          Code
        </button>
      </form>
      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={styles.notice}
          data-kind={notice.kind}
        >
          <span>{notice.text}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
    </>
  );
}
