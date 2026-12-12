# Hive Desktop App (.exe) — Design

**Date:** 2026-12-11
**Status:** Approved design, pending spec review
**Route chosen:** Port the desktop work from `feat/portless-installed-app`; NSIS installer with auto-update.

## 1. Problem

Today Hive only runs from a checkout: `hive` spawns the server with `tsx`,
the client with Vite, and an Electron shell on top. A new user must clone
the repo, install pnpm + Node ≥ 22, run `pnpm install`, and know which
commands to run. Releases cut from tags (`v*`) publish notes only — no
downloadable artefact.

Goal: **a person downloads `Hive-Setup-<version>.exe` from the GitHub
release, installs it, and runs Hive like any desktop app** — no Node, no
pnpm, no ports to manage. Pushing a new tag must be sufficient to produce
that installer; no manual version bumps or local packaging steps.

## 2. What already exists to build on

`feat/portless-installed-app` is 13 commits ahead of `main` and contains a
tested version of exactly this feature:

| Commit | What it adds |
|---|---|
| `dcb80c7` | Design doc for the portless installed app |
| `c822260` | Stop depending on the port (dynamic listen + client API base) |
| `53c2627` | Install Hive as an application (electron-builder config) |
| `bca60b1` | Auto-update the installed app (electron-updater) |
| `6cb73cb` | Server runnable by plain Node (compiled `dist/start.js`) |
| `ff7aade` | Start the server inside the Electron app |
| `4121fe1` | Stage the app so electron-builder can pack a pnpm workspace |
| `d2bbff7` | Stage tests that don't need a build |
| `58e2816` | CI: build the installer on every pull request |
| `c813543` | Fix installer artifact naming for the updater |
| `9cc56a7` | Fix API-versioning redirect loop |

Rather than merging the whole branch (it diverged and will keep
diverging), this work **cherry-picks those commits** onto the target
branch and resolves conflicts against everything that landed since
(shapeshift composer, workflow-builder restructure, approval fixes).

## 3. Architecture

### 3.1 Compilable server

- `packages/server` compiles to runnable JavaScript: ESM output with a
  plain-Node entry (`dist/start.js`, `startHiveServer()`), retiring the
  known `type: module` vs CommonJS tsconfig inconsistency for the
  packaged path. Dev mode (`tsx`) keeps working unchanged.
- `listening.ts` / port fallback: the server binds a free port instead of
  insisting on 3001, and reports the actual port it landed on.
- `dataPaths.ts`: storage resolves from `HIVE_DATA_DIR` when set
  (installed app), else the checkout-local default (dev). Config path is
  overridable via `HIVE_CONFIG_PATH`.
- API versioning shim behaviour from the branch (no redirect loops for
  unversioned `/api/*` calls) is carried over.

### 3.2 Embedded server in the Electron shell

- `packages/client/electron/server.ts` loads the compiled server module
  beside the shell (`app.asar/server/start.js` packaged;
  `packages/server/dist/start.js` in a checkout), sets
  `HIVE_DATA_DIR=%APPDATA%\Hive`, `HIVE_CONFIG_PATH`, and
  `HIVE_INSTALLED_APP=1`, starts it, and returns its URL/port.
- The renderer learns the API base from the main process
  (`apiBase.ts` + preload), so no fixed port is baked into the client.
- Server lifetime = app lifetime; quitting the app stops the server.
- If the server fails to start, `errorPage.ts` renders an explanation
  window instead of a blank Electron window.

### 3.3 Packaging (staging)

pnpm's store layout is not what electron-builder expects, so
`scripts/stage-app.mjs` assembles `.stage-app/` in npm shape:

```
.stage-app/
  package.json        (version injected from the release tag)
  dist/               (Vite client build)
  electron/dist/      (compiled shell)
  electron/icons/     (icon.ico / icon.png)
  server/             (compiled server + its production deps)
```

