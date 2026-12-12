import { ASSERTION_OPERATORS, ASSERTION_SOURCES, newId, type Assertion } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { useTabsStore } from "../../store/useTabsStore";
import btn from "../../components/Button.module.css";
import kv from "../../components/KeyValueTable.module.css";
import styles from "./AssertionsEditor.module.css";

const SOURCE_LABELS: Record<Assertion["source"], string> = {
  status: "Status code",
  header: "Header",
  jsonpath: "JSON body (JSONPath)",
  body_text: "Body text",
  response_time_ms: "Response time (ms)",
  size_bytes: "Body size (bytes)",
};

const OPERATOR_LABELS: Record<Assertion["operator"], string> = {
  eq: "equals",
  neq: "does not equal",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  contains: "contains",
  not_contains: "does not contain",
  exists: "exists",
  not_exists: "does not exist",
  matches_regex: "matches regex",
  is_type: "is type",
};

const needsPath = (s: Assertion["source"]): boolean => s === "header" || s === "jsonpath";
const needsExpected = (o: Assertion["operator"]): boolean => o !== "exists" && o !== "not_exists";

export function newAssertion(): Assertion {
  return { id: newId(), enabled: true, source: "status", operator: "eq", expected: "200" };
}

/** A table of checks that run against the response after every send. */
export function AssertionsEditor({ tab }: { tab: Tab }): JSX.Element {
  const { updateDraft } = useTabsStore.getState();
  const rows = tab.draft.assertions;
  const update = (id: string, patch: Partial<Assertion>): void =>
    updateDraft(tab.id, (d) => {
      const a = d.assertions.find((x) => x.id === id);
      if (a) Object.assign(a, patch);
    });
  const remove = (id: string): void =>
    updateDraft(tab.id, (d) => {
      d.assertions = d.assertions.filter((x) => x.id !== id);
    });

  return (
    <div className={styles.wrap}>
      {rows.length === 0 ? (
        <p className={styles.empty}>
          No assertions yet. Add one to check the status, a header, a JSON value, the body or the
          response time after every send.
        </p>
      ) : (
        <table className={kv.table} aria-label="Assertions">
          <thead>
            <tr>
              <th className={kv.check}>
                <span className={kv.srOnly}>Enabled</span>
              </th>
              <th>Source</th>
              <th>Path</th>
              <th>Operator</th>
              <th>Expected</th>
              <th className={kv.actions}>
                <span className={kv.srOnly}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a, i) => (
              <tr key={a.id} className={a.enabled ? undefined : kv.disabled}>
                <td className={kv.check}>
                  <input
                    type="checkbox"
                    aria-label={`Enable assertion ${i + 1}`}
                    checked={a.enabled}
                    onChange={(e) => update(a.id, { enabled: e.target.checked })}
                  />
                </td>
                <td>
                  <select
                    className={styles.select}
                    aria-label={`Assertion ${i + 1} source`}
                    value={a.source}
                    onChange={(e) =>
                      update(a.id, { source: e.target.value as Assertion["source"] })
                    }
                  >
                    {ASSERTION_SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {SOURCE_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {needsPath(a.source) ? (
                    <input
                      className={kv.input}
                      aria-label={`Assertion ${i + 1} path`}
                      placeholder={a.source === "header" ? "Content-Type" : "$.data[0].id"}
                      spellCheck={false}
                      value={a.path ?? ""}
                      onChange={(e) => update(a.id, { path: e.target.value })}
                    />
                  ) : (
                    <span className={styles.na}>—</span>
                  )}
                </td>
                <td>
                  <select
                    className={styles.select}
                    aria-label={`Assertion ${i + 1} operator`}
                    value={a.operator}
                    onChange={(e) =>
                      update(a.id, { operator: e.target.value as Assertion["operator"] })
                    }
                  >
                    {ASSERTION_OPERATORS.map((o) => (
                      <option key={o} value={o}>
                        {OPERATOR_LABELS[o]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  {needsExpected(a.operator) ? (
                    <input
                      className={kv.input}
                      aria-label={`Assertion ${i + 1} expected`}
                      placeholder={a.operator === "is_type" ? "string" : "Expected value"}
                      spellCheck={false}
                      value={a.expected ?? ""}
                      onChange={(e) => update(a.id, { expected: e.target.value })}
                    />
                  ) : (
                    <span className={styles.na}>—</span>
                  )}
                </td>
                <td className={kv.actions}>
                  <button
                    type="button"
                    className={kv.remove}
                    aria-label={`Remove assertion ${i + 1}`}
                    onClick={() => remove(a.id)}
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
              d.assertions.push(newAssertion());
            })
          }
        >
          Add assertion
        </button>
      </div>
    </div>
  );
}
