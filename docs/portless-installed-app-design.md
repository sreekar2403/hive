# Portless Hive and the installed desktop app

**Date:** 2026-12-07
**Branch:** `feat/portless-installed-app`
**Status:** design approved in conversation; written up here for review

---

## The problem

Three separate things are wrong with how Hive finds its own pieces today.

**The port is baked in at three different layers.** The API port is
`config.server.port` (3001) with a `PORT` env override; the UI port is
hardcoded in `packages/client/vite.config.mts` and again in
`packages/client/electron/main.ts`; and the client's link to the API is
`VITE_API_BASE`, frozen into the bundle at **build** time. A packaged app
therefore can only ever talk to `localhost:3001`, and every one of those
numbers is a thing a person has to remember or override.

**The launcher mistakes a stranger's app for Hive's UI.** `bin/hive.js`
(`startUi`) treats _anything_ listening on the UI port as "the UI is already
running" and skips starting Vite; the Electron window then loads that port.
On 2026-12-07 a Next.js dev server from an unrelated project was holding
port 3000, and Hive's window showed it. `hive stop` has the same flaw in
reverse: it kills whatever holds 3000/3001, whether or not Hive put it there.

**There is no way to install Hive as an app.** `packages/client` already has
an electron-builder configuration (NSIS on Windows) and an icon, but nothing
wires it up, and the built client would not talk to anything: the API base is
baked in at build time and the server is not packaged at all.

The user asked for three things: free the port that was in the way, stop
depending on the port every time, and make Hive load like any other
application on the OS — with automatic updates once new versions ship.

## Goals

- A person never types, reads, or remembers a port.
- A port that is busy is a non-event: Hive moves, or says exactly what is in
  the way and what to do about it.
- The client finds the API at runtime, so one build works on any port.
- Hive installs as an application: Start Menu entry, desktop shortcut, its
  own icon, no console window, and updates itself.

## Non-goals

- No change to the API's shape, routes, or auth model.
- No change to how agents run against a working tree.
- The checkout remains a first-class way to run Hive. The installed app is an
  addition, not a replacement.
- No rewrite of the scheduler, the router, or the composer.

---

## Part 1 — Stop depending on the port

This part ships first and stands on its own, for both the checkout and the
installed app.

### 1.1 The server picks its own port

`config.server.port` becomes the _preferred_ port rather than the only one.
`HiveServer.start()` tries the preferred port, then the next twenty, then
asks the OS for an ephemeral one. It never dies on `EADDRINUSE`.

The port it got is announced on stdout in a machine-readable line:

```
HIVE_LISTENING http://127.0.0.1:3017
```

`bin/hive.js` parses that line instead of assuming 3001. Running
`pnpm dev:server` by hand prints the same line, so a person reading the
terminal knows where it went.

The human-readable line stays too (`Hive server running on …`), because that
is what a person reads.

_Why not "the launcher picks the port"?_ Because then `pnpm dev:server` on
its own still dies on a busy port, and there would be two mechanisms. One
mechanism, two consumers.

### 1.2 The client resolves the API base at runtime

New module `packages/client/src/lib/apiBase.ts`:

```ts
export function resolveApiBase(): string;
```

Resolution order:

1. `window.electronAPI?.apiBase` — the desktop shell tells the renderer
   where its server is. This is how the installed app works.
2. `import.meta.env.VITE_API_BASE` — the dev-time override, unchanged.
3. `""` — same-origin. The browser calls `/api/...` on its own origin.

`API_BASE` becomes the result of that function instead of a constant. The
current `http://localhost:3001` literal survives only as the last-resort
fallback when nothing else is known, and it is no longer the port the app
_depends_ on.

### 1.3 A stranger's app is never mistaken for Hive

The Vite dev server answers `GET /__hive/ping` with `hive-ui` (a tiny inline
plugin in `vite.config.mts`). `bin/hive.js` reuses a UI port only when that
route answers; otherwise it treats the port as busy and moves on.

Symmetrically, the API port is reused only when `/health` answers
`{"status":"ok"}` — which is already how `hiveIsListening` works.

