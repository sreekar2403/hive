#!/usr/bin/env node
"use strict";

/**
 * `hive` — one command that brings the whole app up from any directory.
 *
 * Replaces the two-terminal dance (`pnpm dev:server` in one, `pnpm
 * dev:electron` in another): this starts the API server, the Vite dev
 * server and the desktop window as children of a single process, streams
 * their output into one prefixed log, and takes them all down together on
 * Ctrl+C or when the window is closed.
 *
 * Everything runs with the repo root as its working directory regardless
 * of where you invoked it from — the server resolves hive.config.json
 * against process.cwd(), so that part is load-bearing, not tidiness.
 *
 * Tools are launched as `node <tool entrypoint>` rather than through the
 * .cmd shims in node_modules/.bin: it avoids Windows shell quoting, and
 * it gives us a real pid per child to shut down afterwards.
 */

const { spawn, spawnSync } = require("child_process");
const http = require("http");
const fs = require("fs");
const path = require("path");
const {
  LISTENING_PREFIX,
  SERVER_MODE_ATTACHED,
  SERVER_MODE_PREFIX,
  SERVER_MODE_STARTED,
  findFreePort,
  forgetRuntimeEntries,
  getJson,
  hiveIsListening,
  isHiveUi,
  isMachineLine,
  liveEntries,
  parseListeningLine,
  portInUse,
  readRuntimeFile,
  runtimeFilePath,
  writeRuntimeFile,
} = require("./lib/net");

const ROOT = path.resolve(__dirname, "..");
const CLIENT = path.join(ROOT, "packages", "client");

const DEFAULT_API_PORT = 3001;
const DEFAULT_UI_PORT = 3000;

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

const useColor =
  process.stdout.isTTY && !process.env.NO_COLOR && process.env.TERM !== "dumb";

const paint = (code) => (text) =>
  useColor ? `\x1b[${code}m${text}\x1b[0m` : text;
const dim = paint("2");
const bold = paint("1");
const amber = paint("33");
const green = paint("32");
const blue = paint("36");
const magenta = paint("35");
const red = paint("31");
const yellow = paint("93");

function note(message) {
  console.log(`${amber("hive")} ${message}`);
}

/**
 * A line a program can read.
 *
 * The desktop app starts this launcher as a child process and has to learn
 * where the server ended up. The human-readable lines are prefixed and
 * coloured, so they are no use to a parser; these are not.
 */
function machine(text) {
  process.stdout.write(`${text}\n`);
}

function fail(message, hint) {
  console.error(`${red("hive")} ${message}`);
  if (hint) console.error(`     ${dim(hint)}`);
  // Anything already started has to come down too: half a stack left
  // running is worse than none, and it holds the ports.
  stopChildren();
  process.exit(1);
}

/**
 * Streams a child's output line by line under a fixed label.
 *
 * Machine-readable lines are swallowed rather than printed with the
 * prefix: the launcher re-emits them itself, unprefixed, so a program
 * reading this launcher's stdout finds them where it expects.
 */
function pipeOutput(child, label, colorise, onLine, filter) {
  const prefix = `${colorise(label.padEnd(6))} `;
  const forward = (stream, out) => {
    if (!stream) return;
    let buffered = "";
    stream.on("data", (chunk) => {
      buffered += chunk.toString();
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        if (!filter?.(line)) out.write(`${prefix}${line}\n`);
        onLine?.(line);
      }
    });
    stream.on("end", () => {
      if (buffered.trim()) {
        if (!filter?.(buffered)) out.write(`${prefix}${buffered}\n`);
        onLine?.(buffered);
      }
    });
  };
  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);
}

/* ------------------------------------------------------------------ */
/* Arguments                                                           */
/* ------------------------------------------------------------------ */

const HELP = `
${bold("hive")} — start the Hive desktop app

  ${bold("hive")}                 API server + UI + desktop window
  ${bold("hive web")}             API server + UI only; open ${dim("http://localhost:3000")} yourself
  ${bold("hive server")}          API server only
  ${bold("hive run")} "<prompt>"  run one task headlessly, no server or window ${dim("(see `hive run --help`)")}
  ${bold("hive mcp")}             speak MCP over stdio ${dim("(for Claude Desktop, Claude Code, ...)")}
  ${bold("hive stop")}            stop whatever is already listening on Hive's ports
  ${bold("hive doctor")}          check this machine can run all of the above
  ${bold("hive doctor --deep")}   also run one real prompt per CLI ${dim("(costs tokens)")}
  ${bold("hive permissions ...")}   manage permission requests
  ${bold("hive schedules ...")}     manage schedules

Options
  -p, --port <n>       API server port          ${dim(`(default ${DEFAULT_API_PORT})`)}
      --ui-port <n>    Vite dev server port     ${dim(`(default ${DEFAULT_UI_PORT})`)}
      --devtools       open DevTools with the window
      --no-window      same as ${bold("hive web")}
      --deep           doctor: verify each CLI's event stream still parses
      --json           doctor: machine-readable report on stdout
  -t, --token <string>  Authorization token ${dim(`(or HIVE_AUTH_TOKEN env)`)}
  -h, --help           this message
  -v, --version        print the version

Ctrl+C stops everything. Closing the window does too.
`;

