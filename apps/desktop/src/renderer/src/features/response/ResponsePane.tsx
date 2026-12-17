import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { EditorView } from "@codemirror/view";
import type { ExecutionResult } from "@dispatch/shared";
import { CodeEditor, openSearchPanel, type EditorLanguage } from "../../components/CodeEditor";
import { SubTabs } from "../../components/SubTabs";
import { useTabExecution } from "../../store/useExecutionStore";
import { decodeBase64Bytes, formatBytes, formatMs, statusClass } from "../../lib/format";
import btn from "../../components/Button.module.css";
import {
  classifyBody,
  graphqlErrors,
  PRETTY_LIMIT_BYTES,
  suggestFileName,
  type BodyKind,
} from "./body";
import { JsonView } from "./JsonView";
import { ResponseDiff } from "./ResponseDiff";
import { TimingChart } from "./TimingChart";
import styles from "./ResponsePane.module.css";

type View =
  "pretty" | "raw" | "headers" | "timing" | "assertions" | "captures" | "diff" | "request";

function AssertionResults({ result }: { result: ExecutionResult }): JSX.Element {
  if (result.assertions.length === 0) {
    return (
      <p className={styles.muted}>
        No assertions ran. Add some in the request&apos;s Assertions tab.
      </p>
    );
  }
  return (
    <ul className={styles.assertions} aria-label="Assertion results">
      {result.assertions.map((a) => (
        <li key={a.id} data-passed={a.passed} data-testid="assertion-result">
          <span className={styles.assertIcon} aria-hidden="true">
            {a.passed ? "✓" : "✗"}
          </span>
          <span className={styles.srOnly}>{a.passed ? "Passed: " : "Failed: "}</span>
          <span>{a.message}</span>
        </li>
      ))}
    </ul>
  );
}

