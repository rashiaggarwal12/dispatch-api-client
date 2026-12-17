import { useEffect, useMemo, useRef, useState } from "react";
import {
  collectRequests,
  newId,
  runReportToCsv,
  runReportToJson,
  skippedEntry,
  summarizeRun,
  toRunEntry,
  type Item,
  type RunEntry,
  type RunOutcome,
  type RunReport,
  type RunnableRequest,
} from "@dispatch/shared";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { formatMs, statusClass } from "../../lib/format";
import { useEnvStore } from "../../store/useEnvStore";
import { useHistoryStore } from "../../store/useHistoryStore";
import { useTreeStore } from "../../store/useTreeStore";
import btn from "../../components/Button.module.css";
import styles from "./RunnerDialog.module.css";

type Props = { root: Item; onClose: () => void };
type Phase = "idle" | "running" | "done";

const OUTCOME_LABELS: Record<RunOutcome, string> = {
  passed: "Passed",
  failed: "Failed",
  error: "Error",
  cancelled: "Not run",
};

/** Values of secret environment variables, masked out of every report message. */
function secretValues(): string[] {
  return useEnvStore
    .getState()
    .environments.flatMap((e) => e.variables)
    .filter((v) => v.secret && v.value !== "")
    .map((v) => v.value);
}

/** Failed assertions and captures, in that order. */
function failures(entry: RunEntry): string[] {
  return [
    ...entry.assertions.filter((a) => !a.passed).map((a) => a.message),
    ...entry.captures.filter((c) => !c.saved).map((c) => c.message),
  ];
}

function errorEntry(req: RunnableRequest, err: unknown): RunEntry {
  return { ...skippedEntry(req), outcome: "error", error: errorMessage(err) };
}

/** A file name the OS save dialog accepts. */
function fileName(name: string, ext: "csv" | "json"): string {
  const safe = name.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 150) || "run";
  return `${safe} run.${ext}`;
}

/**
 * Run every saved request in a collection or folder in order, with the active environment,
 * and show an assertion report that can be saved as CSV or JSON.
 */