const RUN_HELP = `
${bold("hive run")} "<prompt>" — run one task against this repo, print JSON, exit

  ${bold('hive run "fix the failing test"')}
  ${bold('hive run "add input validation" --harness claude-code')}
  ${bold('hive run "..." --model claude-code/claude-opus-4-6 --yes')}

Runs from wherever you invoke it — the task operates on your current git
working tree, not the Hive checkout. Prints exactly one JSON object to
stdout (nothing else); exit code is 0 on success, 1 otherwise. Meant for
scripts, CI and evaluation — no server, no UI, no Electron window.

Options
      --harness <id>   pin the harness ${dim("(claude-code, opencode, codex, ...)")}
      --model <ref>    pin the model, catalog id or CLI-native ${dim("(harness/provider/model)")}
      --agent <name>   agent/persona, where the harness supports one
  -y, --yes            skip the destructive-command approval gate ${dim("(no one to ask headlessly)")}
  -h, --help           this message
`;

function parseArgs(argv) {
  const options = {
    mode: "app",
    apiPort: Number(process.env.PORT) || DEFAULT_API_PORT,
    uiPort: Number(process.env.HIVE_UI_PORT) || DEFAULT_UI_PORT,
    devtools: false,
    deep: false,
    json: false,
    token: process.env.HIVE_AUTH_TOKEN || null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "app":
      case "web":
      case "server":
      case "stop":
      case "doctor":
      case "permissions":
      case "schedules":
        options.mode = arg;
        break;
      case "-p":
      case "--port":
        options.apiPort = Number(argv[++i]);
        break;
      case "-t":
      case "--token":
        options.token = argv[++i];
        break;
      case "--ui-port":
        options.uiPort = Number(argv[++i]);
        break;
      case "--devtools":
        options.devtools = true;
        break;
      case "--deep":
        options.deep = true;
        break;
      case "--json":
        options.json = true;
        break;
      case "--no-window":
        options.mode = "web";
        break;
      case "-h":
      case "--help":
        console.log(HELP);
        process.exit(0);
        break;
      case "-v":
      case "--version": {
        const pkg = require(path.join(ROOT, "package.json"));
        console.log(pkg.version);
        process.exit(0);
        break;
      }
      default:
        // Subcommands like `list`, `approve`, `deny`, `enable`, `disable`
        // and their ids are captured as extraArgs.
        if (!options.extraArgs) options.extraArgs = [];
        options.extraArgs.push(arg);
    }
  }

  if (!Number.isInteger(options.apiPort) || !Number.isInteger(options.uiPort)) {
    fail("Ports must be whole numbers.");
  }
  return options;
}

/* ------------------------------------------------------------------ */
/* Probes                                                              */
/* ------------------------------------------------------------------ */

function get(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.setTimeout(timeoutMs, () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

/** POST with JSON body, return status code. */
function post(url, body, token, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const payload = JSON.stringify(body);
    const headers = {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = http.request(
      {
        hostname: new URL(url).hostname,
        port: new URL(url).port || 80,
        path: new URL(url).pathname + new URL(url).search,
        method: "POST",
        headers,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy());
    req.on("error", () => resolve(null));
    req.write(payload);
    req.end();
  });
}

/** PUT with JSON body, return status code. */
function put(url, body, token, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const payload = JSON.stringify(body);
    const headers = {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload),
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = http.request(
      {
        hostname: new URL(url).hostname,
        port: new URL(url).port || 80,
        path: new URL(url).pathname,
        method: "PUT",
        headers,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy());
    req.on("error", () => resolve(null));
    req.write(payload);
    req.end();
  });
}

/** True when a Hive server — not just anything — answers on this port. */
// `hiveIsListening` and `portInUse` live in ./lib/net so they can be tested.

async function waitFor(check, { label, timeoutMs = 60000, everyMs = 250 }) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  fail(`${label} did not come up within ${Math.round(timeoutMs / 1000)}s.`);
  return false;
}

/* ------------------------------------------------------------------ */
/* Children                                                            */
/* ------------------------------------------------------------------ */

const children = [];
let shuttingDown = false;

/**
 * A handle that keeps the process alive while it waits for something.
 *
 * A promise that never settles does not: Node exits when the event loop
 * has nothing left in it, so "wait forever" needs a real handle, not an
 * unresolved await.
 */
let keepAlive = null;

function waitForever() {
  keepAlive = setInterval(() => {}, 1 << 30);
}

function launch(name, args, { cwd, env, colorise, onLine, filter }) {
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.on("error", (err) => fail(`Could not start ${name}: ${err.message}`));
  pipeOutput(child, name, colorise, onLine, filter);
  children.push({ name, child });
  return child;
}

/** Kills every child started by this run. Safe to call more than once. */
function stopChildren() {
  for (const { child } of children) killTree(child);
}

