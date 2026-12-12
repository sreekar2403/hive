/**
 * Keeping the installed app up to date.
 *
 * The checkout install cannot update itself — it is a git working tree
 * somebody owns, and pulling under a running agent is the worst thing
 * this app could do. The installed app has no such problem: it is a
 * packaged artefact, and `electron-updater` can replace it in place.
 *
 * Two rules here, both learned the hard way elsewhere:
 *
 *   1. It never restarts on its own. Hive is frequently mid-task, and an
 *      app that restarts itself under a running agent loses the task.
 *   2. It fails silently. An update check that breaks the app is worse
 *      than no update check at all.
 */

/** How often to look for a new version. */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** What the renderer is told when an update has been downloaded. */
export interface UpdateReady {
  version: string;
  releaseNotes: string | null;
}

/** The slice of electron-updater this module uses. */
export interface UpdaterLike {
  autoDownload: boolean;
  /**
   * electron-updater defaults this to `true`: install a downloaded update
   * when the app quits. That makes quitting look like consent — it isn't,
   * and a relaunch mid-evening is exactly the surprise rule 1 forbids.
   * The watcher pins it to `false`; only the renderer's button installs.
   */
  autoInstallOnAppQuit: boolean;
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  on(
    event: "update-downloaded",
    listener: (info: UpdateInfoLike) => void,
  ): void;
  on(event: "error", listener: (err: Error) => void): void;
}

/** The part of electron-updater's update info this module reads. */
export interface UpdateInfoLike {
  version?: string;
  releaseNotes?: string | { note?: string } | null;
}

/** Pulls the release notes out of the several shapes electron-updater uses. */
export function releaseNotesOf(info: UpdateInfoLike | null): string | null {
  const notes = info?.releaseNotes;
  if (typeof notes === "string") return notes;
  if (notes && typeof notes === "object" && typeof notes.note === "string") {
    return notes.note;
  }
  return null;
}

/**
 * Starts looking for updates.
 *
 * Returns a function that stops the watcher. The watcher never holds the
 * process open: an app that cannot be closed because it is waiting for a
 * timer is an app people kill by hand.
 */
export function startUpdateWatcher(options: {
  updater: UpdaterLike;
  /** False in a checkout run, where the server owns update notices. */
  enabled: boolean;
  onReady: (ready: UpdateReady) => void;
  intervalMs?: number;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
}): () => void {
  const {
    updater,
    enabled,
    onReady,
    intervalMs = UPDATE_CHECK_INTERVAL_MS,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
  } = options;

  if (!enabled) return () => {};

  // The download happens in the background; nothing is installed until the
  // person says so — not on a timer, and not on quit either.
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = false;

  updater.on("update-downloaded", (info) => {
    onReady({
      version: info?.version ?? "a new version",
      releaseNotes: releaseNotesOf(info),
    });
  });

  updater.on("error", () => {
    // Offline, rate-limited, a release with no installer: all of these are
    // reasons to stay quiet, not reasons to interrupt anyone.
  });

  const check = () => {
    updater.checkForUpdates().catch(() => {
      // See above: a failed check is not worth telling anybody about.
    });
  };

  // The first check waits a minute so it never competes with startup.
  const first = setTimeout(check, 60_000);
  first.unref?.();
  const timer = setIntervalFn(check, intervalMs);
  timer.unref?.();

  return () => {
    clearTimeout(first);
    clearIntervalFn(timer);
  };
}
