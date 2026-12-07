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

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  apiBase: resolveApiBase(),
  send: (channel: string, data: unknown) => ipcRenderer.send(channel, data),
  on: (channel: string, callback: (...args: unknown[]) => void) =>
    ipcRenderer.on(channel, (_event, ...args) => callback(...args)),
  setNativeTheme: (mode: "light" | "dark") =>
    ipcRenderer.send("nativeTheme:set", mode),
});
