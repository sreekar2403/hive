import { describe, expect, it, vi } from "vitest";
import {
  releaseNotesOf,
  startUpdateWatcher,
  type UpdateInfoLike,
  type UpdaterLike,
} from "./updater";

/**
 * Keeping the installed app up to date.
 *
 * The two rules that matter: it never restarts on its own, and it never
 * complains when the check fails.
 */

/** An updater that records what it was asked to do. */
function fakeUpdater() {
  const listeners: Record<string, ((arg: unknown) => void)[]> = {};
  const updater = {
    autoDownload: false,
    // The real default (electron-updater): install on quit unless told not to.
    autoInstallOnAppQuit: true,
    checks: 0,
    installed: 0,
    checkForUpdates: vi.fn(async () => {
      updater.checks++;
      return null;
    }),
    quitAndInstall: vi.fn(() => {
      updater.installed++;
    }),
    on(event: string, listener: (arg: never) => void) {
      listeners[event] ??= [];
      listeners[event].push(listener as (arg: unknown) => void);
      return updater;
    },
    emit(event: string, arg: unknown) {
      for (const listener of listeners[event] ?? []) listener(arg);
    },
  };
  return updater as unknown as UpdaterLike & {
    checks: number;
    installed: number;
    emit: (event: string, arg: unknown) => void;
  };
}

describe("releaseNotesOf", () => {
  it("reads a plain string", () => {
    expect(releaseNotesOf({ releaseNotes: "Fixes" })).toBe("Fixes");
  });

  it("reads the object shape electron-updater sometimes uses", () => {
    const info: UpdateInfoLike = { releaseNotes: { note: "Fixes" } };
    expect(releaseNotesOf(info)).toBe("Fixes");
  });

  it("has nothing to say when there are no notes", () => {
    expect(releaseNotesOf({})).toBeNull();
    expect(releaseNotesOf(null)).toBeNull();
  });
});

describe("startUpdateWatcher", () => {
  it("does nothing when updates are not this build's business", () => {
    const updater = fakeUpdater();
    const stop = startUpdateWatcher({
      updater,
      enabled: false,
      onReady: () => {},
    });
    expect(updater.checks).toBe(0);
    stop();
  });

  it("downloads in the background rather than asking first", () => {
    const updater = fakeUpdater();
    startUpdateWatcher({ updater, enabled: true, onReady: () => {} });
    expect(updater.autoDownload).toBe(true);
  });

  it("never installs on quit — quitting is not consent", () => {
    const updater = fakeUpdater();
    startUpdateWatcher({ updater, enabled: true, onReady: () => {} });
    expect(updater.autoInstallOnAppQuit).toBe(false);
    expect(updater.installed).toBe(0);
  });

  it("announces an update that has been downloaded", () => {
    const updater = fakeUpdater();
    const ready: unknown[] = [];
    startUpdateWatcher({
      updater,
      enabled: true,
      onReady: (u) => ready.push(u),
    });

    updater.emit("update-downloaded", {
      version: "0.3.0",
      releaseNotes: "Fixes",
    });
    expect(ready).toEqual([{ version: "0.3.0", releaseNotes: "Fixes" }]);
  });

  it("says nothing when the check fails", () => {
    const updater = fakeUpdater();
    const ready: unknown[] = [];
    startUpdateWatcher({
      updater,
      enabled: true,
      onReady: (u) => ready.push(u),
    });

    updater.emit("error", new Error("offline"));
    expect(ready).toEqual([]);
  });

  it("never restarts the app by itself", () => {
    const updater = fakeUpdater();
    startUpdateWatcher({ updater, enabled: true, onReady: () => {} });

    updater.emit("update-downloaded", { version: "0.3.0" });
    expect(updater.installed).toBe(0);
  });

  it("checks on a timer and stops when told to", () => {
    const updater = fakeUpdater();
    let tick: (() => void) | null = null;
    const stop = startUpdateWatcher({
      updater,
      enabled: true,
      onReady: () => {},
      intervalMs: 1000,
      setIntervalFn: ((fn: () => void) => {
        tick = fn;
        return 0 as unknown as NodeJS.Timeout;
      }) as unknown as typeof setInterval,
      clearIntervalFn: (() => {}) as unknown as typeof clearInterval,
    });

    tick?.();
    expect(updater.checks).toBe(1);

    stop();
    // The timer was cleared; nothing else runs.
    expect(updater.checks).toBe(1);
  });
});