function CaptureResults({ result }: { result: ExecutionResult }): JSX.Element {
  const captures = result.captures ?? [];
  return (
    <ul className={styles.assertions} aria-label="Captured variables">
      {captures.map((c) => (
        <li key={c.id} data-passed={c.saved} data-testid="capture-result">
          <span className={styles.assertIcon} aria-hidden="true">
            {c.saved ? "✓" : "✗"}
          </span>
          <span className={styles.srOnly}>{c.saved ? "Saved: " : "Not saved: "}</span>
          <span>
            {c.message}
            {c.value !== undefined && (
              <>
                {": "}
                <code className={styles.captureValue}>{c.value}</code>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function languageOf(kind: BodyKind): EditorLanguage {
  return kind === "json" || kind === "xml" || kind === "html" ? kind : "text";
}

function HeadersTable({
  label,
  headers,
}: {
  label: string;
  headers: [string, string][];
}): JSX.Element {
  if (headers.length === 0) return <p className={styles.muted}>No headers.</p>;
  return (
    <table className={styles.headers} aria-label={label}>
      <tbody>
        {headers.map(([k, v], i) => (
          <tr key={`${k}-${i}`}>
            <th scope="row">{k}</th>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type BodyProps = {
  result: ExecutionResult;
  res: NonNullable<ExecutionResult["response"]>;
  view: "pretty" | "raw";
};

function Body({ result, res, view }: BodyProps): JSX.Element {
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const editorView = useRef<EditorView | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);

  const bytes = useMemo(() => decodeBase64Bytes(res.bodyBase64), [res.bodyBase64]);
  const kind = useMemo(() => classifyBody(res.contentType, bytes), [res.contentType, bytes]);
  const text = useMemo(
    () => (kind === "image" || kind === "binary" ? "" : new TextDecoder().decode(bytes)),
    [bytes, kind],
  );
  const tooBig = bytes.length > PRETTY_LIMIT_BYTES;
  const parsed = useMemo((): { ok: true; value: unknown } | { ok: false } => {
    if (kind !== "json" || tooBig || view !== "pretty") return { ok: false };
    try {
      return { ok: true, value: JSON.parse(text) as unknown };
    } catch {
      return { ok: false };
    }
  }, [kind, text, tooBig, view]);
  const imageUrl = useMemo(() => {
    if (kind !== "image") return null;
    return URL.createObjectURL(new Blob([bytes as BlobPart], { type: res.contentType }));
  }, [kind, bytes, res.contentType]);
  useEffect(() => () => (imageUrl ? URL.revokeObjectURL(imageUrl) : undefined), [imageUrl]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2000);
    return () => clearTimeout(t);
  }, [notice]);

  const fileName = suggestFileName(res.finalUrl, res.contentType, kind);
  const copy = (): void => {
    navigator.clipboard
      .writeText(text)
      .then(() => setNotice("Body copied"))
      .catch(() => setNotice("Could not copy the body"));
  };
  const save = (): void => {
    window.api.dialog
      .saveBody(fileName, res.bodyBase64)
      .then((saved) => saved && setNotice("Body saved"))
      .catch((err: unknown) =>
        setNotice(`Could not save: ${err instanceof Error ? err.message : String(err)}`),
      );
  };

  const showTree = view === "pretty" && parsed.ok;
  const gqlErrors = parsed.ok ? graphqlErrors(parsed.value) : [];
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      e.stopPropagation();
      if (showTree) searchBox.current?.focus();
      else if (editorView.current) openSearchPanel(editorView.current);
    }
  };

  return (
    <div className={styles.bodyWrap} onKeyDown={onKeyDown}>
      <div className={styles.toolbar}>
        {showTree && (
          <input
            ref={searchBox}
            type="search"
            className={styles.search}
            placeholder="Search (Ctrl+F)"
            aria-label="Search response"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}
        {res.truncated && <span className={styles.warn}>Body cut at 50 MB.</span>}
        {view === "pretty" && tooBig && kind !== "image" && kind !== "binary" && (
          <span className={styles.warn}>Body is over 5 MB, showing raw text.</span>
        )}
        {"bodyCutForHistory" in result && result.bodyCutForHistory === true && (
          <span className={styles.warn}>History keeps only the first 1 MB of the body.</span>
        )}
        <span className={styles.spacer} />
        {notice && (
          <span role="status" className={styles.muted}>
            {notice}
          </span>
        )}
        {kind !== "image" && kind !== "binary" && (
          <button type="button" className={`${btn.button} ${btn.small}`} onClick={copy}>
            Copy
          </button>
        )}
        <button type="button" className={`${btn.button} ${btn.small}`} onClick={save}>
          Save to file
        </button>
      </div>

      {gqlErrors.length > 0 && (
        <div role="alert" className={styles.gqlErrors} data-testid="graphql-errors">
          <strong>
            {gqlErrors.length} GraphQL error{gqlErrors.length === 1 ? "" : "s"}
          </strong>
          <ul>
            {gqlErrors.slice(0, 20).map((e, i) => (
              <li key={i}>
                {e.path && <code>{e.path}</code>} {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className={styles.content} tabIndex={-1}>
        {kind === "image" && imageUrl ? (
          <div className={styles.image}>
            <img src={imageUrl} alt={`Response image (${res.contentType ?? "image"})`} />
          </div>
        ) : kind === "binary" ? (
          <div className={styles.empty}>
            Binary response ({res.contentType ?? "unknown type"}, {formatBytes(bytes.length)}). Use{" "}
            <strong>Save to file</strong> to keep it.
          </div>
        ) : showTree ? (
          <div className={styles.tree}>
            <JsonView
              data={parsed.value}
              search={search}
              onPathCopy={(path) => setNotice(`Copied ${path}`)}
            />
          </div>
        ) : (
          <CodeEditor
            label="Response body"
            readOnly
            value={text}
            language={view === "pretty" && !tooBig ? languageOf(kind) : "text"}
            onView={(v) => (editorView.current = v)}
          />
        )}
      </div>
    </div>
  );
}

export function ResponsePane({ tabId }: { tabId: string }): JSX.Element {
  const { result, runningId, bridgeError } = useTabExecution(tabId);
  const running = runningId !== null;
  const [view, setView] = useState<View>("pretty");

  if (bridgeError) {
    return (
      <section className={styles.pane} aria-label="Response">
        <div role="alert" className={styles.error}>
          {bridgeError}
        </div>
      </section>
    );
  }
  if (!result) {
    return (
      <section className={styles.pane} aria-label="Response">
        <div className={styles.empty}>
          {running ? "Sending…" : "Enter a URL and press Send to see the response."}
        </div>
      </section>
    );
  }

  const res = result.response;
  // The Captured view only exists for requests with captures.
  const shown: View = !res
    ? "request"
    : view === "captures" && !result.captures?.length
      ? "pretty"
      : view;
  return (
    <section className={styles.pane} aria-label="Response">
      {res ? (
        <div className={styles.status} data-testid="status-line">
          <span className={styles[statusClass(res.status)]} data-testid="response-status">
            {res.status} {res.statusText}
          </span>
          {result.timing && <span>{formatMs(result.timing.total)}</span>}
          <span
            title={`Headers ${formatBytes(res.sizeBytes.headers)}, body ${formatBytes(res.sizeBytes.body)}`}
          >
            {formatBytes(res.sizeBytes.headers + res.sizeBytes.body)}
          </span>
          {res.sizeBytes.bodyCompressed !== undefined && (
            <span className={styles.muted}>
              ({formatBytes(res.sizeBytes.bodyCompressed)} compressed)
            </span>
          )}
          {res.redirects.length > 0 && (
            <span className={styles.muted}>
              {res.redirects.length} redirect{res.redirects.length === 1 ? "" : "s"}
            </span>
          )}
          {result.assertions.length > 0 && (
            <button
              type="button"
              className={styles.assertSummary}
              data-failed={result.assertions.some((a) => !a.passed)}
              onClick={() => setView("assertions")}
            >
              {result.assertions.filter((a) => a.passed).length}/{result.assertions.length}{" "}
              assertions passed
            </button>
          )}
          {running && <span className={styles.muted}>Sending…</span>}
        </div>
      ) : (
        <div role="alert" className={styles.error} data-testid="response-error">
          <strong>{result.error?.code}</strong> {result.error?.message}
        </div>
      )}

      <SubTabs<View>
        label="Response views"
        value={shown}
        onChange={setView}
        tabs={[
          ...(res
            ? [
                { id: "pretty" as const, label: "Pretty" },
                { id: "raw" as const, label: "Raw" },
                { id: "headers" as const, label: "Headers", badge: res.headers.length },
                { id: "timing" as const, label: "Timing" },
                {
                  id: "assertions" as const,
                  label: "Assertions",
                  ...(result.assertions.length > 0
                    ? {
                        badge: `${result.assertions.filter((a) => a.passed).length}/${result.assertions.length}`,
                      }
                    : {}),
                },
                ...(result.captures && result.captures.length > 0
                  ? [
                      {
                        id: "captures" as const,
                        label: "Captured",
                        badge: `${result.captures.filter((c) => c.saved).length}/${result.captures.length}`,
                      },
                    ]
                  : []),
                { id: "diff" as const, label: "Diff" },
              ]
            : []),
          { id: "request", label: "Request" },
        ]}
      />
      <div className={styles.view} role="tabpanel">
        {res && (shown === "pretty" || shown === "raw") && (
          <Body key={`${result.executionId}-${shown}`} result={result} res={res} view={shown} />
        )}
        {res && shown === "headers" && (
          <div className={styles.scroll}>
            <HeadersTable label="Response headers" headers={res.headers} />
          </div>
        )}
        {res && shown === "timing" && result.timing && (
          <div className={styles.scroll}>
            <TimingChart timing={result.timing} redirects={res.redirects.length} />
          </div>
        )}
        {res && shown === "assertions" && (
          <div className={styles.scroll}>
            <AssertionResults result={result} />
          </div>
        )}
        {res && shown === "diff" && (
          <div className={styles.scroll}>
            <ResponseDiff key={result.executionId} result={result} />
          </div>
        )}
        {res && shown === "captures" && (
          <div className={styles.scroll}>
            <CaptureResults result={result} />
          </div>
        )}
        {shown === "request" && (
          <div className={styles.scroll}>
            <p className={styles.requestLine}>
              <strong>{result.request.method}</strong> {result.request.url}
            </p>
            {res && res.redirects.length > 0 && (
              <ol className={styles.redirects} aria-label="Redirect chain">
                {res.redirects.map((r, i) => (
                  <li key={i}>
                    {r.status} → {r.url}
                  </li>
                ))}
              </ol>
            )}
            <h3 className={styles.subhead}>Headers</h3>
            <HeadersTable label="Request headers" headers={result.request.headers} />
            {result.request.bodyPreview !== undefined && (
              <>
                <h3 className={styles.subhead}>Body</h3>
                <pre className={styles.pre}>{result.request.bodyPreview}</pre>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
