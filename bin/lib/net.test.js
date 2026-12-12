import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LISTENING_PREFIX,
  serverUrl,
} from "../../packages/server/src/listening";

// The launcher is a CommonJS script, so the module it uses is too.
const require = createRequire(import.meta.url);
const {
  LISTENING_PREFIX: LAUNCHER_LISTENING_PREFIX,
  SERVER_MODE_ATTACHED,
  SERVER_MODE_PREFIX,
  SERVER_MODE_STARTED,
  findFreePort,
  forgetRuntimeEntries,
  hiveIsListening,
  isHiveUi,
  isMachineLine,
  liveEntries,
  parseListeningLine,
  parseServerMode,
  readRuntimeFile,
  runtimeFilePath,
  writeRuntimeFile,
} = require("./net.js");

/** A server that answers like something, on a free port. */
function answerAs(handler, host = "127.0.0.1") {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        port,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

/**
 * The launcher's decisions about ports and about its own processes.
 *
 * These are the parts that decide whether Hive takes over an application
 * that is not its own, so they are worth pinning down.
 */

describe("parseListeningLine", () => {
  it("reads the port the server actually took", () => {
    const line = `${LISTENING_PREFIX} ${serverUrl("127.0.0.1", 3017)}`;
    expect(parseListeningLine(line)).toEqual({
      url: "http://127.0.0.1:3017",
      port: 3017,
    });
  });

  it("uses the same prefix as the server itself", () => {
    // The launcher keeps its own copy so it can stay a plain Node script;
    // this is what stops the two copies drifting apart.
    expect(LAUNCHER_LISTENING_PREFIX).toBe(LISTENING_PREFIX);
  });

  it("ignores the lines around it", () => {
    expect(
      parseListeningLine("Hive server running on http://127.0.0.1:3017"),
    ).toBeNull();
    expect(
      parseListeningLine("[server] HIVE_LISTENING http://127.0.0.1:3017"),
    ).toBeNull();
    expect(parseListeningLine("")).toBeNull();
    expect(parseListeningLine(undefined)).toBeNull();
  });

  it("ignores a line with no port in it", () => {
    expect(
      parseListeningLine(`${LISTENING_PREFIX} http://127.0.0.1`),
    ).toBeNull();
  });

  it("ignores a line that is not a URL", () => {
    expect(parseListeningLine(`${LISTENING_PREFIX} not-a-url`)).toBeNull();
  });
});

describe("findFreePort", () => {
  it("takes the preferred port when nothing is there", async () => {
    const port = await findFreePort(3000, { isTaken: async () => false });
    expect(port).toBe(3000);
  });

  it("steps over the ports that are taken", async () => {
    const taken = new Set([3000, 3001]);
    const port = await findFreePort(3000, {
      isTaken: async (p) => taken.has(p),
    });
    expect(port).toBe(3002);
  });

  it("asks the OS when the whole neighbourhood is taken", async () => {
    const port = await findFreePort(3000, { isTaken: async () => true });
    expect(port).toBe(0);
  });
});

describe("liveEntries", () => {
  it("keeps only the processes that are still running", () => {
    const record = {
      processes: [
        { name: "server", pid: process.pid, port: 3001 },
        { name: "ui", pid: 99999999, port: 3000 },
      ],
    };
    const entries = liveEntries(record);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe("server");
  });

  it("has nothing to stop when there is no record", () => {
    expect(liveEntries(null)).toEqual([]);
    expect(liveEntries({})).toEqual([]);
    expect(liveEntries({ processes: "nonsense" })).toEqual([]);
  });
});

describe("forgetRuntimeEntries", () => {
  it("forgets only the pids it was given", () => {
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "hive-record-")),
      "runtime.json",
    );
    writeRuntimeFile(file, {
      root: "C:\\one\\hive",
      processes: [
        { name: "hive", pid: 111, port: null },
        { name: "server", pid: 222, port: 3001 },
      ],
    });

    forgetRuntimeEntries(file, [111]);

    const record = readRuntimeFile(file);
    expect(record.processes.map((entry) => entry.pid)).toEqual([222]);
  });

  it("removes the record when nothing of anybody's is left", () => {
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "hive-record-")),
      "runtime.json",
    );
    writeRuntimeFile(file, {
      root: "C:\\one\\hive",
      processes: [{ name: "hive", pid: 111, port: null }],
    });

    forgetRuntimeEntries(file, [111]);

    expect(fs.existsSync(file)).toBe(false);
  });

  it("does nothing when there is no record", () => {
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "hive-record-")),
      "runtime.json",
    );
    expect(() => forgetRuntimeEntries(file, [111])).not.toThrow();
  });
});

