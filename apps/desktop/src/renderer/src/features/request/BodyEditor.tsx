import { useState } from "react";
import { newId, type MultipartField, type RequestBody } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { CodeEditor } from "../../components/CodeEditor";
import { KeyValueTable } from "../../components/KeyValueTable";
import { useTabsStore } from "../../store/useTabsStore";
import btn from "../../components/Button.module.css";
import styles from "./BodyEditor.module.css";

type BodyType = RequestBody["type"];

const TYPES: { id: BodyType; label: string }[] = [
  { id: "none", label: "None" },
  { id: "json", label: "JSON" },
  { id: "text", label: "Text" },
  { id: "form-urlencoded", label: "Form URL-encoded" },
  { id: "multipart", label: "Multipart form" },
  { id: "graphql", label: "GraphQL" },
];

/** Switch body type, carrying text over where it makes sense. */
export function convertBody(body: RequestBody, type: BodyType): RequestBody {
  const text = body.type === "json" || body.type === "text" ? body.text : "";
  const fields = body.type === "form-urlencoded" || body.type === "multipart" ? body.fields : [];
  switch (type) {
    case "none":
      return { type: "none" };
    case "json":
      return { type: "json", text };
    case "text":
      return { type: "text", text };
    case "form-urlencoded":
      return {
        type: "form-urlencoded",
        fields: fields.map(({ id, key, value, enabled }) => ({ id, key, value, enabled })),
      };
    case "multipart":
      return {
        type: "multipart",
        fields: fields.map((f) => ({ kind: "text" as const, ...f })),
      };
    case "graphql":
      return body.type === "graphql" ? body : { type: "graphql", query: "", variables: "" };
  }
}

function formatJson(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return null;
  }
}

export function BodyEditor({ tab }: { tab: Tab }): JSX.Element {
  const { updateDraft } = useTabsStore.getState();
  const body = tab.draft.body;
  const [error, setError] = useState<string | null>(null);
  const setBody = (next: RequestBody): void =>
    updateDraft(tab.id, (d) => {
      d.body = next;
    });

  return (
    <div className={styles.body}>
      <div className={styles.toolbar}>
        <div role="radiogroup" aria-label="Body type" className={styles.types}>
          {TYPES.map((t) => (
            <label key={t.id} className={styles.type}>
              <input
                type="radio"
                name={`body-type-${tab.id}`}
                checked={body.type === t.id}
                onChange={() => setBody(convertBody(body, t.id))}
              />
              {t.label}
            </label>
          ))}
        </div>
        {body.type === "json" && (
          <button
            type="button"
            className={`${btn.button} ${btn.small}`}
            onClick={() => {
              const pretty = formatJson(body.text);
              if (pretty === null) setError("The body isn't valid JSON.");
              else {
                setError(null);
                setBody({ ...body, text: pretty });
              }
            }}
          >
            Format
          </button>
        )}
      </div>
      {error && (
        <div role="alert" className={btn.error}>
          {error}
        </div>
      )}

      {body.type === "none" && <p className={styles.empty}>This request has no body.</p>}

      {(body.type === "json" || body.type === "text") && (
        <>
          {body.type === "text" && (
            <label className={btn.field}>
              Content-Type
              <input
                className={btn.input}
                value={body.contentType ?? ""}
                placeholder="text/plain"
                onChange={(e) => {
                  const contentType = e.target.value;
                  setBody(
                    contentType === ""
                      ? { type: "text", text: body.text }
                      : { ...body, contentType },
                  );
                }}
              />
            </label>
          )}
          <div className={styles.editor}>
            <CodeEditor
              label="Request body"
              language={body.type === "json" ? "json" : "text"}
              value={body.text}
              onChange={(text) => setBody({ ...body, text })}
            />
          </div>
        </>
      )}

      {body.type === "form-urlencoded" && (
        <KeyValueTable
          label="Form fields"
          rows={body.fields}
          onChange={(fields) => setBody({ ...body, fields })}
        />
      )}

      {body.type === "multipart" && (
        <KeyValueTable<MultipartField>
          label="Multipart fields"
          rows={body.fields}
          onChange={(fields) => setBody({ ...body, fields })}
          makeRow={() => ({ id: newId(), key: "", value: "", enabled: true, kind: "text" })}
          renderExtra={(row, update) => (
            <select
              aria-label={`Type of ${row.key || "field"}`}
              className={styles.kind}
              value={row.kind}
              onChange={(e) => update({ kind: e.target.value as "text" | "file" })}
            >
              <option value="text">Text</option>
              <option value="file">File</option>
            </select>
          )}
          renderValue={(row, update) =>
            row.kind === "file" ? (
              <div className={styles.file}>
                <button
                  type="button"
                  className={`${btn.button} ${btn.small}`}
                  onClick={() => {
                    window.api.dialog
                      .pickFile()
                      .then((picked) => {
                        if (picked) update({ filePath: picked.path, value: picked.name });
                      })
                      .catch((err: unknown) =>
                        setError(
                          `Could not pick a file: ${err instanceof Error ? err.message : String(err)}`,
                        ),
                      );
                  }}
                >
                  Choose file…
                </button>
                <span className={styles.fileName} title={row.filePath}>
                  {row.filePath ? row.value || row.filePath : "No file chosen"}
                </span>
              </div>
            ) : (
              <input
                className={styles.valueInput}
                aria-label={`Value of ${row.key || "field"}`}
                placeholder="Value"
                value={row.value}
                onChange={(e) => update({ value: e.target.value })}
              />
            )
          }
        />
      )}

      {body.type === "graphql" && (
        <div className={styles.graphql}>
          <label className={btn.field}>
            Operation name (optional)
            <input
              className={btn.input}
              value={body.operationName ?? ""}
              onChange={(e) => {
                const operationName = e.target.value;
                const { operationName: _drop, ...rest } = body;
                setBody(operationName === "" ? rest : { ...body, operationName });
              }}
            />
          </label>
          <div className={styles.split}>
            <div className={styles.pane}>
              <span className={styles.paneLabel}>Query</span>
              <div className={styles.editor}>
                <CodeEditor
                  label="GraphQL query"
                  value={body.query}
                  placeholder="query { … }"
                  onChange={(query) => setBody({ ...body, query })}
                />
              </div>
            </div>
            <div className={styles.pane}>
              <span className={styles.paneLabel}>Variables (JSON)</span>
              <div className={styles.editor}>
                <CodeEditor
                  label="GraphQL variables"
                  language="json"
                  value={body.variables}
                  placeholder="{ }"
                  onChange={(variables) => setBody({ ...body, variables })}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
