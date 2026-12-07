/**
 * How the server says where it is.
 *
 * The launcher starts the server as a child process and has to learn which
 * port it ended up on. The server may have moved: a port is a preference,
 * not a promise (see `portFallback.ts`). So it prints one line a program
 * can read, and the launcher reads that line instead of assuming.
 *
 * The human-readable line is kept alongside it, because a person reading
 * the terminal wants "Hive server running on …", not a machine format.
 */

/** The prefix of the machine-readable line. */
export const LISTENING_PREFIX = "HIVE_LISTENING";

/**
 * The URL a client should use to reach the server.
 *
 * A wildcard bind is announced as loopback: the server may be listening on
 * every interface, but the address that is always correct for a client on
 * this machine is 127.0.0.1.
 */
export function serverUrl(host: string, port: number): string {
  if (host === "0.0.0.0" || host === "::") return `http://127.0.0.1:${port}`;
  // An IPv6 literal needs brackets in a URL: http://[::1]:3001
  if (host.includes(":") && !host.startsWith("[")) {
    return `http://[${host}]:${port}`;
  }
  return `http://${host}:${port}`;
}