/** Kills a child and anything it spawned (Electron spawns its own binary). */
function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      stdio: "ignore",
    });
  } else {
    child.kill("SIGTERM");
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  note("shutting down…");
  stopChildren();
  if (keepAlive) {
    clearInterval(keepAlive);
    keepAlive = null;
  }
  // The run is over: its own entries are stale, and leaving them would
  // make `hive stop` report processes that are already gone. Anybody
  // else's entries stay — another launcher may be running out of this
  // same checkout.
  try {
    forgetRuntimeEntries(runtimeFilePath(ROOT), [
      process.pid,
      ...children.map(({ child }) => child.pid),
    ]);
  } catch {
    // No record, or already removed.
  }
  // Give the kills a moment to land before the process object goes away.
  setTimeout(() => process.exit(code), 250);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => shutdown(0));
}

/* ------------------------------------------------------------------ */
/* Steps                                                               */
/* ------------------------------------------------------------------ */

const TOOLS = {
  tsx: path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs"),
  tsc: path.join(ROOT, "node_modules", "typescript", "bin", "tsc"),
  vite: path.join(CLIENT, "node_modules", "vite", "bin", "vite.js"),
  electron: path.join(CLIENT, "node_modules", "electron", "cli.js"),
};

function requireTool(key, hint) {
  if (!fs.existsSync(TOOLS[key])) {
    fail(`${key} is not installed in this checkout.`, hint);
  }
  return TOOLS[key];
}

const INSTALL_HINT = `Run \`pnpm install\` in ${ROOT}`;

/**
 * Starts the API server and returns where it ended up.
 *
 * The port it asked for is a preference. If it is busy the server moves
 * on and says so on a line the launcher can read — so the launcher has to
 * wait for that line rather than assume the port it passed in.
 *
 * Either way the launcher announces the address on its own stdout, in a
 * form a program can read. The desktop app starts this launcher and needs
 * to know where the server went without guessing.
 */
async function startServer(options) {
  if (await hiveIsListening(options.apiPort)) {
    note(`reusing the server already on ${bold(String(options.apiPort))}`);
    const url = `http://127.0.0.1:${options.apiPort}`;
    machine(`${LISTENING_PREFIX} ${url}`);
    machine(`${SERVER_MODE_PREFIX} ${SERVER_MODE_ATTACHED}`);
    return { baseUrl: url, child: null, mode: SERVER_MODE_ATTACHED };
  }

  const tsx = requireTool("tsx", INSTALL_HINT);
  const entry = path.join(ROOT, "packages", "server", "src", "index.ts");
  let listening = null;
  const child = launch("server", [tsx, entry], {
    // The server resolves hive.config.json and its storage against the
    // working directory, so this has to be the repo root.
    cwd: ROOT,
    env: { PORT: String(options.apiPort) },
    colorise: green,
    onLine: (line) => {
      listening = listening ?? parseListeningLine(line);
    },
    // The launcher says this itself, without a prefix.
    filter: isMachineLine,
  });

  child.on("exit", (code) => {
    if (shuttingDown) return;
    fail(`The server stopped (exit ${code}).`);
  });

  await waitFor(() => listening !== null, {
    label: "The API server",
    timeoutMs: 45000,
  });

  const { url, port } = listening;
  if (port !== options.apiPort) {
    note(
      `port ${options.apiPort} was busy - the server took ${bold(String(port))} instead`,
    );
  }
  note(`api    ${bold(url)}`);
  machine(`${LISTENING_PREFIX} ${url}`);
  machine(`${SERVER_MODE_PREFIX} ${SERVER_MODE_STARTED}`);
  return { baseUrl: url, child, mode: SERVER_MODE_STARTED };
}

/**
 * Starts the Vite dev server and returns the URL it is on.
 *
 * A port already in use is only reused when the thing on it says it is
 * Hive's UI. Anything else — a leftover project, a stray framework — is
 * stepped around rather than loaded into Hive's window.
 */
async function startUi(options) {
  if (await portInUse(options.uiPort)) {
    if (await isHiveUi(options.uiPort)) {
      note(`reusing the UI already on ${bold(String(options.uiPort))}`);
      return { url: `http://localhost:${options.uiPort}`, child: null };
    }
    note(`something else holds port ${options.uiPort} - moving the UI along`);
  }

  const uiPort = await findFreePort(options.uiPort);
  const vite = requireTool("vite", INSTALL_HINT);
  const child = launch("ui", [vite, "--port", String(uiPort), "--strictPort"], {
    cwd: CLIENT,
    // Lets `--port` actually mean something: the UI talks to whichever
    // API port this run chose.
    env: { VITE_API_BASE: options.apiBase },
    colorise: blue,
  });

  child.on("exit", (code) => {
    if (shuttingDown) return;
    fail(`The UI dev server stopped (exit ${code}).`);
  });

  await waitFor(() => portInUse(uiPort), {
    label: "The UI dev server",
    timeoutMs: 60000,
  });
  const url = `http://localhost:${uiPort}`;
  note(`ui     ${bold(url)}`);
  return { url, child };
}