### 1.4 `hive stop` kills what Hive started

The launcher writes `<dataDir>/hive-runtime.json` when it starts, recording
the ports and PIDs it spawned. `hive stop` reads that file and kills exactly
those PIDs. Port scanning is kept only as a fallback for a runtime file that
is missing or stale, and in that case it says so rather than silently
killing a stranger.

`hive doctor` reports the ports from the same file.

### 1.5 The Electron shell stops hardcoding the UI URL

`electron/main.ts` reads `HIVE_UI_URL` (which the launcher already passes and
the shell already ignores) and falls back to `http://localhost:3000`. In
production it loads the built `index.html` from disk, as it does now.

---

## Part 2 — Phase 1: the installed launcher

electron-builder already produces an NSIS installer for the client. Phase 1
makes it a real application and gives it a server.

**What gets installed.** The Electron shell, the built client, the icon. Start
Menu entry, desktop shortcut, no console window.

**What runs the server.** The app spawns the `hive` CLI that the checkout
already links (`hive server`), reads the `HIVE_LISTENING` line from its
stdout, and hands the URL to the renderer through the preload bridge. If a
Hive server is already running — the CLI reuses it — the app attaches to that
one instead. If the CLI is not on `PATH`, the app says exactly that:
"Hive's server could not be started — run `npm link` in your Hive checkout,
or install the standalone app."

**Why the UI port disappears.** The installed app loads the built client from
disk; it never starts Vite. So the installed app has exactly one port — the
API's — and the person never sees it.

**The checkout stays the install.** Config and storage stay where they are.
This is the "launcher first" half: the double-click experience, with the
checkout still required.

---

## Part 3 — Phase 2: the standalone app

Phase 2 removes the checkout requirement: the app carries its own server.

### 3.1 The server becomes runnable by plain Node

