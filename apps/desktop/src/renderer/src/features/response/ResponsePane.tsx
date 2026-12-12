import { useMemo } from "react";
import { useExecutionStore } from "../../store/useExecutionStore";
import { decodeBase64Text, formatBytes, formatMs, statusClass } from "../../lib/format";
import styles from "./ResponsePane.module.css";

export function ResponsePane(): JSX.Element {
  const result = useExecutionStore((s) => s.result);
  const running = useExecutionStore((s) => s.runningId !== null);
  const bridgeError = useExecutionStore((s) => s.bridgeError);
  const bodyText = useMemo(
    () => (result?.response ? decodeBase64Text(result.response.bodyBase64) : ""),
    [result],
  );

  if (bridgeError) {
    return (
      <section className={styles.pane} aria-label="Response">
        <div role="alert" className={styles.error}>
          {bridgeError}
        </div>
      </section>
    );
  }
  if (running && !result) {
    return (
      <section className={styles.pane} aria-label="Response">
        <div className={styles.empty}>Sending…</div>
      </section>
    );
  }
  if (!result) {
    return (
      <section className={styles.pane} aria-label="Response">
        <div className={styles.empty}>Enter a URL and press Send to see the response.</div>
      </section>
    );
  }

  const res = result.response;
  return (
    <section className={styles.pane} aria-label="Response">
      {res ? (
        <>
          <div className={styles.status} data-testid="status-line">
            <span className={styles[statusClass(res.status)]} data-testid="response-status">
              {res.status} {res.statusText}
            </span>
            {result.timing && <span>{formatMs(result.timing.total)}</span>}
            <span>{formatBytes(res.sizeBytes.headers + res.sizeBytes.body)}</span>
            {res.truncated && <span className={styles.muted}>(truncated at 50 MB)</span>}
            {running && <span className={styles.muted}>Sending…</span>}
          </div>
          <pre className={styles.body} data-testid="response-body">
            {bodyText}
          </pre>
        </>
      ) : (
        <div role="alert" className={styles.error} data-testid="response-error">
          <strong>{result.error?.code}</strong> {result.error?.message}
        </div>
      )}
    </section>
  );
}