/** Electron runs compiled JS; rebuild only when the sources are newer. */
function buildElectronMain() {
  const sources = [
    "main.ts",
    "preload.ts",
    "server.ts",
    "updater.ts",
    "errorPage.ts",
  ].map((f) => path.join(CLIENT, "electron", f));
  const outputs = [
    "main.js",
    "preload.js",
    "server.js",
    "updater.js",
    "errorPage.js",
  ].map((f) => path.join(CLIENT, "electron", "dist", f));

  // A missing source forces a build; a missing output must NOT (that
  // would read as "newer than everything" and skip compiling a clean
  // checkout's shell entirely).
  const newest = (files, missingValue) =>
    files.reduce((max, file) => {
      if (!fs.existsSync(file)) return missingValue;
      return Math.max(max, fs.statSync(file).mtimeMs);
    }, 0);

  if (newest(sources, Infinity) <= newest(outputs, 0)) return;

  const tsc = requireTool("tsc", INSTALL_HINT);
  note("compiling the desktop shell…");
  const result = spawnSync(
    process.execPath,
    [tsc, "-p", path.join(CLIENT, "electron", "tsconfig.json")],
    { cwd: CLIENT, stdio: "inherit" },
  );
  if (result.status !== 0) fail("Could not compile the Electron main process.");
}

function startWindow(options) {
  const electron = requireTool("electron", INSTALL_HINT);
  buildElectronMain();

  const child = launch("app", [electron, "."], {
    cwd: CLIENT,
    env: {
      NODE_ENV: "development",
      HIVE_API_BASE: options.apiBase,
      HIVE_UI_URL: options.uiUrl,
      ...(options.devtools ? { HIVE_DEVTOOLS: "1" } : {}),
    },
    colorise: magenta,
  });

  // Closing the window is a deliberate "I'm done" — take the rest down too.
  child.on("exit", () => shutdown(0));
  return child;
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

/** Ports Hive uses; `hive stop` frees them. */
function pidsOnPort(port) {
  const pids = new Set();
  if (process.platform === "win32") {
    const out =
      spawnSync("netstat", ["-ano"], { encoding: "utf8" }).stdout ?? "";
    for (const line of out.split(/\r?\n/)) {
      // proto | local address | foreign address | state | pid
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5 || parts[3] !== "LISTENING") continue;
      if (!parts[1].endsWith(`:${port}`)) continue;
      const pid = parts[4];
      if (pid && pid !== "0") pids.add(pid);
    }
  } else {
    const out =
      spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
        encoding: "utf8",
      }).stdout ?? "";
    for (const pid of out.split(/\s+/)) if (pid) pids.add(pid);
  }
  return [...pids];
}

/**
 * `hive stop` — stops what this checkout started.
 *
 * The launcher writes down the pids it spawned, and this kills exactly
 * those. The old behaviour scanned the ports and killed whatever held them,
 * which meant `hive stop` could take down an unrelated project that
 * happened to be on 3000.
 *
 * The port scan is still there as a fallback for a run whose record was
 * lost, but it is only used when the record cannot be read at all — and it
 * says so, rather than quietly killing a stranger.
 */
function stopCommand(options) {
  const file = runtimeFilePath(ROOT);
  const record = readRuntimeFile(file);
  const entries = liveEntries(record);

  if (entries.length > 0) {
    // The launcher comes first in the record: killing it takes the whole
    // tree with it, which is what we want. Anything left over is killed
    // on its own.
    const ordered = [
      ...entries.filter((entry) => entry.name === "hive"),
      ...entries.filter((entry) => entry.name !== "hive"),
    ];
    let stopped = 0;
    for (const entry of ordered) {
      const result =
        process.platform === "win32"
          ? spawnSync("taskkill", ["/pid", String(entry.pid), "/t", "/f"], {
              stdio: "ignore",
            })
          : spawnSync("kill", ["-TERM", String(entry.pid)], {
              stdio: "ignore",
            });
      if (result.status === 0) {
        note(`stopped ${entry.name ?? "process"} (pid ${entry.pid})`);
        stopped++;
      }
    }
    try {
      fs.unlinkSync(file);
    } catch {
      // Already gone; nothing to clean up.
    }
    if (stopped === 0) note("nothing of Hive's was still running.");
    return;
  }

  if (record) {
    // The record exists but nothing in it is alive: Hive is already down.
    note("Hive was not running.");
    try {
      fs.unlinkSync(file);
    } catch {
      // Already gone.
    }
    return;
  }

  // No record at all — this run was started by something else (an older
  // Hive, or a hand-run `pnpm dev:server`). Fall back to the ports, but
  // say what is about to happen.
  note(
    `no record of a Hive run for this checkout — falling back to the ports ${options.apiPort} and ${options.uiPort}`,
  );
  const targets = [];
  for (const port of [options.apiPort, options.uiPort]) {
    for (const pid of pidsOnPort(port)) targets.push({ pid, port });
  }

  let stopped = 0;
  for (const { pid, port } of targets) {
    const result =
      process.platform === "win32"
        ? spawnSync("taskkill", ["/pid", pid, "/t", "/f"], { stdio: "ignore" })
        : spawnSync("kill", ["-TERM", pid], { stdio: "ignore" });
    if (result.status === 0) {
      note(`stopped pid ${pid} on port ${port}`);
      stopped++;
    }
  }

  if (stopped === 0) note("nothing was listening on Hive's ports.");
}