describe("runtimeFilePath", () => {
  it("gives each checkout its own record", () => {
    expect(runtimeFilePath("C:\\one\\hive")).not.toBe(
      runtimeFilePath("C:\\two\\hive"),
    );
  });

  it("gives the same checkout the same record", () => {
    expect(runtimeFilePath("C:\\one\\hive")).toBe(
      runtimeFilePath("C:\\one\\hive"),
    );
  });

  it("keeps the record out of the checkout", () => {
    expect(runtimeFilePath("C:\\one\\hive")).not.toContain("one");
  });
});

describe("hiveIsListening", () => {
  it("recognises a Hive server", async () => {
    const server = await answerAs((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
    });
    expect(await hiveIsListening(server.port)).toBe(true);
    await server.close();
  });

  it("does not mistake another application for Hive", async () => {
    // Any old web server answers /health with a 200 and something
    // JSON-shaped. Only the body tells them apart.
    const server = await answerAs((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "not-hive" }));
    });
    expect(await hiveIsListening(server.port)).toBe(false);
    await server.close();
  });

  it("does not mistake a non-JSON answer for Hive", async () => {
    const server = await answerAs((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html>hello</html>");
    });
    expect(await hiveIsListening(server.port)).toBe(false);
    await server.close();
  });

  it("is false when nothing answers", async () => {
    const server = await answerAs((_req, res) => res.end("ok"));
    const port = server.port;
    await server.close();
    expect(await hiveIsListening(port)).toBe(false);
  });
});

describe("isHiveUi", () => {
  it("recognises Hive's own dev server", async () => {
    const server = await answerAs((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("hive-ui");
    });
    expect(await isHiveUi(server.port)).toBe(true);
    await server.close();
  });

  it("recognises Hive's UI bound to IPv6 loopback only (as Vite does)", async () => {
    const server = await answerAs((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("hive-ui");
    }, "::1");
    expect(await isHiveUi(server.port)).toBe(true);
    await server.close();
  });

  it("does not mistake another application for Hive's UI", async () => {
    const server = await answerAs((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html>somebody else's app</html>");
    });
    expect(await isHiveUi(server.port)).toBe(false);
    await server.close();
  });
});

describe("parseServerMode", () => {
  it("reads whether this run started the server or attached to one", () => {
    expect(
      parseServerMode(`${SERVER_MODE_PREFIX} ${SERVER_MODE_STARTED}`),
    ).toBe("started");
    expect(
      parseServerMode(`${SERVER_MODE_PREFIX} ${SERVER_MODE_ATTACHED}`),
    ).toBe("attached");
  });

  it("ignores anything else", () => {
    expect(parseServerMode(`${SERVER_MODE_PREFIX} something`)).toBeNull();
    expect(parseServerMode("HIVE_SERVER_MODE")).toBeNull();
    expect(parseServerMode("")).toBeNull();
    expect(parseServerMode(undefined)).toBeNull();
  });
});

describe("isMachineLine", () => {
  it("spots the lines the launcher re-emits without a prefix", () => {
    expect(isMachineLine(`${LISTENING_PREFIX} http://127.0.0.1:3017`)).toBe(
      true,
    );
    expect(isMachineLine(`${SERVER_MODE_PREFIX} started`)).toBe(true);
  });

  it("leaves the human lines alone", () => {
    expect(isMachineLine("Hive server running on http://127.0.0.1:3017")).toBe(
      false,
    );
    expect(isMachineLine("")).toBe(false);
  });
});