electron-builder config (already in the branch's client `package.json`):
NSIS Windows installer, `perMachine: false`, desktop + start-menu
shortcuts, artifact `Hive-Setup-${version}.${ext}`,
`publish: github` for electron-updater metadata. macOS/Linux targets
remain configured but are not built in v1.

### 3.4 Auto-update

`electron/updater.ts` wraps electron-updater:

- Checks on launch and every 6 hours against the GitHub release.
- Downloads in the background; **never restarts on its own** (Hive is
  often mid-task — an app restarting under a running agent loses work).
  The user is prompted to quit-and-install.
- Fails silently: an update check must never break the app.
- Disabled in checkout runs, where the existing server-side
  “git pull && pnpm install” notice remains the mechanism (the installed
  flag tells the server which notice to show).

### 3.5 Data lifecycle

- Installed: `%APPDATA%\Hive\` holds `hive.config.json`, the SQLite DB
  (`storage/cache/hive.db` under the data dir), caches and logs. The
  install directory is never written to (updates replace it wholesale).
- First run on a fresh machine starts empty — expected for a new user.
  Checkout/`hive` runs are unaffected and keep using repo-local data.
- Uninstall leaves `%APPDATA%\Hive` in place by default (NSIS), so a
  reinstall keeps the user's chats/workflows.

## 4. Release flow

`.github/workflows/release.yml` gains a `desktop` job on `windows-latest`
that `needs` the existing `release` job:

1. Derive version from the tag (`v1.6.2` → `1.6.2`) and stamp it into
   the staged app — the tag is the single source of truth, matching what
   electron-updater compares against.
2. `pnpm install --frozen-lockfile` → build server (`tsc --build`) →
   build client → compile electron shell → `pnpm stage` →
   `electron-builder --win nsis --projectDir .stage-app`.
3. Publish to the GitHub release: `Hive-Setup-<version>.exe`,
   `Hive-Setup-<version>.exe.blockmap`, `latest.yml` (the metadata
   electron-updater reads; blockmap makes updates differential).

A separate PR workflow builds the installer without publishing, so
packaging breakage is caught before merge, not at release time.

**Result:** `git tag v1.6.2 && git push origin v1.6.2` → release page
gains a downloadable installer and installed apps offer the update.

## 5. Error handling & edge cases

- **Server won't start:** error page with the failure reason; no blank
  window, no zombie process (server stop is wired to app quit).
- **Port taken:** fallback binding (3.1) instead of a startup failure —
  this also fixes collisions with a dev `hive` on the same machine.
- **Native module ABI:** `better-sqlite3` must load under Electron's
  Node. The install-and-launch acceptance test (below) is the proof; if
  ABI mismatch appears it is fixed in staging (rebuild for Electron),
  not worked around in app code.
- **No AI CLIs installed:** the installer ships Hive, not the harnesses.
  With none on PATH the app still launches; harness absence surfaces in
  Settings/doctor as today. Bundling third-party CLIs is out of scope.
- **Unsigned binary:** SmartScreen will warn (“Windows protected your
  PC” → More info → Run anyway). Documented in the release notes;
  code signing via a certificate secret is a follow-up, not v1.

## 6. Testing & acceptance

Ported tests travel with the cherry-picked commits: `compiledServer`,
`dataPaths`, `portFallback`, `apiVersion`, stage script, `updater`,
`errorPage`, `apiBase`, `server`. Plus:

- All existing tests (820+) stay green; `pnpm lint` and both
  `tsc --noEmit` checks clean.
- **Local proof:** build the installer on a Windows machine, install it,
  launch it with no dev server running, confirm UI + API + a chat task
  work, and confirm data landed in `%APPDATA%\Hive`.
- **Update proof:** install version N, publish tag N+1, confirm the
  N app downloads the update in the background and offers restart —
  without restarting on its own.
- **CI proof:** PR workflow builds the installer; tag workflow attaches
  `*.exe`, `*.blockmap`, `latest.yml` whose version equals the tag.

## 7. Rollout

1. Cherry-pick the desktop commits (in original order) onto a fresh
   `feat/desktop-exe` branch based on current work; resolve conflicts
   (known hotspots: `App.tsx`, `server.ts`, `vite.config`, lockfile).
2. Re-run full suite; build installer locally; install-and-launch proof.
3. Merge to `main`; cut the next `v*` tag as the first end-to-end
   release test and publish the installer link in the release notes.

## 8. Non-goals

- macOS/Linux installers (config kept, builds deferred).
- Code signing / notarisation.
- Bundling external AI CLIs or guaranteeing their presence.
- Replacing the `hive` npm dev flow (checkouts keep working as today).
- Migrating an existing checkout's `storage/cache/hive.db` into the
  installed app automatically (users wanting history can copy the
  data dir manually; documented, not automated in v1).

## 9. Alternatives considered

- **Fresh minimal exe shell:** quick, but an Electron window with no
  embedded server is a viewer, not Hive. Rejected.
- **Portable single exe (pkg/nexe-style server bundle):** simpler
  sharing, but manual updates and no proper install/update semantics;
  the desktop branch already solved this properly with NSIS + electron-updater.
  Rejected for v1.
- **Merge the whole desktop branch:** simplest mechanically, but drags
  in its divergence and future conflicts. Cherry-pick keeps mainline
  history linear and reviewable.
