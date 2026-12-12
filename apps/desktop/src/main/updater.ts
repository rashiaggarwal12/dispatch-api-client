import { existsSync } from "node:fs";
import { join } from "node:path";

/** The part of electron-updater's autoUpdater this module uses. */
export type Updater = {
  autoDownload: boolean;
  logger: unknown;
  on(event: "update-downloaded", listener: (info: { version: string }) => void): unknown;
  on(event: "error", listener: (err: Error) => void): unknown;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(): void;
};

export const FIRST_CHECK_DELAY_MS = 10_000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60_000;

export type UpdaterDeps = {
  updater: Updater;
  /** Only installed builds update themselves. */
  isPackaged: boolean;
  /** Where electron-builder puts app-update.yml (process.resourcesPath). */
  resourcesPath: string;
  env: NodeJS.ProcessEnv;
  logger: { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };
  /** A downloaded update is ready to install on restart. */
  onReady: (version: string) => void;
};

export type UpdateControl = { installNow: () => void; stop: () => void };

/**
 * Check GitHub Releases for a newer version, download it in the background, and say when it's
 * ready. Builds without publish settings (local packages, dev runs) never check.
 */
export function startUpdater(deps: UpdaterDeps): UpdateControl | null {
  const { updater, logger } = deps;
  if (!deps.isPackaged || deps.env["DISPATCH_UPDATES"] === "off") return null;
  if (!existsSync(join(deps.resourcesPath, "app-update.yml"))) {
    logger.info("updates: this build has no update feed");
    return null;
  }
  updater.autoDownload = true;
  updater.logger = logger;
  updater.on("update-downloaded", (info) => {
    logger.info("updates: downloaded", info.version);
    deps.onReady(info.version);
  });
  // A failed check (offline, rate limited) is retried at the next interval.
  updater.on("error", (err) => logger.warn("updates: check failed", err.message));
  const check = (): void => {
    updater.checkForUpdates().catch((err: unknown) => {
      logger.warn("updates: check failed", (err as Error).message);
    });
  };
  const first = setTimeout(check, FIRST_CHECK_DELAY_MS);
  const every = setInterval(check, CHECK_INTERVAL_MS);
  first.unref?.();
  every.unref?.();
  return {
    installNow: () => updater.quitAndInstall(),
    stop: () => {
      clearTimeout(first);
      clearInterval(every);
    },
  };
}
