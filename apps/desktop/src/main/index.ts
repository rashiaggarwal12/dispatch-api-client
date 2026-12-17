import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage } from "electron";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHttpApi } from "./cloud/api-client";
import { createSupabaseServices } from "./cloud/auth";
import { loadCloudConfig } from "./cloud/config";
import { CloudService, type CloudEvents } from "./cloud/service";
import { createDialogs } from "./dialogs";
import { HttpEngine } from "./http/engine";
import { registerIpcHandlers } from "./ipc";
import { WsManager } from "./ws/manager";
import { WS_EVENTS } from "../common/websocket";
import { createRegistrar } from "./ipc/validated";
import { log, logMasker } from "./log";
import { openLocalStore } from "./store";
import { loadSettings } from "./settings";
import { startUpdater, type UpdateControl } from "./updater";
import electronUpdater from "electron-updater";
import { BASE_FONT_SIZE, DEFAULT_APP_SETTINGS, type AppSettings } from "../common/settings";

const here = fileURLToPath(new URL(".", import.meta.url));
const devServerUrl = !app.isPackaged ? process.env["ELECTRON_RENDERER_URL"] : undefined;
const rendererFile = join(here, "../renderer/index.html");
const rendererFileUrl = pathToFileURL(rendererFile).toString();

/** True only for the app's own page (the bundled file, or the dev server in development). */
function isAppUrl(url: string): boolean {
  if (devServerUrl) {
    try {
      return new URL(url).origin === new URL(devServerUrl).origin;
    } catch {
      return false;
    }
  }
  return url.split("#")[0]?.split("?")[0] === rendererFileUrl;
}

let mainWindow: BrowserWindow | null = null;
/** Called when the page (re)loads, so main knows it hasn't subscribed to events yet. */
let onPageLoading: (() => void) | null = null;

const PROTOCOL = "dispatch";
/** `dispatch://` links that arrived before the app was ready. */
const pendingLinks: string[] = [];
let openLink: ((url: string) => void) | null = null;

function linkFrom(argv: readonly string[]): string | undefined {
  return argv.find((a) => a.startsWith(`${PROTOCOL}://`));
}

function deliverLink(url: string): void {
  if (openLink) openLink(url);
  else pendingLinks.push(url);
}

// One instance per user data folder; a second launch (e.g. from a dispatch:// link) hands its
// link to the running one.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const link = linkFrom(argv);
    if (link) deliverLink(link);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    deliverLink(url);
  });
  const first = linkFrom(process.argv);
  if (first) pendingLinks.push(first);
  // Installed builds own the dispatch:// scheme. Dev runs don't touch the OS registration; paste
  // invite links into the workspace menu instead.
  if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL);
  else if (process.env["DISPATCH_REGISTER_PROTOCOL"] === "1" && process.argv[1]) {
    app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [resolve(process.argv[1])]);
  }
}

let settings: AppSettings = DEFAULT_APP_SETTINGS;

/** Theme and font size are applied by main: the page follows `prefers-color-scheme`. */
function applySettings(next: AppSettings): void {
  settings = next;
  nativeTheme.themeSource = next.theme;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.setZoomFactor(next.fontSize / BASE_FONT_SIZE);
    mainWindow.setBackgroundColor(windowBackground());
  }
}

function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? "#16181d" : "#f6f7f9";
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 800,
    minHeight: 500,
    show: false,
    title: "Dispatch",
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: join(here, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
    },
  });

  win.once("ready-to-show", () => win.show());
  win.webContents.on("did-start-loading", () => onPageLoading?.());
  win.webContents.on("did-finish-load", () => {
    win.webContents.setZoomFactor(settings.fontSize / BASE_FONT_SIZE);
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  mainWindow = win;

  if (devServerUrl) void win.loadURL(devServerUrl);
  else void win.loadFile(rendererFile);
  return win;
}

// Apply navigation rules to every web contents the app creates.
app.on("web-contents-created", (_event, contents) => {
  contents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      log.warn("blocked navigation away from the app");
    }
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  // Page script can't open windows or the system browser. External links will
  // go through an explicit IPC call made from a user click.
  contents.setWindowOpenHandler(() => {
    log.warn("blocked window.open");
    return { action: "deny" };
  });
});

