import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDialogs } from "./dialogs";
import { HttpEngine } from "./http/engine";
import { registerIpcHandlers } from "./ipc";
import { createRegistrar } from "./ipc/validated";
import { log, logMasker } from "./log";
import { openLocalStore } from "./store";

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

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 800,
    minHeight: 500,
    show: false,
    title: "Dispatch",
    backgroundColor: "#16181d",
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
    if (!store.secrets.persistent) {
      log.warn("secrets: OS encryption is unavailable, secrets are kept for this session only");
    }
    const handle = createRegistrar(ipcMain, { isTrustedSender: isAppUrl, logger: log });
    registerIpcHandlers(handle, {
      engine,
      store,
      dialogs: createDialogs(() => mainWindow),
      appInfo: { version: app.getVersion(), platform: process.platform },
      logger: log,
      onSecrets: (values) => logMasker.add(values),
    });
    app.on("will-quit", () => store.db.close());
    createWindow();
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
