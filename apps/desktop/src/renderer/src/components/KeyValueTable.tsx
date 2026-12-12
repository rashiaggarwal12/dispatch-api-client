import type { ReactNode } from "react";
import { newId, type KeyValue, type VariableContext } from "@dispatch/shared";
import { VariableInput } from "./VariableInput";
import styles from "./KeyValueTable.module.css";

type Props<T extends KeyValue> = {
  label: string;
  rows: T[];
  onChange: (rows: T[]) => void;
  /** Build a new empty row (lets callers add extra fields). */
  makeRow?: () => T;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  /** Replace the value cell, e.g. with a file picker. */
  renderValue?: (row: T, update: (patch: Partial<T>) => void) => ReactNode;
  /** An extra cell before the value, e.g. a text/file switch. */
  renderExtra?: (row: T, update: (patch: Partial<T>) => void) => ReactNode;
  /** Highlight `{{variables}}` in keys and values using this context. */
  variables?: VariableContext;
};

/**
 * An editable key/value table with an always-present blank row at the end: typing into it
 * adds a new row.
 */
export function KeyValueTable<T extends KeyValue>({
  label,
  rows,
  onChange,
  makeRow = () => ({ id: newId(), key: "", value: "", enabled: true }) as T,
  keyPlaceholder = "Key",
  valuePlaceholder = "Value",
  renderValue,
  renderExtra,
  variables,
}: Props<T>): JSX.Element {
  const textInput = (
    ariaLabel: string,
    placeholder: string,
    value: string,
    set: (v: string) => void,
  ) =>
    variables ? (
      <VariableInput
        className={`${styles.input} ${styles.varInput}`}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        variables={variables}
        onChange={set}
      />
    ) : (
      <input
        className={styles.input}
        aria-label={ariaLabel}
        placeholder={placeholder}
        spellCheck={false}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    );
  const ghost = makeRow();
  const all = [...rows, ghost];

  const update = (row: T, patch: Partial<T>): void => {
    const isGhost = !rows.some((r) => r.id === row.id);
    if (isGhost) onChange([...rows, { ...row, ...patch }]);
    else onChange(rows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)));
  };
  const remove = (id: string): void => onChange(rows.filter((r) => r.id !== id));

  return (
    <table className={styles.table} aria-label={label}>
      <thead>
        <tr>
          <th className={styles.check}>
            <span className={styles.srOnly}>Enabled</span>
          </th>
          <th>Key</th>
          {renderExtra && <th className={styles.extra}>Type</th>}
          <th>Value</th>
          <th className={styles.actions}>
            <span className={styles.srOnly}>Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {all.map((row, i) => {
          const isGhost = i === rows.length;
          const patch = (p: Partial<T>): void => update(row, p);
          return (
            <tr key={row.id} className={!row.enabled && !isGhost ? styles.disabled : undefined}>
              <td className={styles.check}>
                {!isGhost && (
                  <input
                    type="checkbox"
                    aria-label={`Enable ${row.key || "row"}`}
                    checked={row.enabled}
                    onChange={(e) => patch({ enabled: e.target.checked } as Partial<T>)}
                  />
                )}
              </td>
              <td>
                {textInput(`${label} key ${i + 1}`, keyPlaceholder, row.key, (key) =>
                  patch({ key } as Partial<T>),
                )}
              </td>
              {renderExtra && (
                <td className={styles.extra}>{!isGhost && renderExtra(row, patch)}</td>
              )}
              <td>
                {renderValue && !isGhost
                  ? renderValue(row, patch)
                  : textInput(`${label} value ${i + 1}`, valuePlaceholder, row.value, (value) =>
                      patch({ value } as Partial<T>),
                    )}
              </td>
              <td className={styles.actions}>
                {!isGhost && (
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Remove ${row.key || "row"}`}
                    onClick={() => remove(row.id)}
                  >
                    ×
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
