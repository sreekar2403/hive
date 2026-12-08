import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  nativeTheme,
} from "electron";
import * as path from "path";
import { errorPageUrl } from "./errorPage";
import { startHiveServer, type HiveServer } from "./server";

let mainWindow: BrowserWindow | null = null;

/**
 * Where the Hive server is.
 *
 * In development the launcher starts the server and passes the address
 * in. The installed app starts the server itself, and the server takes a
 * free port — so the address cannot be known until then, which is why
 * the renderer asks for it rather than having it baked in.
 */
let apiBase = "";

/** The server this app started, if it started one. */
let server: HiveServer | null = null;

// Must match `build.appId` in package.json. Without it Windows falls back to
// Electron's own AppUserModelID, so the shell groups the window under Electron
// and a pinned shortcut shows the default Electron icon rather than ours.
const APP_ID = "com.hive.desktop";

const ICON_FILE = process.platform === "win32" ? "icon.ico" : "icon.png";

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
    // Matches the app's dark ground so there's no white flash before the
    // renderer paints.
    backgroundColor: "#0e1013",
    // Window + taskbar icon (the bundle/installer icon comes from
    // electron-builder via electron/icons/icon.ico). Windows wants the .ico:
    // it carries every size from 16px up, so the taskbar and Alt-Tab pick a
    // crisp one instead of downscaling the 512px png.
    icon: path.join(__dirname, "..", "icons", ICON_FILE),
    show: false,
  });

  // Avoid the blank-window flash on startup.
  mainWindow.once("ready-to-show", () => mainWindow?.show());

  const isDev = process.env.NODE_ENV === "development";
  if (isDev) {
    // The launcher knows which port the UI dev server took; it moves when
    // the port it prefers is busy. Hardcoding 3000 here is what put an
    // unrelated application in Hive's window.
    mainWindow.loadURL(process.env.HIVE_UI_URL ?? "http://localhost:3000");
  } else {
    // Compiled main.js lives in electron/dist/; the Vite build output is
    // packages/client/dist/.
    mainWindow.loadFile(path.join(__dirname, "..", "..", "dist", "index.html"));
  }

  // DevTools open on request only. Set HIVE_DEVTOOLS=1 to have them open
  // at launch instead.
  if (process.env.HIVE_DEVTOOLS === "1") {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
}

/** Shows a page explaining why Hive could not start. */
function showFailure(detail: string) {
  const window = new BrowserWindow({
    width: 720,
    height: 480,
    resizable: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
    backgroundColor: "#0e1013",
    icon: path.join(__dirname, "..", "icons", ICON_FILE),
  });
  window.loadURL(errorPageUrl("Hive could not start", detail));
}

if (process.platform === "win32") {
  app.setAppUserModelId(APP_ID);
}

app.whenReady().then(async () => {
  // The renderer asks the main process where the server is. It has to be
  // a synchronous answer: the client resolves its API base once, when the
  // module loads, and everything downstream depends on that being right
  // the first time.
  ipcMain.on("hive:api-base", (event) => {
    event.returnValue = apiBase;
  });

  // Keep OS chrome (scrollbars, titlebar accents) on the app's resolved mode.
  // themeSource is global; the renderer sends on every resolved-mode change.
  ipcMain.on("nativeTheme:set", (_event, mode: unknown) => {
    if (mode === "light" || mode === "dark") {
      nativeTheme.themeSource = mode;
    }
  });

  const toggleDevTools = () => {
    const contents = BrowserWindow.getFocusedWindow()?.webContents;
    if (!contents) return;
    if (contents.isDevToolsOpened()) contents.closeDevTools();
    else contents.openDevTools({ mode: "detach" });
  };
  globalShortcut.register("F12", toggleDevTools);
  globalShortcut.register("CommandOrControl+Shift+I", toggleDevTools);

  if (process.env.NODE_ENV !== "development") {
    // The installed app has no dev server, no fixed port and no `hive`
    // command to ask: it carries its own server, starts it here, and
    // follows it wherever it lands.
    try {
      server = await startHiveServer({
        // The install directory is read-only and gets replaced by every
        // update, so the app's data lives in the user's own directory.
        dataDir: app.getPath("userData"),
        appRoot: app.getAppPath(),
        packaged: app.isPackaged,
      });
      apiBase = server.url;
    } catch (err) {
      showFailure(err instanceof Error ? err.message : String(err));
      return;
    }
  } else {
    apiBase = process.env.HIVE_API_BASE ?? "";
  }

  createWindow();
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  // The server lives inside this app, so it goes down with it.
  server?.stop();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