/**
 * `hive doctor` — can this machine run Hive, and will it behave?
 *
 * Three tiers, because they cost wildly different amounts:
 *   1. the checkout   — node, deps, the tool entrypoints we spawn
 *   2. the outside    — git, pnpm, the harness CLIs, the ports
 *   3. `--deep`       — a real prompt per CLI, verifying its event stream
 *                       still parses (see harnesses/health.ts)
 *
 * Every failure prints what to do about it. A check that cannot be run is
 * reported as unknown rather than as a pass.
 */

const CHECK_MARKS = { ok: "ok  ", warn: "warn", miss: "miss", info: "info" };

function reportLine(state, label, detail) {
  const paintState =
    state === "ok"
      ? green
      : state === "miss"
        ? red
        : state === "warn"
          ? yellow
          : dim;
  console.log(
    `  ${paintState(CHECK_MARKS[state])} ${bold(String(label).padEnd(12))} ${dim(detail)}`,
  );
}

/** `<cmd> --version`, cross-platform, without a shell. */
function probeVersion(command) {
  try {
    // Windows resolves the .cmd/.ps1 shims npm installs only through a
    // shell, so the command goes as one string — passing an args array
    // alongside shell:true is deprecated (DEP0190) and unescaped.
    const onWindows = process.platform === "win32";
    const proc = onWindows
      ? spawnSync(`${command} --version`, {
          timeout: 5000,
          encoding: "utf8",
          shell: true,
        })
      : spawnSync(command, ["--version"], { timeout: 5000, encoding: "utf8" });
    if (proc.status !== 0) return null;
    const text = `${proc.stdout || ""}${proc.stderr || ""}`.trim();
    return text.split(/\r?\n/)[0] || "installed";
  } catch {
    return null;
  }
}

