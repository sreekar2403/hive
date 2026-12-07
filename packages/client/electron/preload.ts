import { contextBridge, ipcRenderer } from "electron";

/**
 * Where the Hive server is.
 *
 * The renderer cannot know this for itself: the server takes a free
 * port, and only the process that started it knows which one. The client
 * resolves its API base from here at runtime rather than having one baked
 * into the bundle.
 *
 * The main process answers synchronously because the client resolves its
 * API base once, when the module loads, and everything downstream depends
 * on that being right the first time.
 */
function resolveApiBase(): string {
  try {
    const fromMain = ipcRenderer.sendSync("hive:api-base");
    if (typeof fromMain === "string" && fromMain) return fromMain;
  } catch {
    // No handler (an older shell, or the renderer loaded on its own).
  }
  return process.env.HIVE_API_BASE ?? "";
}

/**
 * Whether this is the installed app rather than a checkout run.
 *
 * The two have different update stories: the checkout is told to `git
 * pull`, the installed app replaces itself. The shell is the only thing
 * that knows which one it is.
 */
function resolveIsInstalledApp(): boolean {
  try {
    const fromMain = ipcRenderer.sendSync("hive:is-installed-app");
    if (typeof fromMain === "boolean") return fromMain;
  } catch {
    // No handler; fall through to the environment.
  }
  return process.env.HIVE_INSTALLED_APP === "1";
}

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  apiBase: resolveApiBase(),
  isInstalledApp: resolveIsInstalledApp(),
  /**
   * Called when an update has been downloaded and is waiting for a
   * restart. The app never installs it by itself.
   */
  onUpdateReady: (callback: (update: unknown) => void) =>
    ipcRenderer.on("hive:update-ready", (_event, update) => callback(update)),
  /** Restarts the app and installs the update that was downloaded. */
  installUpdate: () => ipcRenderer.send("hive:install-update"),
  send: (channel: string, data: unknown) => ipcRenderer.send(channel, data),
  on: (channel: string, callback: (...args: unknown[]) => void) =>
    ipcRenderer.on(channel, (_event, ...args) => callback(...args)),
  setNativeTheme: (mode: "light" | "dark") =>
    ipcRenderer.send("nativeTheme:set", mode),
});
