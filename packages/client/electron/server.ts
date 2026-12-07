import {
  spawn,
  spawnSync,
  type ChildProcess,
  type SpawnOptions,
} from "child_process";

/**
 * Starting Hive's server from the desktop app.
 *
 * The installed app has no dev server and no fixed port: it starts the
 * `hive` CLI as a child process, waits for the CLI to say where the API
 * ended up, and hands that address to the renderer.
 *
 * This file deliberately knows nothing about Electron, so it can be
 * tested without a window.
 */

/** The prefix of the line the CLI prints when the server is listening. */
export const LISTENING_PREFIX = "HIVE_LISTENING";

/** The prefix of the line that says whether the CLI started the server. */
export const SERVER_MODE_PREFIX = "HIVE_SERVER_MODE";

/**
 * Whether this run started the server, or attached to one already up.
 *
 * It matters at quit time: a server this app started belongs to the app
 * and goes down with it; one somebody else started does not.
 */
export type ServerMode = "started" | "attached";

export interface HiveServer {
  /** Where the API is. */
  url: string;
  mode: ServerMode;
  /** Stops the server. Does nothing in "attached" mode. */
  stop: () => void;
}

/** The command that starts Hive's server. */
export interface HiveServerCommand {
  command: string;
  args: string[];
  options: SpawnOptions;
}

/**
 * The command that runs Hive's server.
 *
 * On Windows `npm link` installs a `hive.cmd` shim, and Node refuses to
 * execute a batch file directly — it has to go through the shell. The
 * arguments are fixed literals, so nothing a user types can reach them.
 */
export function hiveServerCommand(
  platform: NodeJS.Platform = process.platform,
): HiveServerCommand {
  return {
    command: "hive",
    args: ["server"],
    options: platform === "win32" ? { shell: true } : {},
  };
}

/** Reads the address from a `HIVE_LISTENING` line. */
export function parseListening(line: string): string | null {
  const match = new RegExp(`^${LISTENING_PREFIX}\\s+(\\S+)\\s*$`).exec(
    String(line ?? "").trim(),
  );
  if (!match) return null;
  try {
    const url = new URL(match[1]);
    if (!url.port) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Reads the mode from a `HIVE_SERVER_MODE` line. */
export function parseMode(line: string): ServerMode | null {
  const match = new RegExp(`^${SERVER_MODE_PREFIX}\\s+(\\S+)\\s*$`).exec(
    String(line ?? "").trim(),
  );
  if (!match) return null;
  if (match[1] === "started") return "started";
  if (match[1] === "attached") return "attached";
  return null;
}

/** The message shown when the `hive` command is not on the PATH. */
export const CLI_MISSING_MESSAGE =
  "Hive's server could not be started — the `hive` command is not on your PATH.\n\n" +
  "Run `npm link` in your Hive checkout, or install the standalone app.";

/** How long to wait for the CLI to report an address. */
const START_TIMEOUT_MS = 60_000;

/**
 * Starts Hive's server and resolves once it says where it is.
 *
 * Rejects with a message worth showing if the CLI is missing or the
 * server never comes up: a blank window with no explanation is the one
 * outcome nobody can act on.
 */
export function startHiveServer(
  options: {
    command?: HiveServerCommand;
    timeoutMs?: number;
    spawnFn?: typeof spawn;
    /** Extra environment for the CLI, and so for the server it starts. */
    env?: NodeJS.ProcessEnv;
  } = {},
): Promise<HiveServer> {
  const {
    command = hiveServerCommand(),
    timeoutMs = START_TIMEOUT_MS,
    spawnFn = spawn,
    env,
  } = options;

  return new Promise<HiveServer>((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawnFn(command.command, command.args, {
        ...command.options,
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (err) {
      reject(new Error(`${CLI_MISSING_MESSAGE}\n\n${describe(err)}`));
      return;
    }

    let url: string | null = null;
    let mode: ServerMode | null = null;
    const errors: string[] = [];
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        url: url as string,
        mode: mode ?? "started",
        stop: () => stopTree(child),
      });
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // Already gone.
      }
      reject(new Error(message));
    };

    const timer = setTimeout(() => {
      fail(
        `Hive's server did not report an address within ${Math.round(
          timeoutMs / 1000,
        )}s.` + (errors.length ? `\n\n${errors.join("\n")}` : ""),
      );
    }, timeoutMs);

    const onLine = (line: string) => {
      const parsedUrl = parseListening(line);
      if (parsedUrl) {
        url = parsedUrl;
        // The mode line follows the address; wait for it so the app knows
        // whether the server is ours to stop.
        return;
      }
      const parsedMode = parseMode(line);
      if (parsedMode) {
        mode = parsedMode;
        if (url) finish();
      }
    };

    child.stdout?.on("data", (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) onLine(line);
    });
    child.stderr?.on("data", (chunk) => {
      const text = String(chunk).trim();
      if (text) errors.push(text);
    });

    child.on("error", (err) => {
      fail(`${CLI_MISSING_MESSAGE}\n\n${describe(err)}`);
    });

    child.on("exit", (code) => {
      if (url && mode) {
        // The CLI attached to a server that was already running and then
        // let go of it. That is a success, not a failure.
        finish();
        return;
      }
      fail(
        `Hive's server stopped before it was ready (exit ${code}).` +
          (errors.length ? `\n\n${errors.join("\n")}` : ""),
      );
    });
  });
}

/** Kills a process and everything it started. */
export function stopTree(child: ChildProcess): void {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
        stdio: "ignore",
      });
    } catch {
      child.kill();
    }
    return;
  }
  child.kill("SIGTERM");
}

function describe(err: unknown): string {
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}