async function doctorCommand(options) {
  const report = { checks: [], deep: null, ok: true };
  const add = (state, label, detail, hint) => {
    report.checks.push({ state, label, detail, hint: hint ?? null });
    if (state === "miss") report.ok = false;
  };

  /* 1. the checkout */
  const pkgPath = path.join(ROOT, "package.json");
  add(
    fs.existsSync(pkgPath) ? "ok" : "miss",
    "repo",
    ROOT,
    "hive must be run from its own checkout — reinstall with install.sh.",
  );
  const major = Number(process.versions.node.split(".")[0]);
  add(
    major >= 22 ? "ok" : "miss",
    "node",
    `${process.version} (need >= 22)`,
    "Install Node 22 or newer: https://nodejs.org",
  );
  add(
    fs.existsSync(path.join(ROOT, "node_modules")) ? "ok" : "miss",
    "deps",
    path.join(ROOT, "node_modules"),
    "Run `pnpm install` in the checkout.",
  );
  for (const key of ["tsx", "vite", "electron"]) {
    add(
      fs.existsSync(TOOLS[key]) ? "ok" : "miss",
      key,
      TOOLS[key],
      "Run `pnpm install` — this entrypoint ships with the workspace deps.",
    );
  }

  /* 2. the outside world */
  const git = probeVersion("git");
  add(
    git ? "ok" : "miss",
    "git",
    git ?? "not found on PATH",
    "Harnesses run against a git working tree; changed files are read from git.",
  );
  const pnpm = probeVersion("pnpm");
  add(
    pnpm ? "ok" : "warn",
    "pnpm",
    pnpm ?? "not found on PATH (only needed to install)",
    "npm i -g pnpm",
  );

  const clis = [
    { name: "opencode", command: "opencode" },
    { name: "claude", command: "claude" },
    { name: "pi", command: "pi" },
  ];
  const installed = [];
  const harnessRows = [];
  for (const cli of clis) {
    const version = probeVersion(cli.command);
    if (version) installed.push(cli.name);
    const row = {
      state: version ? "ok" : "warn",
      label: cli.name,
      detail: version ?? "not installed (optional)",
      hint: null,
    };
    report.checks.push(row);
    harnessRows.push(row);
  }

  /* config + local model servers */
  const configPath = path.join(ROOT, "hive.config.json");
  const hasConfig = fs.existsSync(configPath);
  let configValid = true;
  if (hasConfig) {
    try {
      JSON.parse(fs.readFileSync(configPath, "utf8"));
    } catch (err) {
      configValid = false;
      add(
        "miss",
        "config",
        `${configPath} is not valid JSON: ${err.message}`,
        "Fix or delete it — Hive recreates a default on the next start.",
      );
    }
  }
  if (configValid) {
    add(
      hasConfig ? "ok" : "info",
      "config",
      hasConfig ? configPath : "using defaults (created on first start)",
    );
  }

  const record = readRuntimeFile(runtimeFilePath(ROOT));
  // Probe the ports this checkout ACTUALLY used (per the record), not the
  // defaults — after a fallback they differ, and labelling default-port
  // results with actual ports misreports exactly the collision case.
  const apiPort = Number(record?.apiPort) || options.apiPort;
  const uiPort = Number(record?.uiPort) || options.uiPort;
  const [api, ui, ollama, lmstudio] = await Promise.all([
    hiveIsListening(apiPort),
    portInUse(uiPort),
    get("http://localhost:11434/api/tags")
      .then((c) => c === 200)
      .catch(() => false),
    get("http://localhost:1234/v1/models")
      .then((c) => c === 200)
      .catch(() => false),
  ]);
  add(
    "info",
    "ports",
    `api ${apiPort}: ${api ? "hive running" : "free"} · ui ${uiPort}: ${ui ? "in use" : "free"}`,
    ui && !api
      ? "Something else holds the UI port — `hive stop` or --ui-port."
      : undefined,
  );
  add(
    "info",
    "local models",
    `ollama: ${ollama ? "up" : "not running"} · lm studio: ${lmstudio ? "up" : "not running"}`,
  );

  /* print tiers 1 and 2, harnesses in their own block */
  for (const check of report.checks) {
    if (harnessRows.includes(check)) continue;
    reportLine(check.state, check.label, check.detail);
  }
  console.log(`  ${dim("--")}   ${bold("CLI harnesses")}`);
  for (const row of harnessRows) {
    reportLine(row.state, row.label, row.detail);
  }

  if (installed.length === 0) {
    report.ok = false;
    console.log("");
    console.error(
      `  ${red("miss")} ${bold("harnesses".padEnd(12))} ${dim("no agent CLI found on PATH")}`,
    );
    console.error(
      `       ${dim("Hive drives other CLIs; install at least one:")}`,
    );
    console.error(
      `       ${dim("claude   → npm i -g @anthropic-ai/claude-code")}`,
    );
    console.error(`       ${dim("opencode → npm i -g opencode-ai")}`);
  }

  /* 3. the deep check */
  let deepFailed = false;
  if (options.deep) {
    console.log("");
    note("running one real prompt per installed CLI — this costs tokens…");
    report.deep = await runDeepProbe();
    if (report.deep?.probes) {
      for (const probe of report.deep.probes) {
        if (!probe.installed) {
          reportLine("info", probe.harness, "not installed — skipped");
          continue;
        }
        if (probe.streamOk) {
          reportLine(
            "ok",
            probe.harness,
            `event stream parses (${probe.eventsParsed} events)`,
          );
        } else {
          report.ok = false;
          deepFailed = true;
          reportLine(
            "miss",
            probe.harness,
            probe.error ?? "stream did not parse",
          );
          // A timeout and a format change are different problems and need
          // different advice.
          console.error(
            /did not answer/.test(probe.error ?? "")
              ? `       ${dim("The CLI is installed but not answering — check its auth/login and that it runs on its own.")}`
              : `       ${dim("Its output format may have changed. packages/server/src/harnesses/eventStream.ts is what parses it.")}`,
          );
        }
      }
    } else {
      reportLine("warn", "deep", report.deep?.error ?? "probe could not run");
    }
  }

  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  }

  if (!report.ok) {
    for (const check of report.checks) {
      if (check.state === "miss" && check.hint) {
        console.error(`       ${dim(check.hint)}`);
      }
    }
    console.error("");
    // The install hint is about this checkout; a harness that failed its
    // deep probe is not fixed by reinstalling Hive.
    fail(
      "Some checks did not pass.",
      deepFailed && report.checks.every((c) => c.state !== "miss")
        ? "Re-run `hive doctor --deep` after fixing the CLI above."
        : INSTALL_HINT,
    );
  }

  console.log("");
  if (!hasConfig) {
    note("first run — Hive writes a default hive.config.json when it starts.");
    console.log(
      `  ${dim("Run")} ${bold("hive")} ${dim("for the desktop app, or")} ${bold("hive web")} ${dim("for the browser.")}`,
    );
  } else {
    note("ready — run `hive` to start everything.");
  }
  if (!options.deep) {
    console.log(
      `  ${dim("Tip:")} ${bold("hive doctor --deep")} ${dim("also checks each CLI still emits the event stream Hive parses.")}`,
    );
  }
}

