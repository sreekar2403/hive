import { describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

/**
 * The compiled server, running under plain Node.
 *
 * This is the test that keeps the build honest. The server used to be
 * emitted as ES modules without file extensions, which Node cannot load
 * at all — `node dist/index.js` died with "Cannot find module". Nothing
 * else in the suite would have noticed, because every other test runs the
 * source through vitest.
 */

const SERVER_DIR = path.resolve(__dirname, "..");
const DIST_ENTRY = path.join(SERVER_DIR, "dist", "start.js");

/** Compiles the server if it has not been compiled yet. */
function ensureCompiled(): void {
  if (fs.existsSync(DIST_ENTRY)) return;
  const tsc = path.join(SERVER_DIR, "node_modules", "typescript", "bin", "tsc");
  const result = spawnSync(process.execPath, [tsc, "--build"], {
    cwd: SERVER_DIR,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(
      `Could not compile the server:\n${result.stdout}\n${result.stderr}`,
    );
  }
}

/** A port nothing is listening on. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** GET that answers with the body. */
function get(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve(body));
    });
    req.setTimeout(5000, () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

describe("the compiled server", () => {
  it("starts under plain Node and answers /health", async () => {
    ensureCompiled();

    const port = await freePort();
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-compiled-"));
    // A tiny runner, so the test does not need a harness CLI to be
    // installed on the machine running it.
    const runner = path.join(workDir, "run.js");
    fs.writeFileSync(
      runner,
      `const { startHiveServer } = require(${JSON.stringify(DIST_ENTRY)});\n` +
        `startHiveServer({ requireHarnesses: false })\n` +
        `  .then((s) => console.log("READY " + s.url))\n` +
        `  .catch((err) => { console.error(err); process.exit(1); });\n`,
    );

    const child = spawn(process.execPath, [runner], {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        PORT: String(port),
        HIVE_DB_PATH: path.join(workDir, "hive.db"),
        HIVE_INSTALLED_APP: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    try {
      const url = await new Promise<string>((resolve, reject) => {
        let out = "";
        const timer = setTimeout(
          () =>
            reject(new Error(`The server never said it was ready:\n${out}`)),
          60_000,
        );
        child.stdout.on("data", (chunk) => {
          out += chunk.toString();
          const match = /READY (\S+)/.exec(out);
          if (match) {
            clearTimeout(timer);
            resolve(match[1]);
          }
        });
        child.on("error", reject);
        child.on("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`The server exited with ${code}:\n${out}`));
        });
      });

      const body = await get(`${url}/health`);
      expect(JSON.parse(body)).toEqual({ status: "ok" });
    } finally {
      // The child has to be gone before its database file can be removed;
      // on Windows an open file cannot be deleted.
      child.kill();
      await new Promise((resolve) => child.on("exit", resolve));
      fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 90_000);
});
