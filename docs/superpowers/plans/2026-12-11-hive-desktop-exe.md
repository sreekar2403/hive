# Hive Desktop .exe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Hive as a downloadable Windows desktop app (`Hive-Setup-<version>.exe`) with an embedded server and background auto-update, built and published automatically on every `v*` tag.

**Architecture:** Cherry-pick the 11 proven desktop commits from `feat/portless-installed-app` onto a fresh `feat/desktop-exe` branch in dependency order, keeping current-main behaviour (dev `hive` flow, workflow builder, approvals) wherever the branch diverged. The Electron shell starts the compiled server in-process on a fallback port; a staging script assembles an npm-shaped app tree for electron-builder; GitHub Actions builds the NSIS installer on tags and electron-updater delivers it.

**Tech Stack:** TypeScript, Express server (compiled ESM, plain Node), Electron 43 + electron-builder (NSIS), electron-updater, React/Vite client, pnpm 9.12 workspaces, GitHub Actions (`windows-latest`).

**Spec:** `docs/superpowers/specs/2026-12-11-hive-desktop-exe-design.md`

## Global Constraints

- Node ≥ 22, pnpm 9.12.0 (repo `engines` / CI pins); all builds use `pnpm install --frozen-lockfile`.
- Version source of truth is the git tag (`v1.6.2` → `1.6.2`); never hand-bump package versions for a release.
- Installer artifact name is exactly `Hive-Setup-${version}.${ext}` (electron-updater depends on it).
- Installed-app data lives under `%APPDATA%\Hive` (`HIVE_DATA_DIR`); install dir is read-only and never written.
- Updates download in the background and **never restart the app on their own**; failure to check is silent.
- Checkout dev flow (`hive`, `pnpm dev:*`) must keep working and keep the “git pull” update notice; only installed apps (`HIVE_INSTALLED_APP=1`) auto-update.
- Unsigned v1: no code-signing secrets; SmartScreen warning is documented, not blocked on.
- Windows/NSIS only in v1; macOS/Linux targets stay configured but unbuilt.
- Full suite (`pnpm test`), `pnpm lint` on touched trees, and both `tsc --noEmit` checks must be green before merge. Never commit `.stage-app/` or `release/` build output.

## Review Focus

The five failure modes most likely to bite a real user, each pinned by a test in its owning task:

