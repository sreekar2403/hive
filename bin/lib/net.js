"use strict";

/**
 * The small, testable pieces of the launcher.
 *
 * `bin/hive.js` is a script that people run; these are the decisions it
 * makes about ports, about which processes are its own, and about reading
 * what the server said. They live here, apart from the script, so they can
 * be tested without starting anything.
 */

const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const nodeCrypto = require("crypto");

/* ------------------------------------------------------------------ */
/* Ports                                                               */
/* ------------------------------------------------------------------ */

/** GET that returns the body as text, or null when it cannot be reached. */
function getText(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      if ((res.statusCode ?? 0) !== 200) {
        res.resume();
        resolve(null);
        return;
      }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve(body));
    });
    // Destroying with an error matters: a bare destroy() emits no
    // 'error', so a peer that accepts and stalls would hang this promise
    // (and every caller waiting on it) forever.
    req.setTimeout(timeoutMs, () => req.destroy(new Error("timed out")));
    req.on("error", () => resolve(null));
  });
}

/** GET that returns { statusCode, body }, or null when it cannot be reached. */
function getJson(url, token, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(
      url,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({ statusCode: res.statusCode ?? 0, body });
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error("timed out")));
    req.on("error", () => resolve(null));
  });
}

/**
 * True when a Hive server — not just anything — answers on this port.
 *
 * The body is checked, not just the status code: any old web server
 * answers `/health` with a 200 and something JSON-shaped, and treating
 * that as Hive is how the launcher ends up talking to somebody else's
 * application.
 */
async function hiveIsListening(port) {
  const res = await getJson(`http://127.0.0.1:${port}/health`);
  if (!res || res.statusCode !== 200) return false;
  try {
    return JSON.parse(res.body)?.status === "ok";
  } catch {
    return false;
  }
}

function probe(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(700, () => done(false));
    socket.on("connect", () => done(true));
    socket.on("error", () => done(false));
  });
}

/**
 * Both loopback families, because they are not interchangeable here:
 * Vite binds IPv6 loopback only ([::1]:3000), while the API server binds
 * dual-stack. Probing 127.0.0.1 alone waits forever for a UI that is
 * already up.
 */
async function portInUse(port) {
  const results = await Promise.all([
    probe(port, "127.0.0.1"),
    probe(port, "::1"),
  ]);
  return results.some(Boolean);
}

/**
 * Whether the thing on this port is Hive's own UI.
 *
 * The dev server answers a marker route. Anything else — a leftover
 * project of somebody's, a stray framework — is not Hive's, and reusing it
 * would put the wrong application in Hive's window.
 */
async function isHiveUi(port, marker = "hive-ui") {
  // Both families, like portInUse: the Vite UI binds IPv6 loopback only,
  // so an IPv4-only probe misses a running Hive UI and spawns a duplicate.
  const hosts = ["127.0.0.1", "[::1]"];
  const bodies = await Promise.all(
    hosts.map((host) => getText(`http://${host}:${port}/__hive/ping`)),
  );
  return bodies.some((body) => body !== null && body.trim() === marker);
}

/**
 * Finds a port nothing is listening on.
 *
 * The UI port is a preference, not a promise: another app may own it, and
 * the desktop window must not load somebody else's application.
 */
async function findFreePort(
  preferred,
  { attempts = 20, isTaken = portInUse } = {},
) {
  for (let offset = 0; offset <= attempts; offset++) {
    const port = preferred + offset;
    if (!(await isTaken(port))) return port;
  }
  // Nothing nearby was free — ask the OS for an ephemeral one.
  return 0;
}

/* ------------------------------------------------------------------ */
/* What the server said                                                */
/* ------------------------------------------------------------------ */

/**
 * The prefix of the machine-readable line the server prints when it is
 * listening.
 *
 * The server may have moved off the port it was asked for, so the
 * launcher takes the port the server actually got rather than the one it
 * requested.
 *
 * The same prefix is used by the server itself — see
 * `packages/server/src/listening.ts`. The test in this folder asserts the
 * two agree, so the copy here cannot drift.
 */
const LISTENING_PREFIX = "HIVE_LISTENING";

/**
 * The prefix of the line that says whether this run started the server or
 * attached to one that was already up.
 *
 * It matters when the app is the one asking: a server this run started
 * belongs to the app and is stopped with it; one that was already running
 * belongs to somebody else and must be left alone.
 */
const SERVER_MODE_PREFIX = "HIVE_SERVER_MODE";

/** The server was started by this run. */
const SERVER_MODE_STARTED = "started";

/** The server was already running; this run attached to it. */
const SERVER_MODE_ATTACHED = "attached";

