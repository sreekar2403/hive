import type { Server } from "http";

/**
 * Finding a port the server can actually bind.
 *
 * A fixed port is a promise the machine may not keep: something else is
 * already listening, the app from last Tuesday never shut down, or a
 * colleague's project owns 3001. Dying with `EADDRINUSE` teaches people to
 * memorise `--port 3002`, and then the client has to know that number, and
 * the number ends up in a wiki page.
 *
 * So the port is a preference, not a promise. The server takes the port it
 * was given if it can, the next one if it cannot, and eventually whatever
 * the operating system hands out. It then says which port it got, on a
 * line a program can read — see `LISTENING_PREFIX` in the server.
 */

/** How many ports past the preferred one to try before asking the OS. */
export const PORT_FALLBACK_ATTEMPTS = 20;

/** The ports to try, in order. */
export function candidatePorts(
  preferred: number,
  attempts: number = PORT_FALLBACK_ATTEMPTS,
): number[] {
  const ports: number[] = [];
  for (let offset = 0; offset <= attempts; offset++) {
    ports.push(preferred + offset);
  }
  return ports;
}

/** Whether this failure means "that port is taken" rather than anything else. */
export function isAddrInUse(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as NodeJS.ErrnoException).code === "EADDRINUSE"
  );
}

/** Binds the server, resolving once it is listening. */
function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      server.removeListener("error", onError);
      reject(err);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.removeListener("error", onError);
      resolve();
    });
  });
}

/**
 * The port the server is actually on.
 *
 * Not the one that was asked for: asking for 0 means "whatever the OS
 * picks", and only the socket knows which port that turned out to be.
 */
function boundPort(server: Server): number {
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The server started but did not report a port.");
  }
  return address.port;
}

/**
 * Binds the server to a free port and returns the one it got.
 *
 * The preferred port is tried first, then its neighbours, then an
 * ephemeral port the OS picks. Only failures that mean "taken" move the
 * search along: anything else is a real error and is thrown.
 */
export async function listenOnFreePort(
  server: Server,
  preferred: number,
  host: string,
  attempts: number = PORT_FALLBACK_ATTEMPTS,
): Promise<number> {
  for (const port of candidatePorts(preferred, attempts)) {
    try {
      await listen(server, port, host);
      return boundPort(server);
    } catch (err) {
      if (!isAddrInUse(err)) throw err;
    }
  }

  // Nothing nearby was free — let the OS choose.
  await listen(server, 0, host);
  return boundPort(server);
}
