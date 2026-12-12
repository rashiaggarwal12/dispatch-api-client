import { useEffect, useMemo, useState } from "react";
import type { Item } from "@dispatch/shared";
import { SubTabs } from "../../components/SubTabs";
import { useExecutionStore } from "../../store/useExecutionStore";
import { useHistoryStore } from "../../store/useHistoryStore";
import { useTabsStore } from "../../store/useTabsStore";
import { useTreeStore } from "../../store/useTreeStore";
import btn from "../../components/Button.module.css";
import styles from "./Sidebar.module.css";

type Section = "collections" | "history";

function CollectionsList(): JSX.Element {
  const items = useTreeStore((s) => s.items);
  const loaded = useTreeStore((s) => s.loaded);
  const error = useTreeStore((s) => s.error);
  const activeItemId = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.itemId);
  const childrenOf = useMemo(() => {
    const map = new Map<string | null, Item[]>();
    for (const item of items) {
      const list = map.get(item.parentId) ?? [];
      list.push(item);
      map.set(item.parentId, list);
    }
    return map;
  }, [items]);

  if (error) {
    return (
      <div role="alert" className={styles.error}>
        Could not load collections: {error}
      </div>
    );
  }
  if (!loaded) return <p className={styles.empty}>Loading…</p>;
  const roots = childrenOf.get(null) ?? [];
  if (roots.length === 0) {
    return (
      <div className={styles.empty}>
        <p>No collections yet.</p>
        <p>Save a request (Ctrl+S) to create your first collection.</p>
      </div>
    );
  }

  const render = (item: Item, depth: number): JSX.Element => {
    const kids = childrenOf.get(item.id) ?? [];
    if (item.kind === "request") {
      return (
        <li key={item.id} role="treeitem" aria-selected={item.id === activeItemId}>
          <button
            type="button"
            className={styles.row}
            style={{ paddingLeft: 8 + depth * 14 }}
            data-active={item.id === activeItemId}
            onClick={() => useTabsStore.getState().openItem(item)}
          >
            <span
              className={`${styles.method} ${styles[`m${item.request?.method ?? "GET"}`] ?? ""}`}
            >
              {item.request?.method ?? "GET"}
            </span>
            <span className={styles.name}>{item.name}</span>
          </button>
        </li>
      );
    }
    return (
      <li key={item.id} role="treeitem" aria-expanded="true" aria-selected={false}>
        <div className={styles.group} style={{ paddingLeft: 8 + depth * 14 }}>
          {item.kind === "collection" ? "▤" : "▸"} {item.name}
        </div>
        {kids.length > 0 && <ul role="group">{kids.map((k) => render(k, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <ul className={styles.list} role="tree" aria-label="Collections">
      {roots.map((r) => render(r, 0))}
    </ul>
  );
}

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

export function Sidebar(): JSX.Element {
  const [section, setSection] = useState<Section>("collections");
  useEffect(() => {
    void useTreeStore.getState().load();
    void useHistoryStore.getState().load();
  }, []);
  useEffect(() => {
    if (section === "history") void useHistoryStore.getState().load();
  }, [section]);

  return (
    <nav className={styles.sidebar} aria-label="Sidebar">
      <SubTabs<Section>
        label="Sidebar sections"
        value={section}
        onChange={setSection}
        tabs={[
          { id: "collections", label: "Collections" },
          { id: "history", label: "History" },
        ]}
      />
      <div className={styles.body}>
        {section === "collections" ? <CollectionsList /> : <HistoryList />}
      </div>
    </nav>
  );
}
