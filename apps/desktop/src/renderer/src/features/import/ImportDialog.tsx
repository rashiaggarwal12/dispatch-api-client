import { useState } from "react";
import type { ImportReport, RequestDef } from "@dispatch/shared";
import type { ImportOutcome } from "../../../../common/schemas";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { useTabsStore } from "../../store/useTabsStore";
import { useTreeStore } from "../../store/useTreeStore";
import btn from "../../components/Button.module.css";
import styles from "./ImportDialog.module.css";

type Props = { onClose: () => void };

function curlName(request: RequestDef): string {
  try {
    const u = new URL(request.url);
    return `${request.method} ${u.pathname}`.slice(0, 200);
  } catch {
    return `${request.method} request`;
  }
}

/** Import a Postman v2.1 or Dispatch collection (file or pasted JSON) or a cURL command. */
export function ImportDialog({ onClose }: Props): JSX.Element {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);

  const finish = async (outcome: ImportOutcome | null): Promise<void> => {
    if (!outcome) return;
    if (outcome.kind === "request") {
      useTabsStore.getState().newTab(outcome.request, curlName(outcome.request));
      if (outcome.warnings.length === 0) onClose();
      else setReport({ collectionName: "", requests: 1, folders: 0, skipped: outcome.warnings });
      return;
    }
    await useTreeStore.getState().load();
    setReport(outcome.report);
  };

  const run = async (fn: () => Promise<ImportOutcome | null>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await finish(await fn());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (report) {
    return (
      <Modal
        title="Import finished"
        onClose={onClose}
        footer={
          <button type="button" className={`${btn.button} ${btn.primary}`} onClick={onClose}>
            Done
          </button>
        }
      >
        <div className={styles.report} data-testid="import-report">
          {report.collectionName ? (
            <p>
              Imported <strong>{report.collectionName}</strong>: {report.requests} request
              {report.requests === 1 ? "" : "s"} in {report.folders} folder
              {report.folders === 1 ? "" : "s"}.
            </p>
          ) : (
            <p>Opened the cURL command in a new tab.</p>
          )}
          {report.skipped.length > 0 ? (
            <>
              <p>These parts were not imported:</p>
              <ul className={styles.skipped}>
                {report.skipped.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </>
          ) : (
            <p className={styles.muted}>Nothing was skipped.</p>
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title="Import"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn.button} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={`${btn.button} ${btn.primary}`}
            disabled={busy || text.trim() === ""}
            onClick={() => void run(() => window.api.importExport.importText(text))}
          >
            Import pasted text
          </button>
        </>
      }
    >
      <div className={styles.body}>
        <div className={styles.fileRow}>
          <button
            type="button"
            className={btn.button}
            disabled={busy}
            onClick={() => void run(() => window.api.importExport.importFile())}
          >
            Choose file…
          </button>
          <span className={styles.muted}>Postman Collection v2.1 or Dispatch JSON</span>
        </div>
        <label className={btn.field}>
          Or paste a cURL command or collection JSON
          <textarea
            className={styles.textarea}
            aria-label="Text to import"
            spellCheck={false}
            placeholder={
              "curl -X POST https://api.example.com/users -H 'Content-Type: application/json' -d '{\"name\":\"Ada\"}'"
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
