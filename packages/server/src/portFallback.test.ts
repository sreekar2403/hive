import http from "http";
import { describe, expect, it } from "vitest";
import {
  candidatePorts,
  isAddrInUse,
  listenOnFreePort,
  PORT_FALLBACK_ATTEMPTS,
} from "./portFallback";
import { LISTENING_PREFIX, serverUrl } from "./listening";

/** Binds a port and holds it, so the next bind has to move on. */
function occupy(
  port: number,
): Promise<{ port: number; release: () => Promise<void> }> {
  const server = http.createServer();
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const bound =
        typeof address === "object" && address ? address.port : port;
      resolve({
        port: bound,
        release: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

/** A port nothing is listening on: bind it, learn it, let it go. */
async function freePort(): Promise<number> {
  const { port, release } = await occupy(0);
  await release();
  return port;
}

describe("candidatePorts", () => {
  it("starts at the preferred port and works upwards", () => {
    expect(candidatePorts(3001, 3)).toEqual([3001, 3002, 3003, 3004]);
  });

  it("tries a bounded number of ports", () => {
    expect(candidatePorts(3001)).toHaveLength(PORT_FALLBACK_ATTEMPTS + 1);
  });
});

describe("isAddrInUse", () => {
  it("recognises the one failure that means move on", () => {
    expect(isAddrInUse({ code: "EADDRINUSE" })).toBe(true);
    expect(isAddrInUse({ code: "EACCES" })).toBe(false);
    expect(isAddrInUse(new Error("nope"))).toBe(false);
    expect(isAddrInUse(null)).toBe(false);
  });
});

describe("listenOnFreePort", () => {
  it("takes the preferred port when it is free", async () => {
    const port = await freePort();
    const server = http.createServer();
    const chosen = await listenOnFreePort(server, port, "127.0.0.1");
    expect(chosen).toBe(port);
    await new Promise<void>((done) => server.close(() => done()));
  });

  it("reports the port the OS picked, not the zero that asked for one", async () => {
    const server = http.createServer();
    const chosen = await listenOnFreePort(server, 0, "127.0.0.1");
    expect(chosen).toBeGreaterThan(0);
    await new Promise<void>((done) => server.close(() => done()));
  });

  it("moves to the next port when the preferred one is taken", async () => {
    const port = await freePort();
    const holder = await occupy(port);

    const server = http.createServer();
    const chosen = await listenOnFreePort(server, port, "127.0.0.1");
    expect(chosen).not.toBe(port);
    expect(chosen).toBeGreaterThan(port);

    await new Promise<void>((done) => server.close(() => done()));
    await holder.release();
  });

  it("asks the OS when every port in the neighbourhood is taken", async () => {
    const port = await freePort();
    const holder = await occupy(port);

    const server = http.createServer();
    // Only the preferred port is tried, and it is taken.
    const chosen = await listenOnFreePort(server, port, "127.0.0.1", 0);
    expect(chosen).not.toBe(port);
    expect(chosen).toBeGreaterThan(0);

    await new Promise<void>((done) => server.close(() => done()));
    await holder.release();
  });

  it("lets a failure that is not a busy port through", async () => {
    const server = http.createServer();
    // 203.0.113.1 is a documentation address: binding it fails for a
    // reason that has nothing to do with the port being busy.
    await expect(
      listenOnFreePort(server, 3001, "203.0.113.1"),
    ).rejects.toThrow();
  });
});

describe("serverUrl", () => {
  it("announces loopback for a wildcard bind", () => {
    expect(serverUrl("0.0.0.0", 3017)).toBe("http://127.0.0.1:3017");
    expect(serverUrl("::", 3017)).toBe("http://127.0.0.1:3017");
  });

  it("brackets an IPv6 literal", () => {
    expect(serverUrl("::1", 3017)).toBe("http://[::1]:3017");
  });

  it("uses the host as given", () => {
    expect(serverUrl("127.0.0.1", 3017)).toBe("http://127.0.0.1:3017");
  });
});

describe("the listening line", () => {
  it("is one line a program can read", () => {
    const line = `${LISTENING_PREFIX} ${serverUrl("127.0.0.1", 3017)}`;
    expect(line).toBe("HIVE_LISTENING http://127.0.0.1:3017");
    expect(line.split("\n")).toHaveLength(1);
  });
});
