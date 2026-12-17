import type { KeyboardEvent } from "react";
import { methodBadge } from "../../lib/format";
import { useTabsStore } from "../../store/useTabsStore";
import styles from "./TabBar.module.css";

type Props = { onClose: (tabId: string) => void };

export function TabBar({ onClose }: Props): JSX.Element {
  const tabs = useTabsStore((s) => s.tabs);
  const activeTabId = useTabsStore((s) => s.activeTabId);
  const { setActive, newTab } = useTabsStore.getState();

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Delete" && activeTabId) {
      e.preventDefault();
      onClose(activeTabId);
      return;
    }
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    useTabsStore.getState().cycle(e.key === "ArrowRight" ? 1 : -1);
    const id = useTabsStore.getState().activeTabId;
    if (id) document.getElementById(`tab-${id}`)?.focus();
  };

  return (
    <div className={styles.bar}>
      <div className={styles.tabs} role="tablist" aria-label="Open requests" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <div key={t.id} role="none" className={styles.tab} data-active={t.id === activeTabId}>
            <button
              id={`tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={t.id === activeTabId}
              tabIndex={t.id === activeTabId ? 0 : -1}
              aria-keyshortcuts="Delete"
              className={styles.label}
              title={t.draft.url || t.name}
              onClick={() => setActive(t.id)}
              onAuxClick={(e) => {
                if (e.button === 1) onClose(t.id);
              }}
            >
              <span className={`${styles.method} ${styles[`m${methodBadge(t.draft)}`] ?? ""}`}>
                {methodBadge(t.draft)}
              </span>
              <span className={styles.name}>{t.name}</span>
              {t.dirty && (
                <span className={styles.dirty} aria-label="Unsaved changes" title="Unsaved changes">
                  ●
                </span>
              )}
            </button>
            {/* Only tabs may sit in a tablist, so this is for the mouse; Delete or Ctrl+W close
                the focused tab from the keyboard. */}
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              className={styles.close}
              title="Close (Ctrl+W)"
              onClick={() => onClose(t.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        className={styles.add}
        aria-label="New request tab"
        title="New tab (Ctrl+T)"
        onClick={() => newTab()}
      >
        +
      </button>
    </div>
  );
}