const engine = new HttpEngine({ version: app.getVersion() });

void app
  .whenReady()
  .then(async () => {
    const store = await openLocalStore(join(app.getPath("userData"), "dispatch.db"), safeStorage);
    applySettings(loadSettings(store));
    if (!store.secrets.persistent) {
      log.warn("secrets: OS encryption is unavailable, secrets are kept for this session only");
    }
    // One-off notices (invite results, conflict copies) wait until the page has subscribed:
    // it asks for the workspace state right after subscribing.
    let rendererReady = false;
    const held: [string, unknown][] = [];
    const send = (event: string, payload: unknown): void => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(event, payload);
    };
    const emit = <K extends keyof CloudEvents>(event: K, payload: CloudEvents[K]): void => {
      if (!rendererReady && (event === "invite:result" || event === "sync:conflicts")) {
        held.push([event, payload]);
        return;
      }
      send(event, payload);
    };
    const ws = new WsManager({
      store,
      version: app.getVersion(),
      emit: (events) => send(WS_EVENTS, events),
      onSecrets: (values) => logMasker.add(values),
    });
    onPageLoading = () => {
      rendererReady = false;
      // A reloaded page has lost its tabs' connections: drop them rather than leave them open.
      ws.closeAll();
    };
    const onRendererReady = (): void => {
      rendererReady = true;
      setImmediate(() => {
        for (const [event, payload] of held.splice(0)) send(event, payload);
      });
    };
    const cloudConfig = loadCloudConfig();
    const supabase = cloudConfig
      ? createSupabaseServices({
          url: cloudConfig.supabaseUrl,
          anonKey: cloudConfig.anonKey,
          secrets: store.secrets,
        })
      : null;
    const cloud = new CloudService({
      store,
      auth: supabase?.auth ?? null,
      api:
        cloudConfig && supabase
          ? createHttpApi({ baseUrl: cloudConfig.apiBaseUrl, token: supabase.auth.accessToken })
          : null,
      realtime: supabase?.realtime ?? null,
      emit,
      logger: log,
    });
    if (!cloudConfig) log.info("sync: not configured in this build, running local-only");

    let pendingUpdate: string | null = null;
    const updates: UpdateControl | null = startUpdater({
      updater: electronUpdater.autoUpdater,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      env: process.env,
      logger: log,
      onReady: (version) => {
        pendingUpdate = version;
        send("update:ready", version);
      },
    });

    const handle = createRegistrar(ipcMain, { isTrustedSender: isAppUrl, logger: log });
    registerIpcHandlers(handle, {
      cloud,
      onRendererReady,
      onSettingsChanged: applySettings,
      updates: updates
        ? { pending: () => pendingUpdate, install: () => updates.installNow() }
        : undefined,
      engine,
      store,
      ws,
      dialogs: createDialogs(() => mainWindow),
      appInfo: { version: app.getVersion(), platform: process.platform },
      logger: log,
      onSecrets: (values) => logMasker.add(values),
    });
    app.on("will-quit", () => {
      ws.closeAll();
      cloud.engine.stop();
      updates?.stop();
      supabase?.realtime.close();
      store.db.close();
    });
    createWindow();
    void cloud
      .init()
      .catch((err: unknown) => log.warn("sync: start failed", (err as Error).message))
      .finally(() => {
        openLink = (url) => void cloud.acceptInvite(url);
        for (const url of pendingLinks.splice(0)) openLink(url);
      });
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  })
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    log.error("startup failed", message);
    dialog.showErrorBox("Dispatch could not start", message);
    app.quit();
  });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