/** Runs the TypeScript deep probe under tsx and reads its JSON report. */
function runDeepProbe() {
  return new Promise((resolve) => {
    if (!fs.existsSync(TOOLS.tsx)) {
      resolve({ error: "tsx is not installed — run `pnpm install`." });
      return;
    }
    const script = path.join(
      ROOT,
      "packages",
      "server",
      "src",
      "scripts",
      "doctorProbe.ts",
    );
    const child = spawn(process.execPath, [TOOLS.tsx, script], {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => (out += c.toString()));
    child.stderr.on("data", (c) => (err += c.toString()));
    child.on("error", (e) => resolve({ error: e.message }));
    child.on("close", () => {
      // The probe prints one JSON object last; anything tsx logged before it
      // is noise.
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop();
      try {
        resolve(JSON.parse(line));
      } catch {
        resolve({
          error: err.trim().slice(0, 300) || "probe produced no report",
        });
      }
    });
  });
}

/**
 * `hive run` takes a free-text prompt rather than flag-shaped argv, so it is
 * parsed and dispatched before the generic switch in `parseArgs` ever sees
 * it — `parseArgs` would reject the prompt text as an unknown argument.
 */
async function runCommand(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(RUN_HELP);
    return;
  }

  if (!fs.existsSync(path.join(ROOT, "node_modules"))) {
    fail("Dependencies are not installed.", INSTALL_HINT);
  }

  const tsx = requireTool("tsx", INSTALL_HINT);
  const script = path.join(
    ROOT,
    "packages",
    "server",
    "src",
    "scripts",
    "runHeadless.ts",
  );

  // Deliberately cwd: process.cwd(), not ROOT — the task runs against
  // whatever repo the person invoked `hive run` from. runHeadless.ts finds
  // hive.config.json via its own file location instead.
  const child = spawn(process.execPath, [tsx, script, ...argv], {
    cwd: process.cwd(),
    stdio: "inherit",
    windowsHide: true,
  });

  const code = await new Promise((resolve) => {
    child.on("error", (err) => {
      console.error(`${red("hive")} Could not start the task: ${err.message}`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
  process.exitCode = code;
}

/**
 * `hive mcp` — a long-lived MCP server over stdio, so an MCP client (Claude
 * Desktop, Claude Code, an IDE) can drive Hive without the chat UI. Every
 * stdout byte from here on is JSON-RPC that belongs to the client, not to a
 * human — this process never prints anything of its own.
 */
async function mcpCommand() {
  if (!fs.existsSync(path.join(ROOT, "node_modules"))) {
    fail("Dependencies are not installed.", INSTALL_HINT);
  }

  const tsx = requireTool("tsx", INSTALL_HINT);
  const script = path.join(
    ROOT,
    "packages",
    "server",
    "src",
    "scripts",
    "mcpServer.ts",
  );

  // cwd: process.cwd(), matching `hive run` — hive_run's default target is
  // wherever this server was launched, same as any other MCP server that
  // operates on "the current project".
  const child = spawn(process.execPath, [tsx, script], {
    cwd: process.cwd(),
    stdio: "inherit",
    windowsHide: true,
  });

  const code = await new Promise((resolve) => {
    child.on("error", (err) => {
      console.error(`hive mcp could not start: ${err.message}`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });
  process.exitCode = code;
}

async function permissionsCommand(options) {
  const base = `http://127.0.0.1:${options.apiPort}`;
  const token = options.token;
  const [sub, id] = options.extraArgs ?? [];

  if (sub === "list") {
    const res = await getJson(`${base}/api/v1/permissions`, token);
    if (!res) {
      fail(`Cannot reach Hive server at ${base}. Is it running?`);
    }
    if (res.statusCode === 401) {
      fail(
        "Unauthorized: invalid or missing token.",
        "Set -t/--token or HIVE_AUTH_TOKEN.",
      );
    }
    if (res.statusCode !== 200) {
      fail(`Unexpected status ${res.statusCode}: ${res.body}`);
    }
    let events;
    try {
      events = JSON.parse(res.body);
    } catch {
      fail("Could not parse server response.");
    }
    const requests = events.events || [];
    if (requests.length === 0) {
      console.log("No pending permission requests.");
      return;
    }
    console.log("Pending permission requests:");
    console.log(`  ${"ID".padEnd(24)} ${"Session".padEnd(20)} Action  Command`);
    for (const r of requests) {
      console.log(
        `  ${(r.id || "").padEnd(24)} ${(r.sessionId || "").padEnd(20)} ${(r.action || "").padEnd(7)} ${r.command || ""}`,
      );
    }
    return;
  }

  if (sub === "approve" || sub === "deny") {
    if (!id) {
      fail(`Usage: hive permissions ${sub} <id>`);
    }
    const body =
      sub === "deny" ? { reason: options.extraArgs?.[2] || undefined } : {};
    const res = await post(
      `${base}/api/v1/permissions/${id}/${sub}`,
      body,
      token,
    );
    if (!res) {
      fail(`Cannot reach Hive server at ${base}. Is it running?`);
    }
    if (res === 401) {
      fail(
        "Unauthorized: invalid or missing token.",
        "Set -t/--token or HIVE_AUTH_TOKEN.",
      );
    }
    if (res === 404) {
      fail(`Permission request ${id} not found.`);
    }
    if (res !== 200) {
      fail(`Unexpected status ${res}.`);
    }
    console.log(
      `${sub.charAt(0).toUpperCase() + sub.slice(1)}d permission request ${id}.`,
    );
    return;
  }

  fail(
    `Unknown permissions subcommand: ${sub || "(none)"}`,
    "Usage: hive permissions [list|approve <id>|deny <id> [reason]]",
  );
}

async function schedulesCommand(options) {
  const base = `http://127.0.0.1:${options.apiPort}`;
  const token = options.token;
  const [sub, id] = options.extraArgs ?? [];

  if (sub === "list") {
    const res = await getJson(`${base}/api/v1/schedules`, token);
    if (!res) {
      fail(`Cannot reach Hive server at ${base}. Is it running?`);
    }
    if (res.statusCode === 401) {
      fail(
        "Unauthorized: invalid or missing token.",
        "Set -t/--token or HIVE_AUTH_TOKEN.",
      );
    }
    if (res.statusCode !== 200) {
      fail(`Unexpected status ${res.statusCode}: ${res.body}`);
    }
    let data;
    try {
      data = JSON.parse(res.body);
    } catch {
      fail("Could not parse server response.");
    }
    const schedules = data.schedules || data || [];
    if (!Array.isArray(schedules) || schedules.length === 0) {
      console.log("No schedules.");
      return;
    }
    console.log("Schedules:");
    console.log(`  ${"ID".padEnd(24)} ${"Name".padEnd(30)} Status    Cron`);
    for (const s of schedules) {
      console.log(
        `  ${(s.id || "").padEnd(24)} ${(s.name || "").padEnd(30)} ${(s.status || "").padEnd(9)} ${s.cron_expression || ""}`,
      );
    }
    return;
  }

  if (sub === "enable" || sub === "disable") {
    if (!id) {
      fail(`Usage: hive schedules ${sub} <id>`);
    }
    const res = await put(
      `${base}/api/v1/schedules/${id}`,
      { status: sub === "enable" ? "active" : "inactive" },
      token,
    );
    if (!res) {
      fail(`Cannot reach Hive server at ${base}. Is it running?`);
    }
    if (res === 401) {
      fail(
        "Unauthorized: invalid or missing token.",
        "Set -t/--token or HIVE_AUTH_TOKEN.",
      );
    }
    if (res === 404) {
      fail(`Schedule ${id} not found.`);
    }
    if (res !== 200) {
      fail(`Unexpected status ${res}.`);
    }
    console.log(`Schedule ${id} ${sub === "enable" ? "enabled" : "disabled"}.`);
    return;
  }

  fail(
    `Unknown schedules subcommand: ${sub || "(none)"}`,
    "Usage: hive schedules [list|enable <id>|disable <id>]",
  );
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === "run") return await runCommand(argv.slice(1));
  if (argv[0] === "mcp") return await mcpCommand();

  const options = parseArgs(argv);

  if (options.mode === "stop") return stopCommand(options);
  if (options.mode === "doctor") return await doctorCommand(options);
  if (options.mode === "permissions") return permissionsCommand(options);
  if (options.mode === "schedules") return schedulesCommand(options);

  if (!fs.existsSync(path.join(ROOT, "node_modules"))) {
    fail("Dependencies are not installed.", INSTALL_HINT);
  }

  note(`starting from ${dim(ROOT)}`);
  const server = await startServer(options);
  // Everything downstream needs the port the server actually took.
  options.apiBase = server.baseUrl;
  options.apiPort = new URL(server.baseUrl).port;

  if (options.mode === "server") {
    recordRun(options);
    if (server.child) {
      note("server only — Ctrl+C to stop.");
    } else {
      // Attached to a server somebody else started. Stay up so Ctrl+C
      // means "detach", and so the desktop app has a child to watch.
      note("attached to the server already running — Ctrl+C to detach.");
      waitForever();
    }
    return;
  }

  const ui = await startUi(options);
  options.uiUrl = ui.url;
  options.uiPort = new URL(ui.url).port;

  if (options.mode === "web") {
    recordRun(options);
    note(`open ${bold(ui.url)} — Ctrl+C to stop.`);
    return;
  }

  startWindow(options);
  recordRun(options);
}

/**
 * Writes down what this run started, so `hive stop` can stop exactly that
 * and `hive doctor` can report the ports in use.
 *
 * The record is merged rather than replaced: two runs from one checkout
 * (a `hive web` and a `hive server`, say) each have something to stop,
 * and the second must not erase the first's entry.
 */
function recordRun(options) {
  const file = runtimeFilePath(ROOT);
  const previous = liveEntries(readRuntimeFile(file));
  const mine = [
    // The launcher itself is first: killing it takes its children with
    // it, and it is the one that knows the tree is finished.
    { name: "hive", pid: process.pid, port: null },
    ...children.map(({ name, child }) => ({
      name,
      pid: child.pid,
      port:
        name === "server" ? Number(options.apiPort) : Number(options.uiPort),
    })),
  ];

  const seen = new Set();
  const processes = [...previous, ...mine].filter((entry) => {
    if (seen.has(entry.pid)) return false;
    seen.add(entry.pid);
    return true;
  });

  try {
    writeRuntimeFile(file, {
      root: ROOT,
      startedAt: new Date().toISOString(),
      apiPort: Number(options.apiPort),
      uiPort: Number(options.uiPort),
      processes,
    });
  } catch (err) {
    // A missing record only costs `hive stop` its precision.
    note(`could not write the run record: ${err.message}`);
  }
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
