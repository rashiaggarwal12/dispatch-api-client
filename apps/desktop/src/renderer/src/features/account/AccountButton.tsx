import { useEffect, useRef, useState } from "react";
import { useAuthStore } from "../../store/useAuthStore";
import btn from "../../components/Button.module.css";
import styles from "../workspaces/Workspaces.module.css";

type Props = { onSignIn: () => void };

/** "Sign in", or the signed-in user's name with a menu to sign out. */
export function AccountButton({ onSignIn }: Props): JSX.Element | null {
  const cloud = useAuthStore((s) => s.cloud);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  if (!cloud.configured) return null;
  if (!cloud.user) {
    return (
      <button type="button" className={`${btn.button} ${btn.small}`} onClick={onSignIn}>
        Sign in
      </button>
    );
  }
  return (
    <div className={styles.menuWrap} ref={ref}>
      <button
        type="button"
        className={`${btn.button} ${btn.small}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${cloud.user.displayName}, account ${cloud.user.email}`}
        onClick={() => setOpen(!open)}
      >
        {cloud.user.displayName}
      </button>
      {open && (
        <div role="menu" className={styles.menu}>
          <div className={styles.menuNote}>{cloud.user.email}</div>
          <button
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() => {
              setOpen(false);
              void useAuthStore.getState().signOut();
            }}
          >
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
