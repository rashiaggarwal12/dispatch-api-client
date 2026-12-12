import { app, BrowserWindow, ipcMain } from "electron";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { HttpEngine } from "./http/engine";
import { registerIpcHandlers } from "./ipc";
import { createRegistrar } from "./ipc/validated";
import { log } from "./log";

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
const handle = createRegistrar(ipcMain, { isTrustedSender: isAppUrl, logger: log });
registerIpcHandlers(handle, {
  engine,
  appInfo: { version: app.getVersion(), platform: process.platform },
});

void app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
