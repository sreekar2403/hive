import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("electronAPI", {
  platform: process.platform,
  /**
   * Where the Hive server is.
   *
   * The renderer cannot know this for itself: the server takes a free
   * port, and only the process that started it knows which one. The
   * client resolves its API base from here at runtime rather than having
   * one baked into the bundle.
   */
  apiBase: process.env.HIVE_API_BASE ?? "",
  send: (channel: string, data: unknown) => ipcRenderer.send(channel, data),
  on: (channel: string, callback: (...args: unknown[]) => void) =>
    ipcRenderer.on(channel, (_event, ...args) => callback(...args)),
  setNativeTheme: (mode: "light" | "dark") =>
    ipcRenderer.send("nativeTheme:set", mode),
});
