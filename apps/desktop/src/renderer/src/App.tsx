import { useCallback, useEffect, useRef, useState } from "react";
import type { Tab } from "../../common/schemas";
import { Splitter } from "./components/Splitter";
import { RequestBar } from "./features/request/RequestBar";
import { RequestEditor } from "./features/request/RequestEditor";
import { ResponsePane } from "./features/response/ResponsePane";
import { Sidebar } from "./features/sidebar/Sidebar";
import { ConfirmCloseDialog } from "./features/tabs/ConfirmCloseDialog";
import { SaveAsDialog } from "./features/tabs/SaveAsDialog";
import { TabBar } from "./features/tabs/TabBar";
import { useExecutionStore } from "./store/useExecutionStore";
import { persistTabs, selectActiveTab, SCRATCH_NAME, useTabsStore } from "./store/useTabsStore";
import { useTreeStore } from "./store/useTreeStore";
import styles from "./App.module.css";

type Dialog =
  | { kind: "save-as"; tabId: string; thenClose: boolean }
  | { kind: "confirm-close"; tabId: string }
  | null;

export function App(): JSX.Element {
  const [version, setVersion] = useState("");
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [split, setSplit] = useState(0.45);
  const [layout, setLayout] = useState<"vertical" | "horizontal">("vertical");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const loaded = useTabsStore((s) => s.loaded);
  const tab = useTabsStore(selectActiveTab);

  useEffect(() => {
    window.api.app
      .info()
      .then((info) => setVersion(info.version))
      .catch(() => setVersion(""));
    void useTabsStore.getState().init();
    return persistTabs();
  }, []);

  const finishClose = useCallback((tabId: string) => {
    useTabsStore.getState().closeTab(tabId);
    useExecutionStore.getState().forget(tabId);
  }, []);

  /** Save a tab: straight into its item, or through "Save as" for a scratch request. */
  const save = useCallback(
    async (t: Tab, thenClose = false): Promise<void> => {
      if (!t.itemId) {
        setDialog({ kind: "save-as", tabId: t.id, thenClose });
        return;
      }
      try {
        const item = await useTreeStore.getState().saveRequest(t.itemId, t.draft);
        useTabsStore.getState().markSaved(t.id, item);
        setSaveError(null);
        if (thenClose) finishClose(t.id);
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : String(err));
      }
    },
    [finishClose],
  );

  const requestClose = useCallback(
    (tabId: string) => {
      const t = useTabsStore.getState().tabs.find((x) => x.id === tabId);
      if (!t) return;
      if (t.dirty) setDialog({ kind: "confirm-close", tabId });
      else finishClose(tabId);
    },
    [finishClose],
  );

  // Keyboard shortcuts (Cmd on macOS, Ctrl elsewhere).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (dialog) return;
      const active = selectActiveTab(useTabsStore.getState());
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (e.key === "Escape" && active) {
        void useExecutionStore.getState().cancel(active.id);
        return;
      }
      if (!mod) return;
      if (key === "enter" && active) void useExecutionStore.getState().send(active.id);
      else if (key === "s" && active) void save(active);
      else if (key === "t") useTabsStore.getState().newTab();
      else if (key === "w" && active) requestClose(active.id);
      else if (key === "tab") useTabsStore.getState().cycle(e.shiftKey ? -1 : 1);
      else if (key === "l") document.getElementById("request-url")?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dialog, save, requestClose]);

  const dialogTab = dialog
    ? useTabsStore.getState().tabs.find((t) => t.id === dialog.tabId)
    : undefined;

  return (
    <div
      className={styles.app}
      style={{ gridTemplateColumns: sidebarOpen ? `${sidebarWidth}px 4px 1fr` : "0 0 1fr" }}
    >
      <header className={styles.titlebar}>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
          aria-expanded={sidebarOpen}
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          ☰
        </button>
        <span className={styles.brand}>Dispatch</span>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`Switch to ${layout === "vertical" ? "side-by-side" : "stacked"} layout`}
          title="Toggle request/response layout"
          onClick={() => setLayout(layout === "vertical" ? "horizontal" : "vertical")}
        >
          {layout === "vertical" ? "⬒" : "◨"}
        </button>
      </header>

      <aside className={styles.sidebar} hidden={!sidebarOpen}>
        {sidebarOpen && <Sidebar />}
      </aside>
      {sidebarOpen ? (
        <Splitter
          orientation="vertical"
          label="Resize sidebar"
          value={sidebarWidth}
          min={200}
          max={480}
          onChange={setSidebarWidth}
        />
      ) : (
        <span />
      )}

      <main className={styles.main}>
        <TabBar onClose={requestClose} />
        {saveError && (
          <div role="alert" className={styles.alert}>
            Could not save: {saveError}
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Dismiss"
              onClick={() => setSaveError(null)}
            >
              ×
            </button>
          </div>
        )}
        {loaded && tab ? (
          <div className={styles.workspace}>
            <RequestBar
              tab={tab}
              onSave={() => void save(tab)}
              onSaveAs={() => setDialog({ kind: "save-as", tabId: tab.id, thenClose: false })}
            />
            <div
              ref={splitRef}
              className={styles.split}
              data-layout={layout}
              style={
                layout === "vertical"
                  ? { gridTemplateRows: `${split}fr 4px ${1 - split}fr` }
                  : { gridTemplateColumns: `${split}fr 4px ${1 - split}fr` }
              }
            >
              <div className={styles.pane}>
                <RequestEditor key={tab.id} tab={tab} />
              </div>
              <Splitter
                orientation={layout === "vertical" ? "horizontal" : "vertical"}
                label="Resize request and response"
                value={split * 100}
                min={15}
                max={85}
                scale={() => {
                  const box = splitRef.current?.getBoundingClientRect();
                  const size = layout === "vertical" ? box?.height : box?.width;
                  return size ? 100 / size : 0.1;
                }}
                onChange={(v) => setSplit(v / 100)}
              />
              <div className={styles.pane}>
                <ResponsePane key={tab.id} tabId={tab.id} />
              </div>
            </div>
          </div>
        ) : (
          <div className={styles.loading}>Loading…</div>
        )}
      </main>

      <footer className={styles.statusbar}>
        <span>Offline · local workspace</span>
        <span className={styles.spacer} />
        <span>{version && `v${version}`}</span>
      </footer>

      {dialog?.kind === "save-as" && dialogTab && (
        <SaveAsDialog
          initialName={dialogTab.name === SCRATCH_NAME ? "" : dialogTab.name}
          onCancel={() => setDialog(null)}
          onSave={async (name, collectionId) => {
            const item = await useTreeStore
              .getState()
              .saveRequestAs(collectionId, name, dialogTab.draft);
            useTabsStore.getState().markSaved(dialogTab.id, item);
            const thenClose = dialog.thenClose;
            setDialog(null);
            if (thenClose) finishClose(dialogTab.id);
          }}
        />
      )}
      {dialog?.kind === "confirm-close" && dialogTab && (
        <ConfirmCloseDialog
          name={dialogTab.name}
          onCancel={() => setDialog(null)}
          onDiscard={() => {
            setDialog(null);
            finishClose(dialogTab.id);
          }}
          onSave={() => {
            setDialog(null);
            void save(dialogTab, true);
          }}
        />
      )}
    </div>
  );
}
