/**
 * Where the client finds the Hive server.
 *
 * The address used to be frozen into the bundle at build time
 * (`VITE_API_BASE`), which meant one build could only ever talk to one
 * port. That is fine for a dev server and useless for an installed app:
 * the server picks whatever port is free, so the address is only known at
 * runtime.
 *
 * Three sources, in order of how well they know the answer:
 *
 *   1. the desktop shell, which started the server and knows where it went
 *   2. `VITE_API_BASE`, set by the launcher for the dev server
 *   3. the default, for a browser opened by hand against a server on its
 *      usual port
 */

/**
 * The fallback for a browser opened by hand against a server on its usual
 * port — somebody who ran `pnpm dev:client` without the launcher.
 */
export const DEFAULT_API_BASE = "http://localhost:3001";

/** The shell's bridge, when the client is running inside the desktop app. */
interface ShellBridge {
  apiBase?: string;
}

function shellApiBase(): string {
  const bridge = (globalThis as { electronAPI?: ShellBridge }).electronAPI;
  return typeof bridge?.apiBase === "string" ? bridge.apiBase : "";
}

/** Strips a trailing slash so paths can be appended without doubling it. */
function normalise(base: string): string {
  return base.replace(/\/+$/, "");
}

/**
 * The base URL every API call is made against.
 *
 * This is resolved at runtime rather than baked into the bundle, so one
 * build works against any port the server happens to take.
 */
export function resolveApiBase(): string {
  const fromShell = shellApiBase();
  if (fromShell) return normalise(fromShell);

  const fromEnv = import.meta.env?.VITE_API_BASE as string | undefined;
  if (fromEnv) return normalise(fromEnv);

  return DEFAULT_API_BASE;
}
