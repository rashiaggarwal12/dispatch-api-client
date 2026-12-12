import { useState, type ClipboardEvent } from "react";
import { HTTP_METHODS, looksLikeCurl, parseCurl, type HttpMethod } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { VariableInput } from "../../components/VariableInput";
import { errorMessage } from "../../lib/errors";
import { useVariableContext } from "../../lib/variables";
import { useExecutionStore, useTabExecution } from "../../store/useExecutionStore";
import { useTabsStore } from "../../store/useTabsStore";
import styles from "./RequestBar.module.css";

type Props = { tab: Tab; onSave: () => void; onSaveAs: () => void; onCode: () => void };

type Notice = { kind: "info" | "error"; text: string } | null;

export function RequestBar({ tab, onSave, onSaveAs, onCode }: Props): JSX.Element {
  const running = useTabExecution(tab.id).runningId !== null;
  const { updateDraft, setUrl } = useTabsStore.getState();
  const { send, cancel } = useExecutionStore.getState();
  const variables = useVariableContext(tab.itemId);
  const [notice, setNotice] = useState<Notice>(null);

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
          className={`${styles.method} ${styles[`m${tab.draft.method}`] ?? ""}`}
          value={tab.draft.method}
          onChange={(e) =>
            updateDraft(tab.id, (d) => {
              d.method = e.target.value as HttpMethod;
            })
          }
        >
          {HTTP_METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <VariableInput
          id="request-url"
          aria-label="Request URL"
          className={styles.url}
          placeholder="https://api.example.com/users or paste a cURL command"
          value={tab.draft.url}
          variables={variables}
          onChange={(url) => setUrl(tab.id, url)}
          onPaste={onPaste}
        />
        {running ? (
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
          title="Generate a code snippet"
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
