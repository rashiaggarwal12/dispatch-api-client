import { useAuthStore } from "../../store/useAuthStore";
import { useSyncStore } from "../../store/useSyncStore";
import styles from "../../App.module.css";

/** Banners for conflict copies made by sync and for invite outcomes. */
export function Notices(): JSX.Element | null {
  const conflicts = useSyncStore((s) => s.conflicts);
  const invite = useAuthStore((s) => s.invite);
  if (conflicts.length === 0 && !invite) return null;
  return (
    <>
      {conflicts.length > 0 && (
        <div role="alert" className={styles.notice}>
          <span>
            {conflicts.length === 1
              ? `“${conflicts[0]?.name}” was changed by someone else. Their version is kept, and yours is saved as “${conflicts[0]?.copyName}”.`
              : `${conflicts.length} items were changed by someone else. Their versions are kept, and yours are saved as “(conflict copy)”.`}
          </span>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Dismiss"
            onClick={() => useSyncStore.getState().dismissConflicts()}
          >
            ×
          </button>
        </div>
      )}
      {invite && (
        <div
          role={invite.ok ? "status" : "alert"}
          className={invite.ok ? styles.notice : styles.alert}
        >
          <span>{invite.ok ? `You joined ${invite.workspaceName}.` : invite.message}</span>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Dismiss"
            onClick={() => useAuthStore.getState().setInvite(null)}
          >
            ×
          </button>
        </div>
      )}
    </>
  );
}
