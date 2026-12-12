# Workflow studio — open todos

Running list so findings don't get lost between sessions. Check items off as
they land; keep newest context at the top.

## Fixed (verify in the running app after restart)

- [x] **Workflow canvas empty on open** — hydration ran once with
      `current=null` on the fullscreen route, leaving `nodes=[]`. Fixed:
      hydration now waits for the workflow record and frames the graph.
- [x] **Catalog hid workflows from other projects** — catalog defaulted to
      the active project only. Now: All / This project / No project filters,
      search, project badge per card.
- [x] **YT Daily sample graph wiped to `[]`** — restored from
      `docs/examples/yt-daily-workflow.json` (7 nodes / 6 edges); schedule and
      run history untouched. Server now refuses empty-graph overwrites
      (`allowEmpty` bypass).
- [x] **Taskbar shows Electron icon (dev)** — custom AppUserModelId in dev
      made Windows fall back to `electron.exe`'s icon. AUMID now packaged-only;
      `setIcon` + app name "Hive" applied. Verified visually (bee in taskbar).

## Fixed in the follow-up pass (verify after restart)

- [x] **Sidebar logo broken in packaged app** — absolute `/icon.png` breaks
      under `file://`. Switched sidebar + favicon to relative `icon.png`.
- [x] **`soul.md` never changes after runs** — root cause: 25 suggestions
      sat pending (approval-gated by design) with no visible queue surface,
      and synthesis was heuristics-only. Now: pending-count badge on the
      Second Brain nav item, Dashboard "Needs you" card, LLM synthesizer
      falls back to the routing model when none is configured, and
      suggestions ≥0.9 confidence auto-apply (`autoApplyAboveConfidence`).
- [x] **Dashboard right rail clipped, harness catalogue wastes the space** —
      rail is now sticky with its own scroll; harness list shows available
      only (+ "N not installed" link); "Needs you" inbox card added
      (approvals, memory proposals, staged reviews).
- [x] **Builder schedule lookup missed legacy schedules** — bound-schedule
      lookup now searches unfiltered (pre-project schedules have null
      `project_id`).
- [x] **Stale packaged app vs dev code confusion** — rebuilt the installer
      from `feat/desktop-exe` + the three workflow-studio commits
      (cherry-picked), installed over the old app, and migrated the dev
      database into `%APPDATA%\Hive\storage\cache\hive.db` (2 workflows,
      7 projects, 8 runs, 1 schedule). The packaged app now shows current
      UI. WARNING: its auto-updater may offer the upstream release — do not
      "restart and install" until these commits land upstream, or it will
      overwrite this build. Rebuilds use the `../hive-desktop` worktree
      (`pnpm --filter @hive/client run electron:build` equivalent steps in
      `.github/workflows/ci.yml`). (npm/Vite caches: if the dev UI looks
      stale, restart `hive`; delete `packages/client/node_modules/.vite`
      only if it persists. Note a long-running pre-guard dev server wiped
      the YT Daily graph again on 2026-12-12 — always restart `hive` after
      pulling.)

## Deferred (Phase 4, agreed earlier)

- [ ] Auto-suggested workflow agents in Chat (router picks + fills inputs,
      confirm card for writers).
- [ ] `outputMode: "context"` auto-chaining into a follow-up harness turn.
- [ ] MCP outbound: expose published agents as tools to harness CLIs.
- [ ] Coordinator over canonical core (role DAG execution) — see
      `docs/HIVE_V2_PLAN.md` §16.
