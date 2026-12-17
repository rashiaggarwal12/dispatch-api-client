import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "@dispatch/shared";
import type { Tab } from "../../common/schemas";
import { AccountButton } from "./features/account/AccountButton";
import { SignInDialog } from "./features/account/SignInDialog";
import { Notices } from "./features/sync/Notices";
import { UpdateNotice } from "./features/update/UpdateNotice";
import { SettingsDialog } from "./features/settings/SettingsDialog";
import { SyncStatusView } from "./features/sync/SyncStatusView";
import {
  JoinWorkspaceDialog,
  MoveToWorkspaceDialog,
  NewWorkspaceDialog,
} from "./features/workspaces/WorkspaceDialogs";
import { WorkspacePanel } from "./features/workspaces/WorkspacePanel";
import { WorkspaceSwitcher } from "./features/workspaces/WorkspaceSwitcher";
import { startCloud } from "./lib/cloud-events";
import { useAuthStore } from "./store/useAuthStore";
import { useSettingsStore } from "./store/useSettingsStore";
import { useSyncStore } from "./store/useSyncStore";
import { Splitter } from "./components/Splitter";
import { RequestBar } from "./features/request/RequestBar";
import { RequestEditor } from "./features/request/RequestEditor";
import { ResponsePane } from "./features/response/ResponsePane";
import { CodeSnippetDialog } from "./features/codegen/CodeSnippetDialog";
import { ImportDialog } from "./features/import/ImportDialog";
import { CommandPalette, type PaletteAction } from "./features/palette/CommandPalette";
import { Sidebar, type SidebarSection } from "./features/sidebar/Sidebar";
import { ConfirmCloseDialog } from "./features/tabs/ConfirmCloseDialog";
import { SaveAsDialog } from "./features/tabs/SaveAsDialog";
import { TabBar } from "./features/tabs/TabBar";
import { unresolvedIn, useVariableContext } from "./lib/variables";
import { useEnvStore } from "./store/useEnvStore";
import { useExecutionStore } from "./store/useExecutionStore";
import { persistTabs, selectActiveTab, SCRATCH_NAME, useTabsStore } from "./store/useTabsStore";
import { useTreeStore } from "./store/useTreeStore";
import { startWebSockets, useWsStore } from "./store/useWsStore";
import { WsPane } from "./features/websocket/WsPane";
import styles from "./App.module.css";

type Dialog =
  | { kind: "save-as"; tabId: string; thenClose: boolean }
  | { kind: "confirm-close"; tabId: string }
  | { kind: "import" }
  | { kind: "code"; tabId: string }
  | { kind: "palette" }
  | { kind: "sign-in" }
  | { kind: "settings" }
  | { kind: "new-workspace" }
  | { kind: "join-workspace" }
  | { kind: "workspace"; workspaceId: string }
  | { kind: "move-to-workspace"; item: Item }
  | null;

function EnvSelector(): JSX.Element {
  const environments = useEnvStore((s) => s.environments);
  const globalsId = useEnvStore((s) => s.globalsId);
  const activeId = useEnvStore((s) => s.activeId);
  return (
    <select
      className={styles.envSelect}
      aria-label="Active environment"
      value={activeId ?? ""}
      onChange={(e) => void useEnvStore.getState().setActive(e.target.value || null)}
    >
      <option value="">No environment</option>
      {environments
        .filter((env) => env.id !== globalsId)
        .map((env) => (
          <option key={env.id} value={env.id}>
            {env.name}
          </option>
        ))}
    </select>
  );
}

function UnresolvedWarning({ tab }: { tab: Tab }): JSX.Element | null {
  const ctx = useVariableContext(tab.itemId);
  const names = useMemo(() => unresolvedIn(tab.draft, ctx), [tab.draft, ctx]);
  if (names.length === 0) return null;
  return (
    <span className={styles.warning} role="status" title={names.join(", ")}>
      ⚠ {names.length} unresolved variable{names.length === 1 ? "" : "s"}:{" "}
      {names.slice(0, 3).join(", ")}
      {names.length > 3 ? "…" : ""}
    </span>
  );
}

