import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { methodBadge } from "../../lib/format";
import type { Item } from "@dispatch/shared";
import { Modal } from "../../components/Modal";
import { errorMessage } from "../../lib/errors";
import { dropTarget, type DropSpot } from "../../lib/tree";
import { useAuthStore } from "../../store/useAuthStore";
import { useTabsStore } from "../../store/useTabsStore";
import { useTreeStore } from "../../store/useTreeStore";
import btn from "../../components/Button.module.css";
import { RunnerDialog } from "../runner/RunnerDialog";
import { ItemSettingsDialog } from "./ItemSettingsDialog";
import styles from "./Sidebar.module.css";

type Pending =
  | { kind: "delete"; item: Item; count: number }
  | { kind: "settings"; item: Item }
  | { kind: "run"; item: Item }
  | null;

type Props = {
  onImport: () => void;
  onMoveToWorkspace: (item: Item) => void;
  onSignIn: () => void;
};

function RowMenu({
  item,
  onAction,
  canMove,
}: {
  item: Item;
  onAction: (action: string) => void;
  /** Offer "Move to workspace" (Personal collections, signed in). */
  canMove: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const actions: [string, string][] =
    item.kind === "request"
      ? [
          ["rename", "Rename"],
          ["duplicate", "Duplicate"],
          ["delete", "Delete…"],
        ]
      : [
          ["new-request", "New request here"],
          ["new-folder", "New folder"],
          ["run", "Run…"],
          ["rename", "Rename"],
          ["duplicate", "Duplicate"],
          ["settings", item.kind === "collection" ? "Auth and variables…" : "Folder auth…"],
          ...(item.kind === "collection"
            ? ([
                ["export-dispatch", "Export as Dispatch JSON…"],
                ["export-postman", "Export as Postman v2.1…"],
              ] as [string, string][])
            : []),
          ...(canMove ? ([["move-to-workspace", "Move to workspace…"]] as [string, string][]) : []),
          ["delete", "Delete…"],
        ];

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const buttons = [
      ...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []),
    ];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      buttons[(index + step + buttons.length) % buttons.length]?.focus();
    }
  };

  return (
    <div className={styles.menuWrap} ref={ref} onKeyDown={onKeyDown}>
      <button
        type="button"
        className={styles.menuButton}
        aria-label={`Actions for ${item.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
      >
        ⋯
      </button>
      {open && (
        <div role="menu" className={styles.menu} aria-label={`${item.name} actions`}>
          {actions.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              className={styles.menuItem}
              data-danger={id === "delete" || undefined}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                onAction(id);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CollectionTree({ onImport, onMoveToWorkspace, onSignIn }: Props): JSX.Element {
  const signedIn = useAuthStore((s) => s.cloud.user !== null);
  const configured = useAuthStore((s) => s.cloud.configured);
  const workspaceName = useAuthStore(
    (s) => s.cloud.workspaces.find((w) => w.id === s.cloud.activeId)?.name ?? null,
  );
  const items = useTreeStore((s) => s.items);
  const loaded = useTreeStore((s) => s.loaded);
  const loadError = useTreeStore((s) => s.error);
  const tree = useTreeStore.getState();
  const activeItemId = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.itemId);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [spot, setSpot] = useState<DropSpot | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const childrenOf = useMemo(() => {
    const map = new Map<string | null, Item[]>();
    for (const item of items) {
      const list = map.get(item.parentId) ?? [];
      list.push(item);
      map.set(item.parentId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);
    return map;
  }, [items]);

  const run = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      setError(null);
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const expand = (id: string): void =>
    setCollapsed((c) => {
      const next = new Set(c);
      next.delete(id);
      return next;
    });

  const onAction = (item: Item, action: string): void => {
    switch (action) {
      case "new-request":
        void run(async () => {
          const created = await tree.createChild(item.id, "request", "New request");
          expand(item.id);
          useTabsStore.getState().openItem(created);
          setRenaming(created.id);
        });
        break;
      case "new-folder":
        void run(async () => {
          const created = await tree.createChild(item.id, "folder", "New folder");
          expand(item.id);
          setRenaming(created.id);
        });
        break;
      case "rename":
        setRenaming(item.id);
        break;
      case "duplicate":
        void run(() => tree.duplicate(item.id));
        break;
      case "settings":
        setPending({ kind: "settings", item });
        break;
      case "run":
        setPending({ kind: "run", item });
        break;
      case "export-dispatch":
      case "export-postman":
        void run(async () => {
          const saved = await window.api.importExport.exportCollection({
            collectionId: item.id,
            format: action === "export-dispatch" ? "dispatch" : "postman",
          });
          if (saved) setNotice(`Exported ${item.name}.`);
        });
        break;
      case "move-to-workspace":
        onMoveToWorkspace(item);
        break;
      case "delete": {
        const count = countSubtree(item.id);
        setPending({ kind: "delete", item, count });
        break;
      }
    }
  };

  const countSubtree = (id: string): number =>
    1 + (childrenOf.get(id) ?? []).reduce((n, c) => n + countSubtree(c.id), 0);

  const moveBy = (item: Item, step: -1 | 1): void => {
    const siblings = childrenOf.get(item.parentId) ?? [];
    const index = siblings.findIndex((s) => s.id === item.id);
    const target = siblings[index + step];
    if (!target) return;
    const beforeId = step === -1 ? target.id : (siblings[index + 2]?.id ?? null);
    void run(() => tree.move(item.id, item.parentId, beforeId));
  };

  const onDragOver = (e: DragEvent<HTMLElement>, item: Item): void => {
    const dragged = items.find((i) => i.id === dragId);
    if (!dragged) return;
    const box = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - box.top) / box.height;
    const where: DropSpot["where"] =
      item.kind === "request"
        ? y < 0.5
          ? "before"
          : "after"
        : y < 0.25
          ? "before"
          : y > 0.75 && collapsed.has(item.id)
            ? "after"
            : "inside";
    const next = { targetId: item.id, where };
    if (!dropTarget(items, dragged, next)) {
      setSpot(null);
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (spot?.targetId !== next.targetId || spot.where !== next.where) setSpot(next);
  };

  const onDrop = (e: DragEvent<HTMLElement>): void => {
    e.preventDefault();
    const dragged = items.find((i) => i.id === dragId);
    const target = dragged && spot ? dropTarget(items, dragged, spot) : null;
    setDragId(null);
    setSpot(null);
    if (!dragged || !target) return;
    if (target.parentId) expand(target.parentId);
    void run(() => tree.move(dragged.id, target.parentId, target.beforeId));
  };

  const renderName = (item: Item): JSX.Element =>
    renaming === item.id ? (
      <RenameInput
        initial={item.name}
        onDone={(name) => {
          setRenaming(null);
          if (name && name !== item.name) void run(() => tree.saveItem({ ...item, name }));
        }}
      />
    ) : (
      <span className={styles.name}>{item.name}</span>
    );

  const render = (item: Item, depth: number): JSX.Element => {
    const kids = childrenOf.get(item.id) ?? [];
    const isOpen = !collapsed.has(item.id);
    const dropping = spot?.targetId === item.id ? spot.where : undefined;
    const common = {
      draggable: renaming !== item.id,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", item.name);
        setDragId(item.id);
      },
      onDragEnd: () => {
        setDragId(null);
        setSpot(null);
      },
      onDragOver: (e: DragEvent<HTMLElement>) => onDragOver(e, item),
      onDrop,
      "data-drop": dropping,
      "data-testid": `tree-${item.kind}`,
    };
    const onRowKey = (e: KeyboardEvent<HTMLElement>): void => {
      if (renaming === item.id) return;
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        moveBy(item, e.key === "ArrowUp" ? -1 : 1);
      } else if (e.key === "F2") {
        e.preventDefault();
        setRenaming(item.id);
      } else if (e.key === "Delete") {
        e.preventDefault();
        onAction(item, "delete");
      } else if (item.kind !== "request" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        setCollapsed((c) => {
          const next = new Set(c);
          if (e.key === "ArrowLeft") next.add(item.id);
          else next.delete(item.id);
          return next;
        });
      }
    };

    if (item.kind === "request") {
      return (
        <li key={item.id} role="treeitem" aria-selected={item.id === activeItemId}>
          <div
            className={styles.rowWrap}
            style={{ paddingLeft: 8 + depth * 14 }}
            data-active={item.id === activeItemId}
            data-dragging={dragId === item.id || undefined}
            {...common}
          >
            {renaming === item.id ? (
              <div className={styles.row}>
                <span className={styles.method}>{methodBadge(item.request)}</span>
                {renderName(item)}
              </div>
            ) : (
              <button
                type="button"
                className={styles.row}
                onClick={() => useTabsStore.getState().openItem(item)}
                onKeyDown={onRowKey}
                title="Alt+↑/↓ to reorder, F2 to rename"
              >
                <span
                  className={`${styles.method} ${styles[`m${methodBadge(item.request)}`] ?? ""}`}
                >
                  {methodBadge(item.request)}
                </span>
                {renderName(item)}
              </button>
            )}
            <RowMenu item={item} canMove={false} onAction={(a) => onAction(item, a)} />
          </div>
        </li>
      );
    }
    return (
      <li key={item.id} role="treeitem" aria-expanded={isOpen} aria-selected={false}>
        <div
          className={styles.rowWrap}
          style={{ paddingLeft: 4 + depth * 14 }}
          data-dragging={dragId === item.id || undefined}
          {...common}
        >
          {renaming === item.id ? (
            <div className={`${styles.row} ${styles.group}`}>
              <span className={styles.chevron} aria-hidden="true">
                {isOpen ? "▾" : "▸"}
              </span>
              {renderName(item)}
            </div>
          ) : (
            <button
              type="button"
              className={`${styles.row} ${styles.group}`}
              aria-label={`${item.name}, ${item.kind}`}
              onClick={() =>
                setCollapsed((c) => {
                  const next = new Set(c);
                  if (next.has(item.id)) next.delete(item.id);
                  else next.add(item.id);
                  return next;
                })
              }
              onKeyDown={onRowKey}
              title="Alt+↑/↓ to reorder, F2 to rename"
            >
              <span className={styles.chevron} aria-hidden="true">
                {isOpen ? "▾" : "▸"}
              </span>
              <span aria-hidden="true">{item.kind === "collection" ? "▤" : "▫"}</span>
              {renderName(item)}
            </button>
          )}
          <RowMenu
            item={item}
            canMove={signedIn && item.kind === "collection" && item.workspaceId === null}
            onAction={(a) => onAction(item, a)}
          />
        </div>
        {isOpen &&
          (kids.length > 0 ? (
            <ul role="group">{kids.map((k) => render(k, depth + 1))}</ul>
          ) : (
            <p className={styles.emptyFolder} style={{ paddingLeft: 30 + depth * 14 }}>
              Empty
            </p>
          ))}
      </li>
    );
  };

  const roots = childrenOf.get(null) ?? [];
  const pendingDelete = pending?.kind === "delete" ? pending : null;
  const pendingSettings = pending?.kind === "settings" ? pending : null;
  const pendingRun = pending?.kind === "run" ? pending : null;

  return (
    <div className={styles.history}>
      <div className={styles.historyTools}>
        {creating ? (
          <form
            className={styles.inlineForm}
            onSubmit={(e) => {
              e.preventDefault();
              const name = newName.trim();
              if (!name) return;
              setCreating(false);
              setNewName("");
              void run(() => tree.createCollection(name));
            }}
          >
            <input
              className={styles.search}
              aria-label="New collection name"
              placeholder="Collection name"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setCreating(false)}
            />
            <button type="submit" className={`${btn.button} ${btn.small} ${btn.primary}`}>
              Create
            </button>
          </form>
        ) : (
          <>
            <button
              type="button"
              className={`${btn.button} ${btn.small}`}
              onClick={() => setCreating(true)}
            >
              New collection
            </button>
            <button type="button" className={`${btn.button} ${btn.small}`} onClick={onImport}>
              Import…
            </button>
          </>
        )}
      </div>
      {(loadError ?? error) && (
        <div role="alert" className={styles.error}>
          {loadError ? `Could not load collections: ${loadError}` : error}
        </div>
      )}
      {notice && (
        <div role="status" className={styles.notice}>
          {notice}
        </div>
      )}
      {!loaded ? (
        <p className={styles.empty}>Loading…</p>
      ) : roots.length === 0 ? (
        <div className={styles.empty}>
          <p>{workspaceName ? `No collections in ${workspaceName} yet.` : "No collections yet."}</p>
          <p>Create one, import a Postman collection, or save a request (Ctrl+S).</p>
          {configured && !signedIn && (
            <p>
              You're not signed in, so collections stay on this device.{" "}
              <button type="button" className={btn.link} onClick={onSignIn}>
                Sign in to share them with a team.
              </button>
            </p>
          )}
        </div>
      ) : (
        <ul className={styles.list} role="tree" aria-label="Collections">
          {roots.map((r) => render(r, 0))}
        </ul>
      )}

      {pendingDelete && (
        <Modal
          title={`Delete ${pendingDelete.item.name}?`}
          onClose={() => setPending(null)}
          footer={
            <>
              <button type="button" className={btn.button} onClick={() => setPending(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={`${btn.button} ${btn.danger}`}
                onClick={() => {
                  setPending(null);
                  void run(() => tree.remove(pendingDelete.item.id));
                }}
              >
                Delete
              </button>
            </>
          }
        >
          <p>
            {pendingDelete.count > 1
              ? `This deletes the ${pendingDelete.item.kind} and the ${pendingDelete.count - 1} item${pendingDelete.count === 2 ? "" : "s"} inside it.`
              : `This deletes the ${pendingDelete.item.kind}.`}{" "}
            Open tabs keep their drafts as unsaved requests.
          </p>
        </Modal>
      )}
      {pendingRun && <RunnerDialog root={pendingRun.item} onClose={() => setPending(null)} />}
      {pendingSettings && (
        <ItemSettingsDialog
          item={pendingSettings.item}
          onClose={() => setPending(null)}
          onSave={async (item) => {
            await tree.saveItem(item);
            setPending(null);
          }}
        />
      )}
    </div>
  );
}

function RenameInput({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (name: string | null) => void;
}): JSX.Element {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null): void => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <input
      className={styles.rename}
      aria-label="Name"
      autoFocus
      value={value}
      maxLength={200}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(value.trim() || null);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={() => finish(value.trim() || null)}
    />
  );
}
