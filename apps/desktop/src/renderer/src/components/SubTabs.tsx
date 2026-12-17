import { useId, type KeyboardEvent } from "react";
import styles from "./SubTabs.module.css";

export type SubTab<T extends string> = { id: T; label: string; badge?: string | number };

type Props<T extends string> = {
  label: string;
  tabs: SubTab<T>[];
  value: T;
  onChange: (id: T) => void;
};

/** A row of tabs with ARIA roles and arrow-key navigation. */
export function SubTabs<T extends string>({ label, tabs, value, onChange }: Props<T>): JSX.Element {
  const base = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const index = tabs.findIndex((t) => t.id === value);
    const next = tabs[(index + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    if (!next) return;
    onChange(next.id);
    document.getElementById(`${base}-${next.id}`)?.focus();
  };
  return (
    <div className={styles.tabs} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
      {tabs.map((t) => (
        <button
          key={t.id}
          id={`${base}-${t.id}`}
          type="button"
          role="tab"
          aria-selected={t.id === value}
          tabIndex={t.id === value ? 0 : -1}
          className={styles.tab}
          onClick={() => onChange(t.id)}
        >
          {t.label}
          {t.badge !== undefined && t.badge !== 0 && (
            <span className={styles.badge}>{t.badge}</span>
          )}
        </button>
      ))}
    </div>
  );
}
