import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  nativeImage,
  nativeTheme,
} from "electron";
import * as path from "path";
import { errorPageUrl } from "./errorPage";
import { startHiveServer, type HiveServer } from "./server";
import { startUpdateWatcher, type UpdateReady } from "./updater";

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

/**
 * Whether this is the installed app rather than a checkout run.
 *
 * The two have different update stories — the checkout is told to `git
 * pull`, the installed app replaces itself — so the renderer has to know
 * which one it is in.
 */
const isInstalledApp = app.isPackaged;

// Must match `build.appId` in package.json. Without it Windows falls back to
// Electron's own AppUserModelID, so the shell groups the window under Electron
// and a pinned shortcut shows the default Electron icon rather than ours.
const APP_ID = "com.hive.desktop";

// The staged package name is the scoped "@hive/client", which would put
// userData under %APPDATA%\@hive\client. The data directory is user-visible
// state (their chats, workflows, DB), so name the app plainly: %APPDATA%\Hive.
// Must run before app.getPath("userData") is ever called (in whenReady below).
app.setName("Hive");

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

  // Belt and braces for the Windows taskbar: some versions only honor
  // setIcon() for the button graphic, not the constructor option alone.
  const appIcon = nativeImage.createFromPath(
    path.join(__dirname, "..", "icons", ICON_FILE),
  );
  if (!appIcon.isEmpty()) mainWindow.setIcon(appIcon);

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

if (process.platform === "win32" && app.isPackaged) {
  // Packaged only: the installed exe/shortcut carries our icon under this
  // AUMID. In dev (unpackaged, electron.exe), a custom AUMID with no
  // registered app makes the taskbar fall back to Electron's own icon,
  // overriding the window icon — leaving it unset lets the window icon
  // (set above) drive the taskbar button instead.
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

  ipcMain.on("hive:is-installed-app", (event) => {
    event.returnValue = isInstalledApp;
  });

  // The renderer asks the main process to install a downloaded update.
  // It only ever does that because a person pressed the button: the app
  // never restarts itself under a running agent.
  ipcMain.on("hive:install-update", () => {
    void import("electron-updater")
      .then(({ autoUpdater }) => autoUpdater.quitAndInstall())
      .catch(() => {
        // The updater could not be loaded; there is nothing to install.
      });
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
        // Tells the server that it is running under the installed app, so
        // it leaves update notices to the app's own updater. The checkout's
        // notice says "git pull", which is nonsense here.
        env: { HIVE_INSTALLED_APP: "1" },
      });
      apiBase = server.url;
    } catch (err) {
      showFailure(err instanceof Error ? err.message : String(err));
      return;
    }
  } else {
    apiBase = process.env.HIVE_API_BASE ?? "";
  }

  if (isInstalledApp) {
    // electron-updater is only loaded when there is something to update:
    // in a checkout run the server owns update notices, and loading an
    // updater that will never be used is just a way to fail at startup.
    void import("electron-updater")
      .then(({ autoUpdater }) => {
        startUpdateWatcher({
          updater: autoUpdater,
          enabled: true,
          onReady: (ready: UpdateReady) => {
            mainWindow?.webContents.send("hive:update-ready", ready);
          },
        });
      })
      .catch(() => {
        // No updater in this build; the app works, it just never updates.
      });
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
