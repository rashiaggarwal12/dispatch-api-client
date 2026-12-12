import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIRST_CHECK_DELAY_MS, startUpdater, type Updater } from "../src/main/updater";

function fakeUpdater() {
  const listeners = new Map<string, (arg: never) => void>();
  const updater = {
    autoDownload: false,
    logger: null as unknown,
    on: (event: string, fn: (arg: never) => void) => listeners.set(event, fn),
    checkForUpdates: vi.fn(async () => null),
    quitAndInstall: vi.fn(),
  };
  const emit = (event: string, arg: unknown): void => listeners.get(event)?.(arg as never);
  return { updater: updater as unknown as Updater & typeof updater, emit };
}

const logger = { info: vi.fn(), warn: vi.fn() };

function withFeed(): string {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-updater-"));
  writeFileSync(join(dir, "app-update.yml"), "provider: github\n");
  return dir;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("startUpdater", () => {
  it("does nothing in dev runs, builds without a feed, or when turned off", () => {
    const { updater } = fakeUpdater();
    const base = { updater, logger, onReady: vi.fn(), env: {} };
    expect(startUpdater({ ...base, isPackaged: false, resourcesPath: withFeed() })).toBeNull();
    expect(startUpdater({ ...base, isPackaged: true, resourcesPath: tmpdir() })).toBeNull();
    expect(
      startUpdater({
        ...base,
        isPackaged: true,
        resourcesPath: withFeed(),
        env: { DISPATCH_UPDATES: "off" },
      }),
    ).toBeNull();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
  });

  it("checks after start, reports a downloaded update and installs it on request", async () => {
    vi.useFakeTimers();
    const { updater, emit } = fakeUpdater();
    const onReady = vi.fn();
    const control = startUpdater({
      updater,
      logger,
      onReady,
      env: {},
      isPackaged: true,
      resourcesPath: withFeed(),
    });
    expect(control).not.toBeNull();
    expect(updater.autoDownload).toBe(true);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);

    emit("error", new Error("offline"));
    expect(logger.warn).toHaveBeenCalledWith("updates: check failed", "offline");
    emit("update-downloaded", { version: "0.2.0" });
    expect(onReady).toHaveBeenCalledWith("0.2.0");
    control!.installNow();
    expect(updater.quitAndInstall).toHaveBeenCalled();
    control!.stop();
  });
});
