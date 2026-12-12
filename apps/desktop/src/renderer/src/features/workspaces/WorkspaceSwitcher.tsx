import { useEffect, useRef, useState } from "react";
import { selectActiveRole, useAuthStore } from "../../store/useAuthStore";
import btn from "../../components/Button.module.css";
import styles from "./Workspaces.module.css";

type Props = {
  onNew: () => void;
  onJoin: () => void;
  onSettings: () => void;
};

/** Pick what the sidebar shows: Personal (this device) or one of the user's workspaces. */
export function WorkspaceSwitcher({ onNew, onJoin, onSettings }: Props): JSX.Element | null {
  const cloud = useAuthStore((s) => s.cloud);
  const role = useAuthStore(selectActiveRole);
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

  if (!cloud.configured || !cloud.user) return null;
  return (
    <div className={styles.switcher}>
      <select
        className={btn.select}
        style={{ height: 26, fontSize: 12, maxWidth: 200 }}
        aria-label="Workspace"
        value={cloud.activeId ?? ""}
        onChange={(e) => void useAuthStore.getState().setActive(e.target.value || null)}
      >
        <option value="">Personal (this device)</option>
        {cloud.workspaces.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
      {role === "viewer" && <span className={styles.badge}>View only</span>}
      <div className={styles.menuWrap} ref={ref}>
        <button
          type="button"
          className={`${btn.button} ${btn.small}`}
          aria-label="Workspace actions"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          ⋯
        </button>
        {open && (
          <div role="menu" className={styles.menu} aria-label="Workspace actions">
            {cloud.activeId && (
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  setOpen(false);
                  onSettings();
                }}
              >
                Members and activity…
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setOpen(false);
                onNew();
              }}
            >
              New workspace…
            </button>
            <button
              type="button"
              role="menuitem"
              className={styles.menuItem}
              onClick={() => {
                setOpen(false);
                onJoin();
              }}
            >
              Join with invite link…
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
