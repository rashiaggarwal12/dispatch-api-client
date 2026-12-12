import { useEffect, useState } from "react";
import { describeSync, useSyncStore } from "../../store/useSyncStore";
import styles from "../../App.module.css";

/** Sync state in the status bar; an error offers a retry. */
export function SyncStatusView(): JSX.Element {
  const status = useSyncStore((s) => s.status);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const text = describeSync(status, now);
  if (status.state === "error") {
    return (
      <button
        type="button"
        className={styles.statusButton}
        title={status.message ?? undefined}
        onClick={() => void useSyncStore.getState().syncNow()}
      >
        {text} (retry)
      </button>
    );
  }
  return (
    <span role="status" aria-label="Sync status" data-sync-state={status.state}>
      {text}
    </span>
  );
}