export function App(): JSX.Element {
  const [version, setVersion] = useState("");
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [split, setSplit] = useState(0.45);
  const [layout, setLayout] = useState<"vertical" | "horizontal">("vertical");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [section, setSection] = useState<SidebarSection>("collections");
  const environments = useEnvStore((s) => s.environments);
  const globalsId = useEnvStore((s) => s.globalsId);
  const splitRef = useRef<HTMLDivElement>(null);
  const loaded = useTabsStore((s) => s.loaded);
  const tab = useTabsStore(selectActiveTab);

  useEffect(() => {
    window.api.app
      .info()
      .then((info) => setVersion(info.version))
      .catch(() => setVersion(""));
    void useSettingsStore.getState().load();
    void useTabsStore.getState().init();
    const stopCloud = startCloud();
    const stopTabs = persistTabs();
    const stopWs = startWebSockets();
    return () => {
      stopCloud();
      stopTabs();
      stopWs();
    };
  }, []);

  // An invite opened while signed out asks for sign-in.
  const pendingInvite = useAuthStore((s) => s.cloud.pendingInvite);
  const signedIn = useAuthStore((s) => s.cloud.user !== null);
  useEffect(() => {
    if (pendingInvite && !signedIn) setDialog((d) => d ?? { kind: "sign-in" });
  }, [pendingInvite, signedIn]);
  const cloud = useAuthStore((s) => s.cloud);

  const finishClose = useCallback((tabId: string) => {
    useTabsStore.getState().closeTab(tabId);
    useExecutionStore.getState().forget(tabId);
    useWsStore.getState().forget(tabId);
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
      if (key === "k") setDialog({ kind: "palette" });
      else if (key === ",") setDialog({ kind: "settings" });
      else if (key === "enter" && active) void useExecutionStore.getState().send(active.id);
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

  const dialogTab =
    dialog && "tabId" in dialog
      ? useTabsStore.getState().tabs.find((t) => t.id === dialog.tabId)
      : undefined;

  const showSection = (next: SidebarSection): void => {
    setSidebarOpen(true);
    setSection(next);
  };
  const paletteActions: PaletteAction[] = [
    {
      id: "new-tab",
      label: "New request tab",
      hint: "Ctrl+T",
      run: () => useTabsStore.getState().newTab(),
    },
    ...(tab
      ? [
          {
            id: "send",
            label: "Send request",
            hint: "Ctrl+Enter",
            run: () => void useExecutionStore.getState().send(tab.id),
          },
          { id: "save", label: "Save request", hint: "Ctrl+S", run: () => void save(tab) },
          {
            id: "save-as",
            label: "Save request as…",
            run: () => setDialog({ kind: "save-as", tabId: tab.id, thenClose: false }),
          },
          {
            id: "code",
            label: "Generate code snippet",
            run: () => setDialog({ kind: "code", tabId: tab.id }),
          },
        ]
      : []),
    { id: "import", label: "Import collection or cURL…", run: () => setDialog({ kind: "import" }) },
    {
      id: "settings",
      label: "Settings…",
      hint: "Ctrl+,",
      run: () => setDialog({ kind: "settings" }),
    },
    ...(cloud.configured && !cloud.user
      ? [{ id: "sign-in", label: "Sign in…", run: () => setDialog({ kind: "sign-in" }) }]
      : []),
    ...(cloud.user
      ? [
          { id: "sync-now", label: "Sync now", run: () => void useSyncStore.getState().syncNow() },
          {
            id: "ws-personal",
            label: "Workspace: Personal",
            run: () => void useAuthStore.getState().setActive(null),
          },
          ...cloud.workspaces.map((w) => ({
            id: `ws-${w.id}`,
            label: `Workspace: ${w.name}`,
            run: () => void useAuthStore.getState().setActive(w.id),
          })),
          {
            id: "ws-new",
            label: "New workspace…",
            run: () => setDialog({ kind: "new-workspace" }),
          },
          {
            id: "ws-join",
            label: "Join workspace with invite link…",
            run: () => setDialog({ kind: "join-workspace" }),
          },
          { id: "sign-out", label: "Sign out", run: () => void useAuthStore.getState().signOut() },
        ]
      : []),
    { id: "collections", label: "Show collections", run: () => showSection("collections") },
    { id: "environments", label: "Show environments", run: () => showSection("environments") },
    { id: "history", label: "Show history", run: () => showSection("history") },
    { id: "sidebar", label: "Toggle sidebar", run: () => setSidebarOpen((o) => !o) },
    {
      id: "layout",
      label: "Toggle request/response layout",
      run: () => setLayout((l) => (l === "vertical" ? "horizontal" : "vertical")),
    },
    {
      id: "env-none",
      label: "Environment: none",
      run: () => void useEnvStore.getState().setActive(null),
    },
    ...environments
      .filter((e) => e.id !== globalsId)
      .map((e) => ({
        id: `env-${e.id}`,
        label: `Environment: ${e.name}`,
        run: () => void useEnvStore.getState().setActive(e.id),
      })),
  ];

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
          className={styles.paletteButton}
          onClick={() => setDialog({ kind: "palette" })}
        >
          Search requests and actions <kbd>Ctrl+K</kbd>
        </button>
        <span className={styles.spacer} />
        <WorkspaceSwitcher
          onNew={() => setDialog({ kind: "new-workspace" })}
          onJoin={() => setDialog({ kind: "join-workspace" })}
          onSettings={() =>
            cloud.activeId && setDialog({ kind: "workspace", workspaceId: cloud.activeId })
          }
        />
        <EnvSelector />
        <button
          type="button"
          className={styles.iconButton}
          aria-label={`Switch to ${layout === "vertical" ? "side-by-side" : "stacked"} layout`}
          title="Toggle request/response layout"
          onClick={() => setLayout(layout === "vertical" ? "horizontal" : "vertical")}
        >
          {layout === "vertical" ? "⬒" : "◨"}
        </button>
        <AccountButton onSignIn={() => setDialog({ kind: "sign-in" })} />
        <button
          type="button"
          className={styles.iconButton}
          aria-label="Settings"
          title="Settings (Ctrl+,)"
          onClick={() => setDialog({ kind: "settings" })}
        >
          ⚙
        </button>
      </header>

      <aside className={styles.sidebar} hidden={!sidebarOpen}>
        {sidebarOpen && (
          <Sidebar
            section={section}
            onSection={setSection}
            onImport={() => setDialog({ kind: "import" })}
            onMoveToWorkspace={(item) => setDialog({ kind: "move-to-workspace", item })}
            onSignIn={() => setDialog({ kind: "sign-in" })}
          />
        )}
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
        <Notices />
        <UpdateNotice />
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
              onCode={() => setDialog({ kind: "code", tabId: tab.id })}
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
                {tab.draft.protocol === "websocket" ? (
                  <WsPane key={tab.id} tab={tab} />
                ) : (
                  <ResponsePane key={tab.id} tabId={tab.id} />
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className={styles.loading}>Loading…</div>
        )}
      </main>

      <footer className={styles.statusbar}>
        <SyncStatusView />
        {tab && <UnresolvedWarning tab={tab} />}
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
      {dialog?.kind === "import" && <ImportDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "sign-in" && <SignInDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "settings" && (
        <SettingsDialog
          onClose={() => setDialog(null)}
          onSignIn={() => setDialog({ kind: "sign-in" })}
        />
      )}
      {dialog?.kind === "new-workspace" && <NewWorkspaceDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "join-workspace" && <JoinWorkspaceDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "workspace" && (
        <WorkspacePanel workspaceId={dialog.workspaceId} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "move-to-workspace" && (
        <MoveToWorkspaceDialog item={dialog.item} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "code" && dialogTab && (
        <CodeSnippetDialog tab={dialogTab} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "palette" && (
        <CommandPalette actions={paletteActions} onClose={() => setDialog(null)} />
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
