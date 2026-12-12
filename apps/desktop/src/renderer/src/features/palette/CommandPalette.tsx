import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Item } from "@dispatch/shared";
import { matchScore } from "../../lib/match";
import { useTabsStore } from "../../store/useTabsStore";
import { useTreeStore } from "../../store/useTreeStore";
import styles from "./CommandPalette.module.css";

export type PaletteAction = { id: string; label: string; hint?: string; run: () => void };

type Entry =
  | { kind: "action"; id: string; label: string; hint?: string; run: () => void }
  | { kind: "request"; id: string; label: string; hint: string; item: Item };

type Props = { actions: PaletteAction[]; onClose: () => void };

/** Ctrl+K: search saved requests and app actions from the keyboard. */
export function CommandPalette({ actions, onClose }: Props): JSX.Element {
  const items = useTreeStore((s) => s.items);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);

  const entries = useMemo((): Entry[] => {
    const byId = new Map(items.map((i) => [i.id, i]));
    const pathOf = (item: Item): string => {
      const parts: string[] = [];
      for (let p = item.parentId; p; p = byId.get(p)?.parentId ?? null) {
        const parent = byId.get(p);
        if (!parent) break;
        parts.unshift(parent.name);
      }
      return parts.join(" / ");
    };
    const all: Entry[] = [
      ...actions.map((a) => ({ kind: "action" as const, ...a })),
      ...items
        .filter((i) => i.kind === "request")
        .map((item) => ({
          kind: "request" as const,
          id: item.id,
          label: `${item.request?.method ?? "GET"} ${item.name}`,
          hint: pathOf(item),
          item,
        })),
    ];
    if (query.trim() === "") return all.slice(0, 50);
    return all
      .map((e) => ({ e, score: matchScore(`${e.label} ${e.hint ?? ""}`, query) }))
      .filter((x): x is { e: Entry; score: number } => x.score !== null)
      .sort((a, b) => a.score - b.score)
      .slice(0, 50)
      .map((x) => x.e);
  }, [actions, items, query]);

  useEffect(() => setIndex(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  const choose = (entry: Entry | undefined): void => {
    if (!entry) return;
    onClose();
    if (entry.kind === "request") useTabsStore.getState().openItem(entry.item);
    else entry.run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setIndex((i) => (entries.length === 0 ? 0 : (i + step + entries.length) % entries.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(entries[index]);
    }
  };

  const activeId = entries[index]
    ? `palette-${entries[index].kind}-${entries[index].id}`
    : undefined;

  return (
    <dialog
      ref={dialog}
      className={styles.palette}
      aria-label="Command palette"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
    >
      <input
        className={styles.input}
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={activeId}
        aria-label="Search requests and actions"
        placeholder="Search requests and actions…"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <ul id="palette-list" ref={list} role="listbox" className={styles.list}>
        {entries.length === 0 && <li className={styles.empty}>No matches.</li>}
        {entries.map((entry, i) => (
          <li
            key={`${entry.kind}-${entry.id}`}
            id={`palette-${entry.kind}-${entry.id}`}
            role="option"
            aria-selected={i === index}
            data-index={i}
            className={styles.option}
            onMouseMove={() => setIndex(i)}
            onClick={() => choose(entry)}
          >
            <span className={styles.kind}>{entry.kind === "request" ? "Request" : "Action"}</span>
            <span className={styles.label}>{entry.label}</span>
            {entry.hint && <span className={styles.hint}>{entry.hint}</span>}
          </li>
        ))}
      </ul>
    </dialog>
  );
}
