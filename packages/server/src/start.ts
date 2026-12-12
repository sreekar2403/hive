import { Config, loadConfig } from "./config";
import { HiveServer } from "./server";
import { registerHarnesses } from "./registerHarnesses";

/**
 * Starting Hive's server.
 *
 * The CLI is one way in and the desktop app is another: the app has no
 * console, no shell and no `hive` command on the PATH, so it cannot ask
 * the launcher to start anything. It starts the server itself and needs
 * the same thing the launcher needs — a running server and the address
 * it ended up on.
 *
 * So the work lives here, and both callers use it.
 */

/** A server that is up, and how to take it down again. */
export interface RunningHiveServer {
  /** The port it ended up on, which is not necessarily the one it asked for. */
  port: number;
  /** Where to reach it. */
  url: string;
  /** The harnesses it found on this machine. */
  harnessIds: string[];
  /** Stops the server. */
  stop: () => void;
}

export interface StartHiveServerOptions {
  /** The port to try first. A busy port is not an error — the server moves. */
  port?: number;
  /** A config to use instead of reading one from disk. */
  config?: Config;
  /**
   * Whether a machine with no agent CLI installed is a failure.
   *
   * The CLI says so and stops: there is nothing for it to do. The app
   * says so and carries on — the window still opens, the settings page
   * still works, and the person can install a CLI there.
   */
  requireHarnesses?: boolean;
}

/**
 * Starts Hive's server and waits until it is listening.
 *
 * Rejects when the server cannot start at all. The caller decides what
 * that means: the CLI exits, the app shows its own error page.
 */
export async function startHiveServer(
  options: StartHiveServerOptions = {},
): Promise<RunningHiveServer> {
  const config = options.config ?? loadConfig();
  if (options.port !== undefined) config.server.port = options.port;

  const harnesses = await registerHarnesses(config, (line) =>
    console.log(line),
  );

  if (harnesses.size === 0 && options.requireHarnesses !== false) {
    throw new Error(
      "No harnesses available. Install at least one agent CLI — opencode, " +
        "claude, codex, gemini, cursor-agent, pi, aider, amp, goose, crush " +
        "or copilot — and run `hive doctor` to check what this machine sees.",
    );
  }

  const server = new HiveServer(config, harnesses);
  const { port, url } = await server.start();

  return {
    port,
    url,
    harnessIds: Array.from(harnesses.keys()),
    stop: () => server.stop(),
  };
}
