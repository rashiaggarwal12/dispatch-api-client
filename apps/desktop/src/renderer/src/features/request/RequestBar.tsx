import { HTTP_METHODS, type HttpMethod } from "@dispatch/shared";
import type { Tab } from "../../../../common/schemas";
import { useExecutionStore, useTabExecution } from "../../store/useExecutionStore";
import { useTabsStore } from "../../store/useTabsStore";
import styles from "./RequestBar.module.css";

type Props = { tab: Tab; onSave: () => void; onSaveAs: () => void };

export function RequestBar({ tab, onSave, onSaveAs }: Props): JSX.Element {
  const running = useTabExecution(tab.id).runningId !== null;
  const { updateDraft, setUrl } = useTabsStore.getState();
  const { send, cancel } = useExecutionStore.getState();

  return (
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
      <input
        id="request-url"
        aria-label="Request URL"
        className={styles.url}
        placeholder="https://api.example.com/users"
        value={tab.draft.url}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setUrl(tab.id, e.target.value)}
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
    </form>
  );
}
