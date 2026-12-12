import { useEffect, useState } from "react";
import { errorMessage } from "../../lib/errors";
import btn from "../../components/Button.module.css";
import styles from "../../App.module.css";

/** "Version x is ready": shown once an update has downloaded in the background. */
export function UpdateNotice(): JSX.Element | null {
  const [version, setVersion] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const stop = window.api.on("update:ready", (v) => {
      setVersion(String(v));
      setDismissed(false);
    });
    window.api.app
      .pendingUpdate()
      .then((v) => v && setVersion(v))
      .catch(() => undefined);
    return stop;
  }, []);

  if (!version || dismissed) return null;
  return (
    <div role="status" className={styles.notice}>
      <span>
        {error ? `Could not restart into the update: ${error}` : `Dispatch ${version} is ready.`}
      </span>
      <button
        type="button"
        className={`${btn.button} ${btn.small} ${btn.primary}`}
        onClick={() => {
          window.api.app.installUpdate().catch((err: unknown) => setError(errorMessage(err)));
        }}
      >
        Restart to update
      </button>
      <button
        type="button"
        className={styles.iconButton}
        aria-label="Dismiss"
        onClick={() => setDismissed(true)}
      >
        ×
      </button>
    </div>
  );
}
