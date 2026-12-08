import * as path from "path";
import { createRequire } from "module";

/**
 * Starting Hive's server from the desktop app.
 *
 * The installed app carries its own server: the main process loads the
 * compiled server that sits beside it, points it at the app's data
 * directory, and asks it to listen. There is no `hive` command on the
 * PATH, no shell, and no second process to keep track of — the server's
 * lifetime is the app's lifetime.
 *
 * This file deliberately knows nothing about Electron, so it can be
 * tested without a window.
 */

/** A server that is up, and how to take it down again. */
export interface HiveServer {
  /** Where the API is. */
  url: string;
  /** The port it ended up on, which is not the one it asked for. */
  port: number;
  /** Stops the server. */
  stop: () => void;
}

/** The part of the compiled server the app uses. */
export interface HiveServerModule {
  startHiveServer: (options?: {
    port?: number;
    requireHarnesses?: boolean;
  }) => Promise<{ port: number; url: string; stop: () => void }>;
}

export interface StartHiveServerOptions {
  /** Where the app's data lives: `%APPDATA%\Hive` on Windows. */
  dataDir: string;
  /** The app's root: `app.asar` when packaged, `packages/client` in a checkout. */
  appRoot: string;
  /** Whether this is a packaged build. */
  packaged?: boolean;
  /** Loads the server module. Tests replace this. */
  loadServer?: (modulePath: string) => HiveServerModule;
  /** Extra environment for the server. */
  env?: NodeJS.ProcessEnv;
}

/**
 * Where the compiled server is.
 *
 * A packaged app keeps it inside the archive, next to the shell:
 * `app.asar/server/start.js`. A checkout keeps it in the workspace, where
 * it was built: `packages/server/dist/start.js`.
 */
export function serverEntryPath(appRoot: string, packaged: boolean): string {
  return packaged
    ? path.join(appRoot, "server", "start.js")
    : path.join(appRoot, "..", "server", "dist", "start.js");
}

/**
 * The environment the app's server runs in.
 *
 * The install directory is read-only and gets replaced by every update,
 * so the app's data lives in the user's own directory instead. The
 * installed-app flag tells the server that the desktop app owns updates:
 * its own notice says `git pull`, which makes no sense in an install.
 */
export function appEnvironment(
  dataDir: string,
  extra: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  return {
    ...extra,
    HIVE_DATA_DIR: dataDir,
    HIVE_CONFIG_PATH: path.join(dataDir, "hive.config.json"),
    HIVE_INSTALLED_APP: "1",
  };
}

/** Loads the compiled server from disk. */
function loadServerModule(modulePath: string): HiveServerModule {
  const requireFrom = createRequire(__filename);
  return requireFrom(modulePath) as HiveServerModule;
}

/**
 * Starts Hive's server inside the app.
 *
 * Rejects with a message worth showing if the server cannot be loaded or
 * cannot start: a blank window with no explanation is the one outcome
 * nobody can act on.
 */
export async function startHiveServer(
  options: StartHiveServerOptions,
): Promise<HiveServer> {
  const {
    dataDir,
    appRoot,
    packaged = true,
    loadServer = loadServerModule,
    env = {},
  } = options;

  // The environment is set before the server is loaded: the server reads
  // it while it starts, not while it is imported.
  for (const [key, value] of Object.entries(appEnvironment(dataDir, env))) {
    if (value !== undefined) process.env[key] = value;
  }

  const entry = serverEntryPath(appRoot, packaged);

  let serverModule: HiveServerModule;
  try {
    serverModule = loadServer(entry);
  } catch (err) {
    throw new Error(
      `Hive's server could not be loaded from ${entry}.\n\n${describe(err)}`,
    );
  }

  // A machine with no agent CLI installed is not a broken app: the window
  // still opens, the settings page still works, and the person can
  // install a CLI from there.
  const server = await serverModule.startHiveServer({
    requireHarnesses: false,
  });

  return {
    url: server.url,
    port: server.port,
    stop: () => server.stop(),
  };
}

function describe(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}