/** Whether a line is one of the machine-readable ones. */
function isMachineLine(line) {
  const text = String(line ?? "").trim();
  return (
    text.startsWith(LISTENING_PREFIX) || text.startsWith(SERVER_MODE_PREFIX)
  );
}

/**
 * Reads the machine-readable line the server prints when it is listening.
 *
 * The server may have moved off the port it was asked for, so the
 * launcher takes the port the server actually got rather than the one it
 * requested.
 */
function parseListeningLine(line) {
  const match = new RegExp(`^${LISTENING_PREFIX}\\s+(\\S+)\\s*$`).exec(
    String(line ?? "").trim(),
  );
  if (!match) return null;
  try {
    const url = new URL(match[1]);
    if (!url.port) return null;
    return { url: url.origin, port: Number(url.port) };
  } catch {
    return null;
  }
}

/** Reads the "started" or "attached" line. */
function parseServerMode(line) {
  const match = new RegExp(`^${SERVER_MODE_PREFIX}\\s+(\\S+)\\s*$`).exec(
    String(line ?? "").trim(),
  );
  if (!match) return null;
  if (match[1] === SERVER_MODE_STARTED) return SERVER_MODE_STARTED;
  if (match[1] === SERVER_MODE_ATTACHED) return SERVER_MODE_ATTACHED;
  return null;
}

/* ------------------------------------------------------------------ */
/* The runtime file                                                    */
/* ------------------------------------------------------------------ */

/**
 * Where the launcher records what it started.
 *
 * Outside the checkout: a git repository should not collect files about
 * its own runtime, and two checkouts on one machine should not overwrite
 * each other's record.
 */
function runtimeDir() {
  if (process.platform === "win32") {
    const base =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "hive");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "hive");
  }
  const base =
    process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state");
  return path.join(base, "hive");
}

/**
 * The runtime file for one checkout.
 *
 * The name carries a digest of the checkout's path, so two checkouts on
 * one machine each keep their own record of what they started.
 */
function runtimeFilePath(root) {
  const digest = nodeCrypto
    .createHash("sha256")
    .update(path.resolve(root))
    .digest("hex")
    .slice(0, 12);
  return path.join(runtimeDir(), `runtime-${digest}.json`);
}

/**
 * What the launcher started, so `hive stop` can stop exactly that.
 *
 * The old behaviour scanned the ports and killed whatever held them, which
 * meant `hive stop` could kill an unrelated project that happened to be on
 * 3000. A record of our own pids is the honest answer.
 */
function writeRuntimeFile(file, record) {
  require("fs").mkdirSync(path.dirname(file), { recursive: true });
  require("fs").writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
}

/** The last run's record, or null when there is none (or it is unreadable). */
function readRuntimeFile(file) {
  try {
    const parsed = JSON.parse(require("fs").readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The pids this launcher started, as a list of { pid, port, name }.
 *
 * A pid that is no longer running is dropped rather than reported: the
 * process finished on its own and there is nothing to stop.
 */
function liveEntries(record) {
  const entries = Array.isArray(record?.processes) ? record.processes : [];
  return entries.filter(
    (entry) =>
      entry &&
      Number.isInteger(entry.pid) &&
      entry.pid > 0 &&
      isProcessRunning(entry.pid),
  );
}

/**
 * Forgets the pids one run was responsible for, leaving anybody else's
 * entries alone.
 *
 * Two launchers can run out of one checkout at the same time — a `hive
 * web` and the desktop app, say — and each keeps its own record of what
 * it started. One of them stopping must not erase the other's, or `hive
 * stop` would no longer know about it.
 */
function forgetRuntimeEntries(file, pids) {
  const record = readRuntimeFile(file);
  if (!record) return;

  const mine = new Set(pids.filter((pid) => Number.isInteger(pid)));
  const kept = (Array.isArray(record.processes) ? record.processes : []).filter(
    (entry) => !mine.has(entry?.pid),
  );

  try {
    if (kept.length === 0) {
      require("fs").unlinkSync(file);
    } else {
      writeRuntimeFile(file, { ...record, processes: kept });
    }
  } catch {
    // A missing record only costs `hive stop` its precision.
  }
}

function isProcessRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means it exists and belongs to somebody else.
    return err && err.code === "EPERM";
  }
}

module.exports = {
  LISTENING_PREFIX,
  SERVER_MODE_ATTACHED,
  SERVER_MODE_PREFIX,
  SERVER_MODE_STARTED,
  findFreePort,
  forgetRuntimeEntries,
  getJson,
  getText,
  hiveIsListening,
  isHiveUi,
  isMachineLine,
  isProcessRunning,
  liveEntries,
  parseListeningLine,
  parseServerMode,
  portInUse,
  readRuntimeFile,
  runtimeDir,
  runtimeFilePath,
  writeRuntimeFile,
};