1. **Port already taken** (dev server or another app on 3001): server must fall back to a free port and the UI must reach it — never a startup crash. → Task 3 (`portFallback.test.ts`, `apiBase.test.ts`).
2. **Native module ABI mismatch** (`better-sqlite3` under Electron's Node): packaged app must actually open its database; proven by install-and-launch, not assumed. → Task 5 local exe build + Task 8 install proof (`compiledServer.test.ts` for the plain-Node half).
3. **Update ready mid-task:** app must never quit/restart on its own; only an explicit user action installs. → Task 6 (`updater.test.ts` asserts no auto `quitAndInstall`).
4. **Embedded server fails to start:** user sees the error page, and no zombie server process survives app quit. → Task 4 (`errorPage.test.ts`, `server.test.ts` stop wiring).
5. **Reinstall/update with existing data:** `%APPDATA%\Hive` survives installer replacement; an existing DB in the data dir is opened, never wiped. → Task 2 (`dataPaths.test.ts`) + Task 8 reinstall proof.

---

### Task 1: Baseline — commit current work, create `feat/desktop-exe`

**Files:**
- Modify: all currently-uncommitted files from the approval-visibility fix and workflow-builder restructure (already implemented and verified in the working tree).

**Interfaces:**
- Consumes: working tree on `docs/hive-v2-plan` (820 tests green at time of writing).
- Produces: clean tree at a known commit; branch `feat/desktop-exe` checked out in its own worktree (created via the `using-git-worktrees` skill at execution time) from that commit.

- [ ] **Step 1: Confirm the baseline is green**

Run: `pnpm test`
Expected: all test files pass (820 tests at time of writing; count may grow).

- [ ] **Step 2: Commit the in-flight work in logical commits**

```bash
git add packages/server/src/db/workflowRuns.ts packages/server/src/db/workflowRuns.test.ts packages/server/src/workflows/executor.ts packages/server/src/workflows/executor.test.ts packages/server/src/routes/workflows.ts packages/server/src/routes/workflows.test.ts packages/server/src/server.ts
git commit -m "fix(workflows): approvals survive restarts and are visible globally"
git add packages/client/src/pages/workflow packages/client/src/pages/WorkflowBuilderPage.tsx packages/client/src/pages/PermissionsPage.tsx packages/client/src/pages/office
git commit -m "feat(workflows): Langflow-style builder — rich node cards, grouped inspector, run panel"
```

(Adjust grouping to whatever `git status` actually shows; do not commit `packages/client/.stage-app/`, screenshots, or other untracked junk.)

- [ ] **Step 3: Create the implementation branch/worktree**

Run: `git worktree add ../hive-desktop -b feat/desktop-exe`
Expected: clean worktree at the baseline commit; all later tasks happen there.

---

### Task 2: Server foundation — plain-Node build, data paths, API versioning

**Files (from cherry-picks `6cb73cb`, `9cc56a7`):**
- Create: `packages/server/src/start.ts`, `packages/server/src/dataPaths.ts`, `packages/server/src/apiVersion.ts`
- Modify: `packages/server/src/index.ts`, `server.ts`, `config.ts`, `db/database.ts`, `sharedMemory.ts`, `tsconfig.json`, `package.json`
- Test: `packages/server/src/compiledServer.test.ts`, `dataPaths.test.ts`, `apiVersion.test.ts`

**Interfaces:**
- Produces: `startHiveServer(options?: { port?: number; config?: Config; requireHarnesses?: boolean }): Promise<{ port: number; url: string; harnessIds: string[]; stop: () => void }>` in `start.ts` — Task 4 consumes this exact signature.
- Produces: env contract `HIVE_DATA_DIR` (data root), `HIVE_CONFIG_PATH`, `HIVE_INSTALLED_APP=1` — Tasks 4/6 consume.
- Consumes: current `HiveServer` class and `loadConfig()` unchanged in behaviour for checkout runs.

- [ ] **Step 1: Cherry-pick the two commits**

```bash
git cherry-pick 6cb73cb 9cc56a7
```

Expected conflicts: `server.ts` (approval-recovery logging added on this branch must survive), `executor.test.ts`/`harness.test.ts` (branch touched them mechanically). Resolve by keeping this branch's behaviour and the branch's compiled-server structure.

- [ ] **Step 2: Run the new tests**

Run: `pnpm exec vitest run packages/server/src/compiledServer.test.ts packages/server/src/dataPaths.test.ts packages/server/src/apiVersion.test.ts`
Expected: PASS. `dataPaths.test.ts` pins Review Focus #5 (existing data dir opened, not wiped).

- [ ] **Step 3: Prove the compiled server runs under plain Node**

Run: `pnpm --filter @hive/server exec tsc --build && node -e "import('./packages/server/dist/start.js').then(m=>m.startHiveServer({port:0,requireHarnesses:false})).then(s=>{console.log(s.url); s.stop(); process.exit(0)})"`
Expected: prints a `http://127.0.0.1:<port>` URL; no `tsx`, no ESM/CJS errors.

- [ ] **Step 4: Full server suite**

Run: `pnpm exec vitest run packages/server`
Expected: PASS (workflow approval recovery tests from the baseline still green).

- [ ] **Step 5: Commit** (only if conflict resolution produced new changes beyond the cherry-picks)

```bash
git commit -m "fix(server): reconcile compiled-server entry with approval recovery"
```

---

### Task 3: Portless listening + runtime API base

**Files (from cherry-pick `c822260`):**
- Create: `bin/lib/net.js`, `bin/lib/net.test.js`, `packages/client/src/lib/apiBase.ts`, `apiBase.test.ts`, `packages/server/src/listening.ts`, `portFallback.ts`, `portFallback.test.ts`
- Modify: `bin/hive.js`, `packages/client/src/lib/api.ts`, `packages/client/electron/preload.ts`, `packages/client/vite.config.mts`, `packages/server/src/server.ts`, `vitest.config.mts`

**Interfaces:**
- Produces: `resolveApiBase(): string` in `apiBase.ts` (shell bridge → `VITE_API_BASE` → `http://localhost:3001`); `api.ts` `API_BASE` derives from it — Task 4's preload bridge (`electronAPI.apiBase`) feeds source #1.
- Produces: server `start()` returning `{ port, url }` with fallback binding; `bin/hive.js` discovers the port via `bin/lib/net.js` instead of assuming 3001.

- [ ] **Step 1: Cherry-pick**

```bash
git cherry-pick c822260
```

Expected conflicts: `bin/hive.js` and `server.ts` (both changed on this branch: Runs deep-link/approval logging). Keep this branch's behaviour; take the branch's port-discovery structure.

- [ ] **Step 2: Run the new + touched tests**

Run: `pnpm exec vitest run packages/client/src/lib/apiBase.test.ts packages/server/src/portFallback.test.ts bin/lib/net.test.js`
Expected: PASS. Pins Review Focus #1 (busy port → fallback port, client follows).

- [ ] **Step 3: Prove the dev flow still works end-to-end**

Run: `hive` (or `pnpm dev:server` + `pnpm dev:client`), open the UI, run a workflow to its approval node.
Expected: UI loads, API calls succeed on whatever port was chosen, approval appears.

- [ ] **Step 4: Commit resolution if needed**

```bash
git commit -m "fix(core): reconcile port discovery with current launcher"
```

---

### Task 4: Electron shell starts the embedded server

**Files (from cherry-picks `53c2627`, `ff7aade`):**
- Create: `packages/client/electron/server.ts`, `errorPage.ts`, `icons/icon.ico`, `icons/icon.png` (only if missing on this branch)
- Modify: `packages/client/electron/main.ts`, `preload.ts`, `tsconfig.json`, `packages/client/package.json` (electron-builder `build` block)
- Test: `packages/client/electron/server.test.ts`, `errorPage.test.ts`

**Interfaces:**
- Consumes: `startHiveServer` (Task 2), `resolveApiBase` source #1 via preload `electronAPI.apiBase` (Task 3).
- Produces: `startHiveServer(options: StartHiveServerOptions): Promise<HiveServer>` in `electron/server.ts`, where `StartHiveServerOptions = { dataDir: string; appRoot: string; packaged?: boolean; loadServer?: (modulePath: string) => HiveServerModule; env?: NodeJS.ProcessEnv }` and `HiveServer = { url: string; port: number; stop: () => void }`; plus `appEnvironment(dataDir, extra)` and `serverEntryPath(appRoot, packaged)`. Packaged entry is `app.asar/server/start.js`, checkout entry is `packages/server/dist/start.js`. (Note the name intentionally mirrors the server package's `startHiveServer` from Task 2 — the electron module wraps it and passes `requireHarnesses: false`.)

- [ ] **Step 1: Cherry-pick**

```bash
git cherry-pick 53c2627 ff7aade
```

Expected conflicts: `electron/main.ts` (this branch's main is the simple shell; take the branch's server-start wiring, keep this branch's theme/ipc handlers), `package.json` build block, `pnpm-lock.yaml` (regenerate with `pnpm install`, don't hand-merge).

- [ ] **Step 2: Run the shell tests**

Run: `pnpm exec vitest run packages/client/electron/server.test.ts packages/client/electron/errorPage.test.ts`
Expected: PASS. Pins Review Focus #4 (failure surfaces error page; `stop()` wired to quit).

- [ ] **Step 3: Compile and smoke-launch in checkout mode**

Run: `pnpm --filter @hive/server exec tsc --build && pnpm --filter @hive/client run electron:compile && pnpm --filter @hive/client run electron:dev`
Expected: Electron window opens already-connected (embedded server, no separate `hive` process to start); quitting the window leaves no orphan server on the port.

- [ ] **Step 4: Commit resolution if needed**

```bash
git commit -m "fix(desktop): reconcile embedded-server shell with current main"
```

---

### Task 5: Stage the app and build the installer locally

**Files (from cherry-picks `4121fe1`, `d2bbff7`, `c813543`):**
- Create: `packages/client/scripts/stage-app.mjs`, `stage-app.d.mts`
- Modify: `packages/client/package.json` (`stage` script, NSIS `artifactName: Hive-Setup-${version}.${ext}`), `.gitignore` (`.stage-app/`, `release/`)
- Test: `packages/client/scripts/stage-app.test.ts`

**Interfaces:**
- Produces: `pnpm --filter @hive/client run stage` with env `HIVE_APP_VERSION` (defaults to package version) → `.stage-app/` containing `dist/`, `electron/dist/`, `electron/icons/`, `server/` (compiled dist + production `node_modules`) and a stamped `package.json`. Task 7's CI runs exactly these commands.

- [ ] **Step 1: Cherry-pick**

```bash
git cherry-pick 4121fe1 d2bbff7 c813543
```

Expected conflicts: `packages/client/package.json` scripts (this branch's `electron:build` is the naive one — replace with the branch's stage-based scripts), `.github/workflows/release.yml` (Task 7 owns the final form; accept the branch's here and refine there).

- [ ] **Step 2: Run stage tests**

Run: `pnpm exec vitest run packages/client/scripts/stage-app.test.ts`
Expected: PASS, including staging without a prior build (the `d2bbff7` case).

- [ ] **Step 3: Build everything and produce an installer**

```bash
pnpm --filter @hive/server exec tsc --build
pnpm --filter @hive/client run build
pnpm --filter @hive/client run electron:compile
pnpm --filter @hive/client run stage
pnpm --filter @hive/client exec electron-builder --projectDir .stage-app --win nsis
```

Expected: a `Hive-Setup-0.1.0.exe` exists under the staged output directory electron-builder prints (`.stage-app/release/` in the branch's config). This is the first end-to-end packaging proof — Review Focus #2 (ABI) is only fully proven in Task 8, but a packaging failure must surface here, not in CI.

- [ ] **Step 4: Commit staging + config (no build output)**

```bash
git add packages/client/scripts packages/client/package.json .gitignore
git commit -m "build(desktop): stage the app for electron-builder"
```

---

### Task 6: Auto-update for installed apps

**Files (from cherry-pick `bca60b1`):**
- Create: `packages/client/electron/updater.ts`, `packages/client/src/components/AppUpdateNotice.tsx`, `packages/client/src/themes/electron.d.ts`
- Modify: `packages/client/electron/main.ts`, `preload.ts`, `packages/client/src/App.tsx`, `packages/client/package.json` (add `electron-updater` dep), `packages/server/src/updates.ts`
- Test: `packages/client/electron/updater.test.ts`, `packages/server/src/updates.test.ts`

**Interfaces:**
- Consumes: `HIVE_INSTALLED_APP=1` env from Task 4 (`appEnvironment`); publish metadata from Task 5's artifact naming.
- Produces: `startUpdateWatcher({ updater, enabled, onReady, intervalMs?, setIntervalFn?, clearIntervalFn? }): () => void` — checks on start + every 6h (`UPDATE_CHECK_INTERVAL_MS`), downloads silently, surfaces `UpdateReady { version, releaseNotes }` to the renderer; quit-and-install only on user action. Checkout runs: `enabled=false`, watcher is a no-op.

- [ ] **Step 1: Cherry-pick**

```bash
git cherry-pick bca60b1
```

Expected conflicts: `App.tsx` (known hotspot — this branch has the update pill, themes and router changes; keep them, add the desktop notice mount), `updates.ts` (merge the installed-flag branch into the existing notice logic, don't replace it).

- [ ] **Step 2: Run updater tests**

Run: `pnpm exec vitest run packages/client/electron/updater.test.ts packages/server/src/updates.test.ts`
Expected: PASS. Pins Review Focus #3: no path in the watcher calls `quitAndInstall` without user action; errors are swallowed; disabled in checkout mode.

- [ ] **Step 3: Typecheck + lint the touched trees**

Run: `pnpm --filter @hive/client exec tsc --noEmit && pnpm exec eslint packages/client/src packages/client/electron packages/server/src`
Expected: clean.

- [ ] **Step 4: Commit resolution if needed**

```bash
git commit -m "feat(desktop): auto-update installed apps without interrupting tasks"
```

---

### Task 7: CI — installer on tags, build-only on PRs

**Files:**
- Modify: `.github/workflows/release.yml` (add `desktop` job)
- Create: installer build steps in `.github/workflows/ci.yml` (from cherry-pick `58e2816`)
- Source of truth: final `release.yml` state on `feat/portless-installed-app` after `c813543`

**Interfaces:**
- Consumes: Task 5's exact command sequence (`stage` + `electron-builder --projectDir .stage-app --win nsis`) and `HIVE_APP_VERSION` env.
- Produces: tag push `vX.Y.Z` → release assets `Hive-Setup-X.Y.Z.exe`, `*.exe.blockmap`, `latest*.yml`; PRs build the installer without publishing.

- [ ] **Step 1: Cherry-pick the PR-build commit**

```bash
git cherry-pick 58e2816
```

- [ ] **Step 2: Set the release workflow to the branch's final form**

```bash
git checkout feat/portless-installed-app -- .github/workflows/release.yml
```

Then adjust only if this branch's release job differs (it shouldn't — confirm the existing `release` job's build/test steps are unchanged).

- [ ] **Step 3: Validate the workflows**

Run: python YAML parse of both workflow files (or `actionlint` if available).
Expected: valid YAML; `desktop` job `needs: release`, runs on `windows-latest`, version derived from `GITHUB_REF_NAME#v`.

- [ ] **Step 4: Push the branch and watch the PR build**

Run: `git push -u origin feat/desktop-exe` and open a PR against `main`.
Expected: CI builds `Hive-Setup-*.exe` as a workflow artefact; nothing published.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows
git commit -m "ci(release): build and publish the desktop installer on tags"
```

---

### Task 8: End-to-end proof — install, launch, update, data survival

**Files:**
- Modify: `README.md` (download/install section) or release-notes template if the repo keeps one

**Interfaces:**
- Consumes: installer from Task 5/7, update metadata from Task 6/7.
- Produces: recorded proof (checklist below) that the spec's acceptance criteria hold on a real Windows machine/profile.

- [ ] **Step 1: Fresh-install proof**

Install `Hive-Setup-<version>.exe`, launch with no dev server running.
Expected: app opens connected; a chat task completes; approved workflow gate completes; data appears under `%APPDATA%\Hive` (DB + config), nothing written under the install dir. Pins Review Focus #2 (native DB under Electron ABI).

- [ ] **Step 2: Update proof**

With version N installed and idle: cut/publish N+1 (a throwaway tag on the PR branch is fine — do not tag `main` for the test), wait for the background download.
Expected: update-ready notice appears; app does **not** restart by itself; confirming installs N+1 and relaunches. Pins Review Focus #3.

- [ ] **Step 3: Data-survival proof**

Reinstall N+1 over the existing install.
Expected: chats/workflows from step 1 still present. Pins Review Focus #5.

- [ ] **Step 4: Port-collision proof**

While the installed app runs, start checkout `hive` (or vice versa).
Expected: both work; each finds its own server port. Pins Review Focus #1 in the real build.

- [ ] **Step 5: Document and finish**

Add the download/install + SmartScreen note to `README.md`; run the full gate:

Run: `pnpm test && pnpm lint && pnpm typecheck`
Expected: all green (`.stage-app/` lint noise excluded via the Task 5 `.gitignore`/eslint entries — verify, don't assume).

```bash
git add README.md
git commit -m "docs: document the desktop installer download"
```

Then refresh the knowledge graph (`graphify --update --code-only` + `graphify cluster-only`) per repo convention.

---

## Execution order summary

Tasks 2–4 lay the runtime foundation (compilable server → portless → embedded shell); Task 5 proves packaging locally; Task 6 adds updates; Task 7 wires CI; Task 8 is the real-machine acceptance proof. Cherry-pick in original commit order within each task; if a cherry-pick's conflicts exceed ~30 minutes of resolution, stop and re-plan that task rather than forcing it.
