import { CAPTURE_SOURCES, newId, type Capture } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { useTabsStore } from "../../store/useTabsStore";
import btn from "../../components/Button.module.css";
import kv from "../../components/KeyValueTable.module.css";
import styles from "./AssertionsEditor.module.css";

const SOURCE_LABELS: Record<Capture["source"], string> = {
  jsonpath: "JSON body (JSONPath)",
  header: "Header",
  status: "Status code",
  body_text: "Whole body",
};

const needsPath = (s: Capture["source"]): boolean => s === "header" || s === "jsonpath";

export function newCapture(): Capture {
  return { id: newId(), enabled: true, source: "jsonpath", path: "", variable: "" };
}

/**
 * Values to save into variables after every send, so later requests can use them (a login
 * token, a created item's id).
 */
export function CapturesEditor({ tab }: { tab: Tab }): JSX.Element {
  const { updateDraft } = useTabsStore.getState();
  const rows = tab.draft.captures;
  const update = (id: string, patch: Partial<Capture>): void =>
    updateDraft(tab.id, (d) => {
      const c = d.captures.find((x) => x.id === id);
      if (c) Object.assign(c, patch);
    });
  const remove = (id: string): void =>
    updateDraft(tab.id, (d) => {
      d.captures = d.captures.filter((x) => x.id !== id);
    });

  return (
    <div className={styles.wrap}>
      <p className={styles.empty}>
        After each send, the values below are saved into the active environment (or Globals when
        none is active), so later requests can use them as <code>{"{{name}}"}</code>.
      </p>
      {rows.length > 0 && (
        <table className={kv.table} aria-label="Captures">
          <thead>
            <tr>
              <th className={kv.check}>
                <span className={kv.srOnly}>Enabled</span>
              </th>
              <th>Source</th>
              <th>Path</th>
              <th>Save as variable</th>
              <th className={styles.narrow}>Secret</th>
              <th className={kv.actions}>
                <span className={kv.srOnly}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c, i) => (
              <tr key={c.id} className={c.enabled ? undefined : kv.disabled}>
                <td className={kv.check}>
                  <input
                    type="checkbox"
                    aria-label={`Enable capture ${i + 1}`}
                    checked={c.enabled}
                    onChange={(e) => update(c.id, { enabled: e.target.checked })}
                  />
                </td>
                <td>
                  <select
                    className={styles.select}
                    aria-label={`Capture ${i + 1} source`}
                    value={c.source}
                    onChange={(e) => update(c.id, { source: e.target.value as Capture["source"] })}
                  >
                    {CAPTURE_SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {SOURCE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {needsPath(c.source) ? (
                    <input
                      className={kv.input}
                      aria-label={`Capture ${i + 1} path`}
                      placeholder={c.source === "header" ? "X-Request-Id" : "$.data.token"}
                      spellCheck={false}
                      value={c.path ?? ""}
                      onChange={(e) => update(c.id, { path: e.target.value })}
                    />
                  ) : (
                    <span className={styles.na}>—</span>
                  )}
                </td>
                <td>
                  <input
                    className={kv.input}
                    aria-label={`Capture ${i + 1} variable`}
                    placeholder="token"
                    spellCheck={false}
                    value={c.variable}
                    onChange={(e) => update(c.id, { variable: e.target.value })}
                  />
                </td>
                <td className={styles.narrow}>
                  <input
                    type="checkbox"
                    aria-label={`Capture ${i + 1} is secret`}
                    title="Create the variable as a secret: encrypted on this device, masked in history and never synced. An existing variable keeps its own setting."
                    checked={c.secret ?? false}
                    onChange={(e) => update(c.id, { secret: e.target.checked })}
                  />
                </td>
                <td className={kv.actions}>
                  <button
                    type="button"
                    className={kv.remove}
                    aria-label={`Remove capture ${i + 1}`}
                    onClick={() => remove(c.id)}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div>
        <button
          type="button"
          className={`${btn.button} ${btn.small}`}
          onClick={() =>
            updateDraft(tab.id, (d) => {
              d.captures.push(newCapture());
            })
          }
        >
          Add capture
        </button>
      </div>
    </div>
  );
}