export function RunnerDialog({ root, onClose }: Props): JSX.Element {
  const requests = useMemo(
    () => collectRequests(useTreeStore.getState().items, root.id),
    [root.id],
  );
  const envName = useEnvStore(
    (s) => s.environments.find((e) => e.id === s.activeId && e.id !== s.globalsId)?.name ?? null,
  );
  const [phase, setPhase] = useState<Phase>("idle");
  const [stopOnFailure, setStopOnFailure] = useState(false);
  const [entries, setEntries] = useState<RunEntry[]>([]);
  const [report, setReport] = useState<RunReport | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const stop = useRef(false);
  const runningId = useRef<string | null>(null);

  const cancel = (): void => {
    stop.current = true;
    const id = runningId.current;
    if (id) void window.api.http.cancel(id);
  };
  // Closing the dialog stops the run.
  useEffect(
    () => () => {
      stop.current = true;
      const id = runningId.current;
      if (id) void window.api.http.cancel(id);
    },
    [],
  );

  const run = async (): Promise<void> => {
    stop.current = false;
    setPhase("running");
    setEntries([]);
    setReport(null);
    setNotice(null);
    setExportError(null);
    const startedAt = new Date().toISOString();
    let secrets = secretValues();
    const done: RunEntry[] = [];
    for (const req of requests) {
      if (stop.current) break;
      const executionId = newId();
      runningId.current = executionId;
      let entry: RunEntry;
      try {
        const result = await window.api.http.send({
          executionId,
          request: req.request,
          itemId: req.itemId,
        });
        if (result.captures?.some((c) => c.saved)) {
          // The next requests read the new values in main; reload so a new secret is masked too.
          await useEnvStore.getState().load();
          secrets = secretValues();
        }
        entry = toRunEntry(req, result, secrets);
      } catch (err) {
        entry = errorEntry(req, err);
      }
      runningId.current = null;
      done.push(entry);
      setEntries([...done]);
      if (stopOnFailure && entry.outcome !== "passed") stop.current = true;
    }
    const all = [...done, ...requests.slice(done.length).map(skippedEntry)];
    setEntries(all);
    setReport({
      name: root.name,
      environment: envName,
      startedAt,
      finishedAt: new Date().toISOString(),
      summary: summarizeRun(all),
      entries: all,
    });
    setPhase("done");
    void useHistoryStore.getState().load();
  };

  const exportAs = async (format: "csv" | "json"): Promise<void> => {
    if (!report) return;
    setNotice(null);
    setExportError(null);
    try {
      const text = format === "csv" ? runReportToCsv(report) : runReportToJson(report);
      const saved = await window.api.runner.exportReport({
        suggestedName: fileName(root.name, format),
        format,
        text,
      });
      if (saved) setNotice(`Saved the report as ${format.toUpperCase()}.`);
    } catch (err) {
      setExportError(errorMessage(err));
    }
  };

  const close = (): void => {
    cancel();
    onClose();
  };

  const summary = report?.summary;
  const runningIndex = phase === "running" ? entries.length : -1;

  return (
    <Modal
      title={`Run ${root.name}`}
      onClose={close}
      footer={
        phase === "running" ? (
          <button type="button" className={btn.button} onClick={cancel}>
            Cancel run
          </button>
        ) : (
          <>
            {phase === "done" && (
              <>
                <button type="button" className={btn.button} onClick={() => void exportAs("csv")}>
                  Export CSV…
                </button>
                <button type="button" className={btn.button} onClick={() => void exportAs("json")}>
                  Export JSON…
                </button>
              </>
            )}
            <button type="button" className={btn.button} onClick={close}>
              Close
            </button>
            {requests.length > 0 && (
              <button
                type="button"
                className={`${btn.button} ${btn.primary}`}
                onClick={() => void run()}
              >
                {phase === "done" ? "Run again" : "Run"}
              </button>
            )}
          </>
        )
      }
    >
      {requests.length === 0 ? (
        <p>There are no saved requests in {root.name}.</p>
      ) : (
        <>
          <p className={styles.intro}>
            Sends the {requests.length} saved request{requests.length === 1 ? "" : "s"} in order
            using {envName ? `the ${envName} environment` : "no environment"}. Unsaved changes in
            open tabs aren&apos;t included.
          </p>
          <label className={styles.option}>
            <input
              type="checkbox"
              checked={stopOnFailure}
              disabled={phase === "running"}
              onChange={(e) => setStopOnFailure(e.target.checked)}
            />
            Stop on the first failure or error
          </label>
          {summary && (
            <p role="status" className={styles.summary} data-testid="run-summary">
              {summary.passed} passed, {summary.failed} failed, {summary.errors} error
              {summary.errors === 1 ? "" : "s"}
              {summary.cancelled > 0 ? `, ${summary.cancelled} not run` : ""} ·{" "}
              {summary.assertionsPassed}/{summary.assertionsTotal} assertions ·{" "}
              {formatMs(summary.totalTimeMs)}
            </p>
          )}
          {notice && (
            <p role="status" className={styles.notice}>
              {notice}
            </p>
          )}
          {exportError && (
            <p role="alert" className={btn.error}>
              {exportError}
            </p>
          )}
          <ol className={styles.list} aria-label="Run results">
            {requests.map((req, i) => {
              const entry = entries[i];
              const outcome = entry?.outcome;
              return (
                <li
                  key={req.itemId}
                  className={styles.row}
                  data-testid="run-entry"
                  data-outcome={outcome ?? (i === runningIndex ? "running" : "pending")}
                >
                  <div className={styles.line}>
                    <span className={styles.outcome} data-outcome={outcome}>
                      {outcome ? OUTCOME_LABELS[outcome] : i === runningIndex ? "Running…" : ""}
                    </span>
                    <span className={styles.method}>{req.request.method}</span>
                    <span className={styles.name}>
                      {req.path.length > 0 && (
                        <span className={styles.path}>{req.path.join(" / ")} / </span>
                      )}
                      {req.name}
                    </span>
                    {entry?.status !== undefined && (
                      <span className={`${styles.status} ${styles[statusClass(entry.status)]}`}>
                        {entry.status}
                      </span>
                    )}
                    {entry?.timeMs !== undefined && (
                      <span className={styles.time}>{formatMs(entry.timeMs)}</span>
                    )}
                  </div>
                  {entry?.error && <div className={styles.detail}>{entry.error}</div>}
                  {entry && failures(entry).length > 0 && (
                    <ul className={styles.failures}>
                      {failures(entry).map((message, j) => (
                        <li key={j}>{message}</li>
                      ))}
                    </ul>
                  )}
                  {entry && entry.captures.some((c) => c.saved) && (
                    <div className={styles.captured}>
                      Captured{" "}
                      {entry.captures
                        .filter((c) => c.saved)
                        .map((c) => `{{${c.variable}}}`)
                        .join(", ")}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Modal>
  );
}