Today the compiled server cannot start under Node:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module '…\dist\config'
```

`packages/server/tsconfig.json` emits ESM (`module: "esnext"`,
`moduleResolution: "bundler"`), and Node's ESM resolver requires explicit
file extensions. The fix is to emit CommonJS instead:

- `"module": "node16"`, `"moduleResolution": "node16"`. The server package
  has no `"type": "module"`, so `.js` is CommonJS to Node. (`node10`
  resolution breaks zod 3.25's `.d.ts`/`.d.cts` duality and the MCP SDK's
  `zod/v3` types; `node16` keeps both.)
- The runtime code uses `__dirname`, not `import.meta.url` — the only
  `import.meta` in the server is in `pipeline.test.ts`, which is not shipped.
- Every `@hive/shared` import is type-only, so the emitted JavaScript has no
  runtime dependency on the shared package.

The dev flow (`tsx packages/server/src/index.ts`) must keep working
unchanged; `tsx` already runs this code as CommonJS today.

`packages/server/src/index.ts` currently calls `main()` at import time. It is
split: a new `packages/server/src/start.ts` exports

```ts
export async function startHiveServer(options?: {
  port?: number;
  config?: Config;
  requireHarnesses?: boolean;
}): Promise<{
  port: number;
  url: string;
  harnessIds: string[];
  stop: () => void;
}>;
```

and `index.ts` becomes a thin CLI wrapper around it.

`requireHarnesses` is the difference between the two callers. The CLI says
"no harnesses available" and stops: there is nothing for it to do. The app
says so and carries on — the window still opens, the settings page still
works, and the person can install a CLI there.

### 3.2 The native modules are safe

This was the big unknown, and the answer is good: `better-sqlite3` v13 is
N-API (`node-addon-api`, per-platform prebuilds), so it is ABI-stable and
runs inside Electron without a rebuild — no `electron-rebuild`, no compiler
on the user's machine. The installer is built with `npmRebuild: false` for
the same reason.

The app therefore depends on the server's runtime dependencies
(`express`, `better-sqlite3`, `cron`, `zod`, `helmet`, `cors`,
`express-rate-limit`, `cross-spawn`), electron-builder packs them, and the
compiled server inside the app resolves them normally.

`sharp` was in the dependency list and is not used by anything, so it is
gone rather than carried.

The MCP SDK is the one dependency the app does **not** carry: it belongs to
`dist/scripts/mcpServer.js`, a script a person runs by hand from a
checkout. The app has no command line, and the SDK drags in a second copy
of express, so it stays in the workspace and out of the install.

### 3.3 The app starts the server itself

The Electron main process requires the bundled server and calls
`startHiveServer()`. The server listens on a free port; the main process
hands the URL to the renderer through the preload.

There is no second process, no bundled `node.exe`, and no shell.

### 3.4 Data lives outside the install directory

`%ProgramFiles%` is read-only, so the app's data moves to the user's data
directory:

| What                | Dev checkout            | Installed app                          |
| ------------------- | ----------------------- | -------------------------------------- |
| `hive.config.json`  | repo root               | `%APPDATA%\Hive\hive.config.json`      |
| SQLite database     | `storage/cache/hive.db` | `%APPDATA%\Hive\storage\cache\hive.db` |
| shared-memory cache | `.hive-cache/`          | `%APPDATA%\Hive\.hive-cache\`          |

Two new environment overrides make this possible:

- `HIVE_CONFIG_PATH` — where `hive.config.json` is read from and written to.
  Today `getConfigPath()` is `path.join(process.cwd(), "hive.config.json")`.
- `HIVE_DATA_DIR` — the root for the database and the shared-memory cache.

Both default to today's behaviour, so a checkout install changes nothing.

The app sets both before it starts the server. The checkout's data and the
installed app's data are separate; a person who runs both sees both. That is
deliberate: the installed app is a separate install with its own projects.

### 3.5 The app is staged before it is packed

pnpm keeps its packages in a store and links to them. electron-builder reads
node_modules the way npm leaves it — one flat directory of real packages —
and when it is pointed at pnpm's layout every dependency looks like a
package with no dependencies of its own. The result is an app that ships
without express, without better-sqlite3, and without the updater's own
dependencies, and the updater fails at runtime without saying why.

So `packages/client/scripts/stage-app.mjs` builds the directory
electron-builder packs:

- the built client, the compiled shell, the icons;
- the compiled server, without its source maps, its type declarations, its
  tests, and the MCP script the app does not carry;
- a flat `node_modules` assembled from the versions the lockfile already
  pins, with a second version of a package nested under the package that
  needs it — npm's rule;
- a `package.json` naming the same dependencies the tree holds, because
  electron-builder ignores a tree it was not told about.

Native modules are unpacked from the archive (`asarUnpack: ["**/*.node"]`),
which is what lets `better-sqlite3` load its binding from inside an
install.

---

## Part 4 — Automatic updates

**Mechanism.** `electron-builder` publishes the installer to the project's
GitHub Releases (`sreekar2403/hive`) and generates `latest.yml`;
`electron-updater` reads it. `electron-updater` is the one new dependency in
this work — downloading and running an installer by hand is not something to
improvise, and this is the standard path for NSIS apps.

**Behaviour.** The app checks on launch and every six hours. When a newer
release exists it downloads in the background and shows **"update ready —
restart to install"**. It never restarts on its own: Hive is frequently
mid-task, and an app that restarts itself under a running agent is the same
mistake the checkout update notice exists to avoid.

**Publishing.** A GitHub Actions workflow builds the Windows installer on a
tag and publishes it to the Releases page. The repo already has CI
(`.github/workflows/ci.yml`: lint, typecheck, Prettier, and a test matrix)
and a tag-triggered release workflow (`.github/workflows/release.yml`);
the installer build is added alongside them. CI builds the installer on
every pull request too, and uploads it — the packaging is the deliverable,
and the parts of it that can be wrong without anyone noticing (the server
inside the archive, the dependency tree electron-builder collected) are
only visible when the installer is built.

The installer is named `Hive-Setup-<version>.exe`, and the name matters:
`latest.yml` points at the asset by name, so an installer called
`Hive Setup 0.1.0.exe` would leave the updater looking for a file that
was never published. The blockmap is published beside it, so an update is
a small download rather than the whole installer again.

**The checkout's update notice stays.** `packages/server/src/updates.ts`
answers "is there a newer Hive?" for a checkout install, where the honest
answer is `git pull && pnpm install`. It must not also fire inside the
installed app, where electron-updater owns that question — so the server
learns whether it is running under an installed app and the notice is
suppressed there.

---

## Error handling

| Situation                             | What the person sees                                                    |
| ------------------------------------- | ----------------------------------------------------------------------- |
| Preferred API port busy               | Nothing. The server takes the next one and says which.                  |
| Preferred UI port held by another app | Nothing. Vite starts on another port.                                   |
| The UI port is held by another _Hive_ | "reusing the UI already on 3000".                                       |
| `hive` not on PATH (Phase 1 app)      | "Hive's server could not be started — run `npm link` in your checkout." |
| The server fails to start at all      | The app shows the server's own error, not a blank window.               |
| The updater cannot reach GitHub       | Nothing. An update check that breaks the app is worse than no check.    |
| A new version is ready                | "Update ready — restart to install", with a button.                     |

The installed app carries its own server, so the `hive` command on the PATH
no longer matters to it. That row is left here because it is still what the
Phase 1 app said, and because it is the right answer for somebody running
the app from a checkout.

## Testing

- **Port selection** — the server's fallback: preferred → next → ephemeral,
  and the `HIVE_LISTENING` line. Unit-tested on a busy port.
- **The marker probe** — `/__hive/ping` answers `hive-ui`; the launcher
  refuses to reuse a port that does not answer it.
- **`resolveApiBase`** — preload beats env beats same-origin.
- **The launcher's runtime file** — `hive stop` kills the recorded PIDs and
  nothing else.
- **The compiled server** — a test that runs `node packages/server/dist/index.js`
  and asserts it answers `/health`. This is the test that would have caught
  the ESM problem, and it is the one that keeps Phase 2 honest.
- **The staged app** — a test that stages the app and asserts the tree
  holds the server, the server's dependencies, and the updater's own
  dependencies. This is the test that catches the pnpm tree electron-builder
  cannot read.
- **The packaged app** — an end-to-end check that the built app starts, binds
  a port, and serves the client.

## Risks

| Risk                                      | Mitigation                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| The CommonJS switch breaks the dev server | `tsx` already runs it as CommonJS; the full suite and a live boot are checked before the switch lands.             |
| Native modules misbehave inside Electron  | Verified N-API; the packaged-app check above boots the real thing.                                                 |
| Auto-update installs a bad build          | electron-updater's staged install plus GitHub Releases' manual publish gate. Differential download keeps it small. |
| Two installs (checkout and app) drift     | Separate data directories by design; each install reports its own version.                                         |
| The app grows large                       | The server's dependencies are the bulk. Measured, not guessed, before Phase 2 starts.                              |

## Sequence

1. **Port independence** — server fallback and announcement, `resolveApiBase`,
   the UI marker, the runtime file, `hive stop`/`doctor`. Ships on its own.
2. **Phase 1** — NSIS installer, the app spawns the `hive` CLI, the preload
   hands the URL over.
3. **Updates** — electron-updater, the publish workflow, the notice
   suppression.
4. **Phase 2** — CommonJS server build, `startHiveServer()`, bundled server,
   `%APPDATA%` data directories.

Each step is independently shippable, and each leaves the checkout install
working exactly as it does now.

Steps 1 to 3 have shipped. Step 4 is what this branch carries: the app
starts the server itself, keeps its data in `%APPDATA%\Hive`, and no longer
needs a checkout or a `hive` command on the PATH.

## Open questions

None blocking. Two defaults are recorded here rather than asked, and can be
changed during implementation:

- The app's data directory is `%APPDATA%\Hive` on Windows, `~/Library/Application
Support/Hive` on macOS, `~/.local/share/hive` on Linux — Electron's
  `app.getPath("userData")`.
- The updater checks on launch and every six hours, matching the server's
  existing six-hour update-check interval.
