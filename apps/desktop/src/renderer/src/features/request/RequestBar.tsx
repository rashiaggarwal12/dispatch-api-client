import { HTTP_METHODS, type HttpMethod } from "@dispatch/shared";
import { useExecutionStore } from "../../store/useExecutionStore";
import styles from "./RequestBar.module.css";

export function RequestBar(): JSX.Element {
  const request = useExecutionStore((s) => s.request);
  const running = useExecutionStore((s) => s.runningId !== null);
  const { setMethod, setUrl, setBodyText, send, cancel } = useExecutionStore.getState();
  const bodyText = request.body.type === "json" ? request.body.text : "";

  return (
    <>
      <form
        className={styles.bar}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <select
          aria-label="HTTP method"
          className={styles.method}
          value={request.method}
          onChange={(e) => setMethod(e.target.value as HttpMethod)}
        >
          {HTTP_METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <input
          aria-label="Request URL"
          className={styles.url}
          placeholder="https://api.example.com/users"
          value={request.url}
          spellCheck={false}
          onChange={(e) => setUrl(e.target.value)}
        />
        {running ? (
          <button
            type="button"
            className={`${styles.button} ${styles.cancel}`}
            onClick={() => void cancel()}
          >
            Cancel
          </button>
        ) : (
          <button type="submit" className={styles.button} disabled={request.url.trim() === ""}>
            Send
          </button>
        )}
      </form>
      <div className={styles.body}>
        <label htmlFor="body-text">Body (JSON)</label>
        <textarea
          id="body-text"
          spellCheck={false}
          value={bodyText}
          onChange={(e) => setBodyText(e.target.value)}
        />
      </div>
    </>
  );
}
