import type { Item } from "@dispatch/shared";
import { useEffect, useMemo, useState } from "react";
import { SubTabs } from "../../components/SubTabs";
import { useExecutionStore } from "../../store/useExecutionStore";
import { useHistoryStore } from "../../store/useHistoryStore";
import { useTabsStore } from "../../store/useTabsStore";
import { useEnvStore } from "../../store/useEnvStore";
import { useTreeStore } from "../../store/useTreeStore";
import { CollectionTree } from "./CollectionTree";
import { EnvironmentsPanel } from "./EnvironmentsPanel";
import btn from "../../components/Button.module.css";
import styles from "./Sidebar.module.css";

export type SidebarSection = "collections" | "environments" | "history";

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function HistoryList(): JSX.Element {
  const entries = useHistoryStore((s) => s.entries);
  const query = useHistoryStore((s) => s.query);
  const error = useHistoryStore((s) => s.error);
  const { setQuery, clear } = useHistoryStore.getState();
  const [confirming, setConfirming] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const out: { day: string; items: typeof entries }[] = [];
    for (const e of entries) {
      const day = dayLabel(e.executedAt);
      const last = out[out.length - 1];
      if (last?.day === day) last.items.push(e);
      else out.push({ day, items: [e] });
    }
    return out;
  }, [entries]);

  const open = async (id: string): Promise<void> => {
    try {
      const entry = await window.api.history.get(id);
      if (!entry) return setOpenError("This history entry no longer exists.");
      setOpenError(null);
      const tabId = useTabsStore
        .getState()
        .newTab(entry.request, `${entry.method} ${entry.url}`.slice(0, 200));
      useExecutionStore.getState().showResult(tabId, entry.result, true);
    } catch (err) {
      setOpenError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className={styles.history}>
      <div className={styles.historyTools}>
        <input
          type="search"
          className={styles.search}
          placeholder="Search URL or method"
          aria-label="Search history"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {confirming ? (
          <>
            <button
              type="button"
              className={`${btn.button} ${btn.small} ${btn.danger}`}
              onClick={() => {
                setConfirming(false);
                void clear();
              }}
            >
              Clear all
            </button>
            <button
              type="button"
              className={`${btn.button} ${btn.small}`}
              onClick={() => setConfirming(false)}
            >
              Keep
            </button>
          </>
        ) : (
          <button
            type="button"
            className={`${btn.button} ${btn.small}`}
            disabled={entries.length === 0 && query === ""}
            onClick={() => setConfirming(true)}
          >
            Clear history
          </button>
        )}
      </div>
      {(error ?? openError) && (
        <div role="alert" className={styles.error}>
          {error ?? openError}
        </div>
      )}
      {entries.length === 0 ? (
        <p className={styles.empty}>
          {query ? "No matching requests." : "Requests you send will appear here."}
        </p>
      ) : (
        <div className={styles.list}>
          {groups.map((g) => (
            <section key={g.day} aria-label={g.day}>
              <h3 className={styles.day}>{g.day}</h3>
              <ul>
                {g.items.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      className={styles.row}
                      title={e.url}
                      data-testid="history-entry"
                      onClick={() => void open(e.id)}
                    >
                      <span className={`${styles.method} ${styles[`m${e.method}`] ?? ""}`}>
                        {e.method}
                      </span>
                      <span className={styles.name}>{e.url}</span>
                      <span className={styles.status}>{e.status ?? "ERR"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

type Props = {
  section: SidebarSection;
  onSection: (s: SidebarSection) => void;
  onImport: () => void;
  onMoveToWorkspace: (item: Item) => void;
  onSignIn: () => void;
};

export function Sidebar({
  section,
  onSection: setSection,
  onImport,
  onMoveToWorkspace,
  onSignIn,
}: Props): JSX.Element {
  useEffect(() => {
    void useTreeStore.getState().load();
    void useHistoryStore.getState().load();
    void useEnvStore.getState().load();
  }, []);
  useEffect(() => {
    if (section === "history") void useHistoryStore.getState().load();
  }, [section]);

  return (
    <nav className={styles.sidebar} aria-label="Sidebar">
      <SubTabs<SidebarSection>
        label="Sidebar sections"
        value={section}
        onChange={setSection}
        tabs={[
          { id: "collections", label: "Collections" },
          { id: "environments", label: "Envs" },
          { id: "history", label: "History" },
        ]}
      />
      <div className={styles.body}>
        {section === "collections" && (
          <CollectionTree
            onImport={onImport}
            onMoveToWorkspace={onMoveToWorkspace}
            onSignIn={onSignIn}
          />
        )}
        {section === "environments" && <EnvironmentsPanel />}
        {section === "history" && <HistoryList />}
      </div>
    </nav>
  );
}
