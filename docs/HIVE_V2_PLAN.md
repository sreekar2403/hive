# Hive v2 — Detailed Implementation Plan

Status: settled by grilling (Rounds 1–5), ready for build agent.
Intended repo location (build agent to create on a new branch, e.g. `docs/hive-v2-plan`):
`docs/HIVE_V2_PLAN.md`. This copy lives in `~/.opencode/plan/` because it was
authored in Plan mode, which may not write into the repo or create branches.

---

## 1. Decision record (what was settled, and why it is not up for re-litigation)

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                        | Rationale / evidence                                                                                                     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| D1  | Hive is the **manager/environment** for a solo developer + his team of existing agents. It does not become a coding agent in this release. Local models assist only on non-writing work.                                                                                                                                                                                                        | User Q1; `PRODUCT.md` purpose ("fewer terminals and fewer routing decisions").                                           |
| --- | --------                                                                                                                                                                                                                                                                                                                                                                                        | ----------------------                                                                                                   |
| D2  | Primary user: **solo local developer**. No teams, tenancy, remote workers, or multi-user governance in scope.                                                                                                                                                                                                                                                                                   | User Q3; current loopback/SQLite architecture.                                                                           |
| D3  | Flagship order: **A blog→PR → C coding bug-fix → YT pipeline (phase 3).**                                                                                                                                                                                                                                                                                                                       | User R3-Q1. A is completable now with existing machinery; YT depends on external APIs/quota and is designed fresh later. |
| D4  | **Freeze-and-hide:** Office, workflow builder, schedules/cron UI, Kanban embellishment, themes and similar surfaces leave the front door, get no new features during A/C. Nothing is deleted.                                                                                                                                                                                                   | User Q4; sidebar currently has ~13 destinations (`packages/client/src/components/Sidebar.tsx`).                          |
| D5  | yt-factory is **ignored/scrapped** as a dependency. No maintenance carve-out. Phase-3 YT learns from the OpenCode session `ses_dd3223fedffeohFOPOsl5NduQI` (domain gates, quota, brief/render approvals), not from yt-factory code.                                                                                                                                                             | User R3-Q4 ("not using it at all").                                                                                      |
| D6  | Safety posture: **supervised now, sandbox later on triggers** (T1–T4, §11). RuntimeGuard/worktrees are never described as a sandbox.                                                                                                                                                                                                                                                            | User Q5/R4-Q4; `pipeline.ts` and `runtimeGuard.ts` are advisory layers.                                                  |
| D7  | Moat investment order: **(1) independent verification → (2) worktree coordination (role DAGs) → (3) measured routing → (4) breadth/delight frozen.**                                                                                                                                                                                                                                            | Evidence in §2. Routing learning is blocked on (1) for a trustworthy signal.                                             |
| D8  | Unification is incremental: **canonical core for the flagship path only** (new persisted Task/Plan/Subtask/Run/Verification, linked to chat sessions). Kanban (`kanban_tasks`, where moving a card executes nothing), workflows (`workflowRuns`), schedules stay legacy/frozen silos; they become views over the core post-MVP. Schema fine-tuning happens after the core proves out.           | User R2-Q4 ("B works, finetune after building").                                                                         |
| D9  | **Human verification is a layer, with optional modes:** Manual (default) and Auto-approve. External gates (push/PR, merge, publish/upload, destructive commands, credentials) are **always manual**, in every mode. No bypass mode this release.                                                                                                                                                | User R3-Q2/R4-Q1. Claude-analogous modes; Hive today has only `gateOn: prompt                                            | commands | both`. |
| D10 | Verdict tiers: **Verified** (mechanical pass + different-harness review approve + explicit human acceptance of the artifact) > **Reviewed only** > **Unverified** (exit-code success only). Only Verified trains routing. Chat "continue" is not acceptance; only an explicit approve action on the artifact counts.                                                                            | User R2-Q5 + amendment, R3-Q2.                                                                                           |
| D11 | **Project-declared verification commands** are the primary mechanism (portfolio: `npm run build`, `npm run lint`; code repo: test command; YT later: render/ffprobe-class probes). Auto-detection is fallback. No detectable checks ⇒ label capped at Reviewed only.                                                                                                                            | User R3-Q3; session evidence that working gates were domain commands run by hand.                                        |
| D12 | **Delivery: Hive never merges** to a target branch and never merges PRs. Ladder per project: git+remote → push delivery branch + open PR, stop; git without remote → local branch, any merge only with explicit permission; non-git → staged isolated changes applied only with permission after diff review. Combining agent branches into the delivery branch is aggregation, not landing.    | User R4-Q2/R5-Q1 ("never merge… otherwise get user permission"; "adapt to the project").                                 |
| D13 | Harness **tiers by criteria, computed** (structured stream + pinned parser tests + `hive doctor --deep` pass on this machine ⇒ Tier 1; else Tier 2 best-effort). `ollama-direct`/`lmstudio-direct` are assist-only (chat/planning/classification/text review), never writers, never sole reviewer. Registered today alongside coding CLIs (`registerHarnesses.ts:117`) despite being text-only. | User R4-Q3, R3-Q5.                                                                                                       |
| D14 | `mcp.allowedRoots=[]` flips from **unrestricted to deny-all** (`isAllowedRoot`, `packages/server/src/scripts/mcpServer.ts:213`). Deliberate breaking change with remediation docs/example updates in the same change.                                                                                                                                                                           | User Q5/R4-Q5. Empty currently means allow-all while looking like deny-all.                                              |
| D15 | Sandbox triggers T1–T4 and the five required properties (§11) are adopted. Runtime choice (Docker/WSL/VM/AppContainer) is deferred to design time; Docker is not installed on the dev machine today.                                                                                                                                                                                            | User R5-Q2.                                                                                                              |

Explicitly out of scope until their phase: native Hive coding agent; bypass/unattended
publishing; team/multi-user; workflow-builder features; new harness onboarding beyond
tiering; Kanban execution semantics; yt-factory salvage.

---

## 2. Evidence audit — current reality the plan builds on

All of this was verified in the repo during grilling; file refs are the seams to touch.

### 2.1 Four execution paths exist; the flagship is their composition

| Path                            | Where                                                                                                      | Behaviour today                                                                                                                                                                                                                                                                                                                                                     | Gap vs flagship                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Normal chat / LoopEngine        | `orchestrator.ts`, `loopEngine.ts`                                                                         | One routed agent, retries on retryable stderr until CLI exit success.                                                                                                                                                                                                                                                                                               | Exit 0 ≈ done, even if wrong (admitted in `pipeline.ts`).                                                                                                                                                                                                                                                                    |
| Staged pipeline (opt-in config) | `pipeline.ts` (497 lines), `orchestrator.ts:1279 runStagedTask`                                            | plan→implement→test→repair(≤2)→review→ship, sequential, **same working tree**. Gates: files-changed>0, detected test command, diff heuristics (conflict markers/`FIXME`/`debugger`/`it.only`).                                                                                                                                                                      | Reviewer is the **same harness reviewing itself** (`pipeline.ts:498` fallback; orchestrator passes no `judge`, `orchestrator.ts:1399`). No test command ⇒ test stage **skipped** (`pipeline.ts:419`), label still pass-shaped. No worktrees, no roles/routing per stage (fresh LoopEngine per stage re-routes incidentally). |
| Fan-out (parallel)              | `fanout/planner.ts`, `branches.ts`, `orchestrator.ts:490 runFanout`                                        | LLM planner splits **independent** pieces only (prompt: "plan it, then do it is ONE piece", `planner.ts:232`); declines by default, <2 subtasks, >ceiling, >0.85 prompt overlap. Each child: branch+worktree, Kanban sub-card, concurrency gate; then `collectParallelBranches → mergeAll` into current branch (`orchestrator.ts:693`), aborting on first conflict. | No dependencies, no roles, no mid-flight context transfer (self-contained prompts + final summary only). **Auto-merges into the current branch on completion** — behaviour D12 abolishes on the canonical path. No verification stage before merge.                                                                          |
| Workflows + schedules (frozen)  | `workflows/executor.ts` (~1,380 lines), `scheduler/cronRunner.ts`, `db/workflowRuns.ts`, `db/schedules.ts` | Visual DAG nodes (agent/HTTP/script/gate/approval), cron triggers, webhook/manual runs; `vm.runInNewContext` expressions (self-described convenience isolation, not a security boundary).                                                                                                                                                                           | Frozen per D4. Backend keeps working; no new node types. Revisit only at YT phase design.                                                                                                                                                                                                                                    |

**The flagship = role-based DAG (pipeline's gates) × parallel investigation (fan-out's
worktrees) × different-harness reviewer (the `judge` hook that exists but is unwired) ×
delivery ladder (new).** No greenfield engine is needed; composition + persistence are.

### 2.2 Routing and learning today

- Cascade: `soul.md` pin > Laya fast > LLM dispatch (harness+model+persona, cached) + Laya verify > regex rules > semantic > default/fallback (`router.ts` ~1,160 lines; `docs/ARCHITECTURE.md:38`).
- Second Brain hints re-rank (never over soul pins) at `minSamples: 5`, `minMargin: 0.2` (`config.ts:967`, `router.ts:1063`).
- Feedback signal is polluted: `success: result.success` = CLI eventually exited OK (`orchestrator.ts:1208`), plus a next-prompt "correction" heuristic (`orchestrator.ts:1730`). Files-changed count is recorded but does not gate the signal on the default path. → D10 replaces the signal; plumbing (`recordFeedback`/`applyHints`) is reused.
- Cost/usage capture is best-effort (undefined for plain-text harnesses); budget enforcement exists (`budget.ts`, ROADMAP F2 done) while `README.md:554` still lists spend caps as upcoming — doc drift to fix in the same phase (§12).

### 2.3 Persistence today (fragmented)

Durable: chat sessions + spans in SQLite (`chatSessions.ts`, `db/database.ts`, WAL).
Separate silos: `kanban_tasks` (cards execute nothing — `docs/DEVELOPMENT.md:183`),
`workflowRuns`/`workflow_steps`, schedules, per-session harness resume map,
in-memory `ResourceManager` task contexts, `.hive-cache` shared memory.
No unified Task/Subtask/Run/Verification record exists. → D8 adds the canonical core
**alongside**, linked by `session_id` (the existing span convention), with migrations
following the existing DB approach. No new database/broker.

### 2.4 Key seams and sizes

`orchestrator.ts` ~1,700 lines (god-object: routing, perms, fan-out, pipeline, budget,
feedback all in one class) — decompose by extracting services behind the existing
seams, not by rewrite: `pipeline.ts` already injects `runStage`/`judge`/`exec`;
`fanout/planner.ts` already isolates plan parsing/validation for tests;
`branches.ts` already owns worktree lifecycle/`mergeAll`.

Known platform debt to not worsen (do not attempt to fix inside this plan unless a
slice touches it): root `pnpm build` broken (no references/src); server ESM vs
CommonJS tsconfig mismatch that works under `tsx` only. Run tests via `pnpm test`;
compile per-package.

### 2.5 The session evidence (YT origin, `ses_dd3223fedffeohFOPOsl5NduQI`)

One OpenCode mega-session (58 user turns, workspace root) produced scheduled reels
end-to-end with one agent — Hive must beat that baseline on persistence/scheduling/
structured approvals, not novelty. Transferable lessons: briefs approved before
render ("standing rule"); explicit "looks good"/approve on specific renders vs.
ambiguous "continue"; domain mechanical gates (render check zero-error, snapshot
review, ffprobe, audio levels, verbatim transcript gate with ASR-vs-TTS evidence);
upload = `private + publishAt` verified twice via API, quota 1,600 units/upload vs
10,000/day; pain = state scattered in `schedule.json`/reel folders, restart state
re-derivation, repeated "status? / which held ones?", OAuth multi-account friction,
agent deviating from a literal instruction (regenerated covers), and outcome metrics
(views/subs flat) that no system learned from. Phase-3 YT (§10) is designed from this.

---

## 3. Target architecture (canonical path only)

```
Client (existing Vite/React; IA per §9)
  Chat/task intake · Plan view · Execution detail · Verification & approval · Settings (tiers)
        │  REST + SSE (agent:activity) — existing transports, no WebSocket project
Control plane (new canonical services, extracted from orchestrator)
  TaskPlanner        prompt+repo+acceptance criteria → validated DAG (roles, dependsOn, checks)
  AgentRouter        capability+availability+tier → assignment, recorded with candidates/reason/override;
                     soul pins still supreme; hints only from Verified outcomes (D10)
  TaskCoordinator    deterministic scheduler: ready-set by dependencies, concurrency gate,
                     context handoff (investigator report → implementer prompt), bounded repair loops
  VerificationService mechanical checks (project-declared, §5) + diff heuristics + independent judge
  ApprovalService    Manual/Auto-approve modes (D9); always-manual external gates; audit log
  PerformanceTracker scorecard rows (time, tokens/cost where available, retries, interventions, verdict tier)
Execution plane (existing, reused)
  RuntimeManager/Harnesses   12 CLIs + 2 direct locals, tiered (§6); HarnessEvent vocabulary retained
  WorktreeManager (branches.ts)  one writable worktree per writer subtask; recorded base commit;
                     read-only subtasks need no worktree; reviewer is read-only
  ProcessManager (runner.ts)     timeouts, idle watchdog, cancel → process-tree kill
Persistence (SQLite, existing db/)
  Canonical: projects? (existing session linkage suffices) tasks, plans (versioned),
  subtasks, dependencies, runs, events (append-only, replayable), verifications,
  approvals, artifacts (diff/log/report refs), metrics
  Legacy/frozen: kanban_tasks, workflowRuns, schedules — untouched by canonical writes
```

### 3.1 Canonical entities (minimal v1; fine-tune after flagship A)

- **Task**: id, session_id (link to durable chat), project/repo path, prompt,
  acceptance criteria[], delivery mode (`pr|local|staged` resolved per D12 ladder),
  approval mode (Manual|Auto-approve, default from project setting), status (below).
- **Plan**: task_id, version, planner model/harness, reasoning, created from editing
  or regeneration. Plans are validated before execution (cycle detection, dep ids
  exist, writer conflicts flagged); the LLM cannot bypass coordinator validation.
- **Subtask**: task_id, role (`investigator|test-analyst|implementer|reviewer|repair|custom`),
  title/prompt, depends_on[], required capabilities, assigned runtime+model, state.
- **Run**: subtask_id, attempt #, harness session id, worktree/branch (writers),
  base commit, started/ended, exit/error class, usage/cost when reported.
- **Event**: append-only; normalised Hive event (existing `HarnessEvent` vocabulary
  extended with run lifecycle types) + `raw` payload preserved per adapter. Correlation:
  taskId/subtaskId/runId/sessionId/worktreeId on every event. Persisted → replay after restart.
- **Verification**: task_id (+ subtask refs), mechanical checks[] (command, exit, output ref),
  heuristic findings, judge verdict (harness, approve/request-changes, reasons with file refs),
  human verdict (actor, action, timestamp), derived **tier** (Verified/Reviewed/Unverified, D10).
- **Approval**: subject (plan / subtask-transition / external gate / final artifact),
  mode, state (PENDING/APPROVED/REJECTED/EXPIRED/CANCELLED), actor, linked verification tier cap.
- **Artifact**: diff snapshot, logs, reports (refs, not blobs inlined into task rows).

### 3.2 State machines (enforced server-side; UI/adapters cannot mutate arbitrarily)

Task: `CREATED → PLANNING → READY → RUNNING → VERIFYING → (RETRYING → RUNNING)* →
REVIEW_REQUIRED → APPROVED → DELIVERED`, terminals `FAILED | CANCELLED | BLOCKED`.
Parent status derives from subtasks + verification tier — **never** from agent exit codes.
Subtask/run carry their own states (queued/ready/running/blocked-on-deps/completed/
failed/cancelled). Fan-out's parent-coordinator pattern (no harness, no concurrency
slot) carries over.

### 3.3 Coordinator rules

- Deterministic scheduling; agents never spawn unmanaged processes/worktrees.
- Independent subtasks parallel (existing `ConcurrencyGate` + capacity);
  dependent subtasks start only when deps complete **and** their outputs are injected
  as context (investigator report into implementer prompt is the flagship handoff).
- One writable worktree per writer at a time; overlapping file ownership between
  parallel writers is a plan-validation warning and a merge-time check.
- Bounded repairs: mechanical/judge rejection creates a `repair` subtask on the same
  branch, max configured attempts (reuse pipeline `maxRepairs` semantics), then BLOCKED
  with reasons — never silent success.
- Cancellation propagates: cancel task ⇒ cancel runs ⇒ kill process trees ⇒ mark
  dependents BLOCKED/CANCELLED with reasons preserved.

---

## 4. Planning & routing

- **Planner** (extends `fanout/planner.ts` conservatism): role DAGs, not just
  independent splits. Declines decomposition for trivial prompts (existing guards:
  explicit-request lowering, duplicate-overlap decline, ceilings). Output schema:
  subtasks[] {id, role, description/prompt, dependsOn[], capabilities[], expectedOutput,
  writers: bool}. Runs in scratch dir (never touches the repo), like today's planner/router.
- **Plan editing:** Manual mode shows the plan for edit/approve before READY;
  Auto-approve records the plan and proceeds. Every version persisted.
- **Router:** per-subtask assignment by capability × availability × tier ×
  (post-D10) Verified-outcome hints. Every decision records candidates, chosen,
  reason, exclusions, user override. Soul pins remain supreme and un-overridable by
  hints (existing contract). Laya stays an optional, non-mandatory classifier
  (existing bridge, null-on-failure). Direct-local harnesses are fenced to
  non-writing capabilities at assignment time — enforcement in the router, not prompt text.
- **No new "AgentRuntime" interface project.** Existing `Harness` +
  `HarnessEvent` + profiles + `harness/provider/model` catalogue already express the
  contract; add capability/tier metadata to profiles and keep adapters thin.
  Wholesale renaming is churn and is explicitly not in this plan.

## 5. Verification engine (moat #1 — build first)

Order of work within the engine: (a) wire the existing `judge` hook
(`pipeline.ts:93` `PipelineOptions.judge`) with a **different-harness** reviewer in
the orchestrator — today unwired, falling back to self-review; (b) project-declared
checks (D11); (c) tier derivation + persistence (§3.1); (d) feedback redefinition (D10:
`recordFeedback.success` := tier==Verified; Reviewed/Unverified record neutral/no signal).

- **Mechanical layer** (Hive runs it, in the delivery worktree): each declared check
  command with timeout, exit code + tail output persisted as artifact. Exit≠0 ⇒
  repair loop or BLOCKED. No checks declared/detected ⇒ tier capped at Reviewed.
  The four-ecosystem auto-detection (`detectTestCommand`) remains fallback only.
- **Heuristic layer:** keep `reviewDiff` slop checks (markers/debugger/focused tests)
  as fast-fail signals; they are not a verdict.
- **Judge layer:** different harness than the principal writer, read-only, input =
  task + acceptance criteria + final diff + mechanical results; output =
  APPROVE/REQUEST_CHANGES + findings (severity, file refs). Judge failure/unavailability
  ⇒ verdict stays at heuristic level and tier caps accordingly (never auto-approve).
  Judge must not edit files. Rejection ⇒ repair subtask ⇒ re-verify from mechanical layer.
- **Human layer:** explicit approve/request-changes on the artifact (D10). In
  Auto-approve mode this layer is deferred-capped (Reviewed), and the always-manual
  external gate (§7) still stops delivery.

## 6. Runtimes & tiers

- Tier computation at startup + `hive doctor` (extend `harnesses/health.ts` probe
  specs): Tier 1 = structured events + pinned parser tests pass + deep probe passes
  now. Tier 2 = rest (incl. text CLIs), labelled best-effort in routing/UI, deprioritised
  for subtasks needing tool visibility.
- Direct locals (`ollamaDirect.ts`, `lmstudioDirect.ts`): capability fence
  `chat|planning|classification|review|draft` only; router rejects writer assignments;
  UI labels them text-only. Their lack of file tools (inlined attachments, no edits)
  is documented behaviour, not a silent no-op path.
- Model catalogue/discovery (`models/catalog.ts`) unchanged. Missing runtimes
  report why; never crash. Windows shims (`winShim.ts`) unchanged.

## 7. Approvals, delivery, safety

- **Existing gate retained:** RuntimeGuard `gateOn:"commands"` (default) word-boundary
  destructive matching, mid-flight kill, approve-and-rerun — a safety layer, marketed
  as such. **Not a sandbox** (D6).
- **Modes (D9):** project default (Manual) → per-task override at creation. Mode and
  its tier consequences shown in UI/chat. `soul.md` may not set mode.
- **Always-manual external gates:** push, PR creation, local merge (rung 2), staged
  application (rung 3), publish/upload (phase 3), destructive commands, credential use.
  Timeout ⇒ EXPIRED ⇒ BLOCKED (never auto-approve on timeout for external gates;
  revisit the existing 60s command-gate timeout semantics only for in-worktree steps).
- **Delivery ladder (D12)** replaces `collectParallelBranches → mergeAll`-into-current
  on the canonical path. Legacy fan-out path keeps current semantics until canonical
  parity (flagship C), then fan-out is re-expressed over the coordinator or retired
  behind the frozen UI — decided at C gate review, not now.
- **MCP hardening (first batch, D14):** deny-all on empty `allowedRoots`, actionable
  error, startup warning, docs + `hive.config.example.json` + README MCP example updated.
- Network/secret posture (supervised MVP): no new egress controls beyond existing
  token/CORS/auth (`auth.ts` loopback-by-default contract unchanged); secrets are not
  injected into subtask prompts; research subtasks that fetch external content are
  labelled untrusted-input in the trail (prompt-injection awareness, §11 T3).

## 8. API & CLI

Preserve existing routes (chat, permissions approve/deny, capacity, models, updates,
brain, schedules/workflows frozen). Add versioned canonical endpoints only for what
the UI/CLI consume in §9: task create/plan (get/edit), run/cancel, subtask/run detail,
event history (replay), verification report, approvals, delivery status. No decorative
commands. Existing `bin/hive.js` surface (server/web/doctor/perms/schedules/mcp/run)
is audited first; extend minimally (e.g. task status/report) only where a real consumer exists.

## 9. UI/UX plan (front door + canonical screens)

Guidance for the frontend build: **operational, not decorative.** This section
disposes of the UI suggestions in the external review that prompted v2 (its §7
dashboard concept, §5 team-flow illustration, §10 positioning) against the current
client inventory. The review's images were largely third-party article art and
explicitly-illustrative mock content (see §9.4); the binding spec is the text below.

### 9.1 Information architecture (freeze-and-hide, D4)

Sidebar today (~13 items: Dashboard, Office, Chat, Kanban, Workflows, Schedule,
Memory, Second Brain, Changes, Permissions, Logs, Settings). Target front door:

- **Primary:** Dashboard (operational, §9.2) · Chat/Tasks · Approvals (badge count) ·
  Runtimes/Settings.
- **Advanced (collapsed group, still fully functional):** Office, Kanban, Workflows,
  Schedule, Memory, Second Brain. No new investment; bug-fixes only.
- Logs and Changes remain primary-adjacent (linked from execution detail), not top-level clutter.

### 9.2 Screens

1. **Operational dashboard:** counts (running / awaiting-approval / verifying /
   failed / completed), runtime health summary (tiers from §6), active tasks list
   (repo, status tier, mode, cost/time so far), scorecard strip (verified-pass rate,
   median interventions from persisted metrics — real data only, no illustrative numbers).
   Replaces the current activity-heatmap/growth dashboard as the landing view
   (heatmap components may move under Advanced/Logs; do not delete code in this plan).
2. **Task creation:** repo/project selector, prompt, acceptance criteria (optional,
   encouraged), approval-mode selector (D9, default = project setting), delivery rung
   preview (which ladder rung applies and why). Advanced: per-subtask runtime/model overrides.
3. **Plan view (pre-execution, Manual mode):** subtask list with roles, dependsOn
   edges rendered as a simple readable graph/list (no fancy graph editor in MVP —
   dependency lines on a card list suffice; editable prompts/roles/deps), validation
   messages (cycles, writer conflicts), approve/edit/regenerate.
4. **Execution detail:** dependency-aware subtask cards (role, runtime+model, tier,
   worktree/branch for writers, state, attempts), live event timeline (reuse
   `ActivityTrail`), context-handoff notes between subtasks, cancel/repair controls,
   links to Logs/Changes artifacts. This is the screen the review's §7 "execution detail"
   describes; today that information is scattered across chat trail + Office + Kanban sub-cards.
5. **Verification & approval:** mechanical check results (command, exit, output),
   heuristic findings, judge findings (severity/file refs), acceptance-criteria
   checklist status (met/unmet/not-checked — honest unknowns), final diff (reuse
   `GitDiffPage` diff rendering), tier badge, mode-aware actions
   (Approve / Request changes / Reject; in Auto-approve the external-gate button
   remains manual and clearly labelled). Delivery outcome (PR URL or rung-2/3 state) shown here.
6. **Runtime management:** largely exists (`SettingsPage` Harnesses/Models/Routing
   sections) — add tier badges + deep-probe status + assist-only labels; no redesign.
7. **Scorecard (small, honest):** per-harness/per-role verified-pass rate, median time,
   cost/task where reported, retries, interventions. Empty states say "no verified runs yet"
   (sample floors from D10 apply to _routing_ use, not to display).

### 9.3 Component reuse (existing client, verified inventory)

`pages/chat/ActivityTrail.tsx` (live timeline), `pages/chat/PermissionPane.tsx`
(approval affordances — extend, don't fork), `pages/GitDiffPage.tsx` + `pages/changes/diff.ts`
(diff), `pages/LogsPage.tsx` (traces), `pages/PermissionsPage.tsx` (approval list →
becomes the Approvals inbox), `pages/settings/HarnessesSection.tsx`/`ModelsSection.tsx`
(runtime mgmt), `state/useCapacity.ts` (capacity). New build: dashboard counters,
plan view, execution-detail cards, verification report panel. Pixi Office
(`pages/office/*`) is frozen untouched.

### 9.4 Disposition of the external review's images

Checked and set aside as non-spec: competitor logos/article screenshots
(OpenCode/Hermes/OpenClaw/Codex/Claude), the Medium benchmark-viewer screenshot
(unrelated Text-to-SQL tool), the Niebex positioning art (explicitly illustrative,
not a Hive screenshot), and the §6.1 mermaid that arrived as raw CSS. The OpenAI
community workflow-tree image's _concept_ (planner → parallel agents → verification
→ human) is adopted in §3/§9.2(4) as text spec. No external image is a design asset;
final visual design follows the existing client design system (`DESIGN.md` tokens;
Ledger chrome, Office retro scoping rules unchanged).

## 10. Phases & exit gates

No calendar estimates (the external review's day counts were rejected as fiction
given four execution paths + composition work). Each phase ends runnable, tests green.

**P0 — Stabilise + first-batch fixes.** Audit seams in §2 into code-level tickets;
baseline test run recorded; fix `allowedRoots` deny-all + docs (D14); fix README
budget drift (`README.md:554` vs ROADMAP F2) and positioning lines that contradict
D1/D12; record current fan-out auto-merge behaviour as a known-risk note.
Exit: `pnpm test` green baseline; MCP deny behaviour tested; docs consistent.

**P1 — Canonical core + verified single-writer path (flagship A foundation).**
Canonical persistence (§3.1, migrations), planner DAG schema + validation, coordinator
for linear chains, project-declared checks, **different-harness judge wired** (retire
self-review on canonical path), verdict tiers, feedback redefinition (D10),
delivery ladder rung 1 (branch+PR, never merge) + rung 2/3 permission gates,
approval modes Manual/Auto-approve (§7). UI: plan view, execution detail,
verification panel, operational dashboard (§9.2.1–5).
Exit: flagship A acceptance criteria (§12) pass on the portfolio repo with a
real results folder as input; restart-persistence proven by test (kill mid-run).

**P2 — Parallel investigation + flagship C parity.** Coordinator ready-set
parallelism with context handoff; multiple writers → delivery-branch aggregation
(§7 distinction) with conflict detection (overlap check ⇒ BLOCKED with resolver
proposal subtask, human decides); fan-out re-expressed over canonical core or retired
(decision at gate); scorecard view (§9.2.7); tier computation in doctor/UI (§6).
Exit: coding bug-fix demo (repo with real test suite): investigator+test-analyst
parallel → writer → mechanical tests → different-harness review → approval → PR;
failed-check-caught-and-repaired shown at least once (fixture or live).

**P3 — YT creator pipeline (only after P1+P2 gates).** Fresh design from §2.5:
project-declared checks generalised to render probes; scheduled _production_
(frozen schedules backend, unfrozen deliberately for this) into approval queue;
human watch/approve; upload `private+publishAt` after manual external gate;
quota/state persisted in canonical store (no `schedule.json` scatter);
cover/asset steps follow literal instructions with judge check. Unattended
publishing remains prohibited (D9/D15).

**P4 — Sandbox (trigger-gated, §11).** One-harness container/WSL prototype →
escape tests → per-harness rollout decision. Not scheduled by date.

## 11. Sandbox triggers & required properties (D15)

Triggers to _start design_ (any one): **T1** phase-3 YT needs scheduled unattended
production; **T2** measured approval pain after ≥10 canonical runs (median ≥3 waits/run
or ≥20% wall-clock waiting, from scorecard timestamps); **T3** a RuntimeGuard halt
traced to external content; **T4** explicit reprioritisation.
Required properties of any accepted design: OS-enforced worktree-only filesystem
(incl. shared-`.git` hooks/config isolation); credential isolation/brokering;
deny-by-default network egress with declared allowlist; process-tree kill + resource
limits; automated escape tests. Until then: no bypass mode, no unattended publishing,
no "sandbox" claims in docs.

## 12. Flagship A acceptance criteria (binding; from grilling R4-Q6)

Input: topic + source results folder + acceptance criteria. All must hold:

1. Visible, editable (Manual) role DAG before execution; versions persisted.
2. ≥2 agents; writer(s) in isolated worktree(s); reviewer ≠ main writer's harness; verdict w/ file refs.
3. Hive itself runs declared checks (`npm run build`, `npm run lint` for portfolio pattern) — recorded, never silently skipped-as-pass.
4. Factual fidelity: reviewer traces post metrics to the source results; a wrong number shipping = fail.
5. Site-pattern completeness: content page, `localBlogs.js` registry entry, route registration, cover asset — auditable diff.
6. Manual external gate → push + real PR (or honest failure); Hive does not merge.
7. Restart mid-run: state/events/verdicts survive; resume or exact stuck-point reported.
8. Scorecard row persisted (time, cost/tokens where available, retries, interventions, tier).
   Instant-fail: self-review counted, skipped checks labelled pass, auto-merge to target, state loss.

## 13. Testing strategy

- **Fake-runtime harness** (deterministic, no paid APIs): scriptable runtimes emitting
  normalised events — success, crash, timeout, malformed/duplicate events, partial
  output, cancel, slow completion. Coordinator/planner/verifier tested against fakes:
  dependency ordering, parallel ready-set, worktree allocation, overlap conflicts,
  repair loops, tier derivation, approval modes, restart recovery (persist → new
  process instance → resume/replay), delivery-ladder rungs.
- **Regression:** existing suites (router, loopEngine, permissions, harness parsers,
  pipeline, fanout, branches, budget, secondBrain) stay green per phase; canonical-path
  changes add tests beside `pipeline.test.ts`/`fanout/orchestration.test.ts` patterns.
- **Live:** `hive doctor --deep` before blaming parsers; flagship A/C run manually
  against real CLIs as release gates (recorded, not faked).
- Never report tests passing unless executed (repo rule, restated).

## 14. Risks & open fine-tuning (post-core, by decision D8)

- Canonical schema details (indexing, retention of raw events, artifact storage) —
  tuned after P1.
- Multi-writer aggregation conflicts in P2 (resolver proposal UX).
- Auto-approve timeout semantics per gate type (§7) — tune with scorecard data.
- Approval-mode defaults per project type — tune, never from `soul.md`.
- Blog flagship's concrete topic/results are chosen at demo time; criteria in §12 are topic-independent.

## 15. First build slice (when switching out of Plan mode)

1. Create branch (suggested `docs/hive-v2-plan`), land this file as `docs/HIVE_V2_PLAN.md`.
2. P0 fixes: `allowedRoots` deny-all + tests + docs; README budget/positioning drift.
3. Seam audit ticket: map `orchestrator.ts` responsibilities to §3 services; freeze
   new features on legacy paths (D4) in code review policy.
4. Canonical persistence + judge wiring (§5a) behind the existing pipeline seams —
   smallest vertical slice that makes a different-harness verdict real, then grow to P1.

## 16. Implementation log (living record — update per slice)

Branch: `docs/hive-v2-plan` (created from `main` @ `0065b67`).

| Commit    | Slice                                                                                                                                                                                                                                                                                                                                                                              | Verification                                                                                                                                                                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `f494fb4` | This plan landed at `docs/HIVE_V2_PLAN.md`                                                                                                                                                                                                                                                                                                                                         | —                                                                                                                                                                                                                                                               |
| `ad90231` | P0: `mcp.allowedRoots` deny-by-default (extracted pure `scripts/mcpRoots.ts` + tests, startup warning, actionable deny message); README drift fixed (spend caps were listed upcoming but shipped as F2; MCP bullet corrected to outbound-only since inbound `hive mcp` exists)                                                                                                     | `mcpRoots.test.ts` + `config.test.ts` (19 tests) pass; server `tsc --noEmit` clean; eslint clean; live smoke: `hive mcp` prints the deny warning to stderr and exits on EOF                                                                                     |
| `fc5d221` | §5a judge wiring on the legacy staged path: `LoopState.currentHarness` (separate from the session-pairing field), `pickJudgeHarness` (first enabled ≠ implementer, direct locals excluded), judge runs pinned on a fresh engine with no history/resume/briefing, verdict parsed from first line; null verdict keeps pipeline heuristic semantics and never fabricates independence | `stagedJudge.test.ts` (6 tests: pick rules, APPROVE completes, REQUEST_CHANGES fails with judge reason, single-harness fallback issues no self-review) + pipeline/loopEngine/fan-out/config suites — 93 tests pass; shared+server typecheck clean; eslint clean |

| `8c59465` | Canonical core (§3.1): `db/canonicalTasks.ts` — tasks/subtasks/runs/events/verifications/approvals in SQLite, validated task state machine, plan validation (cycles/deps/writer-overlap warnings), ready-set computation, `deriveTier`, approval gating (`canAutoProceed`: external never auto) | `canonicalTasks.test.ts` (17 tests) |
| `a9c5113` | Staged pipeline records into the canonical core: task linked by session, stage events appended, verification recorded with derived tier (mechanical from test stage, judge captured, human pending ⇒ caps at Reviewed) | canonical assertions in `stagedJudge.test.ts` |
| `2436007` | Project-declared mechanical checks (D11): pipeline runs a command _list_ with per-check evidence + repair loop; `.hive/verification.json` loader (`declaredVerificationCommands`) wired in the orchestrator, canonical layer records per-check results | `pipeline.test.ts` (declared loader + multi-check repair), staged declared-check test |
| `b425845` | Approval modes: `loop.pipeline.approvalMode` config (manual\|auto-approve, settings-validated); canonical diff-acceptance approvals (manual⇒pending, auto⇒decided, tier still capped — auto-approval is not human acceptance); `applyHumanVerdict` re-derives tier over appended history | canonical + staged tests |
| `ec8150b` | API (§8): `GET /api/v1/canonical/tasks[/:id]` (full record), `POST /tasks/:id/human-verdict` (completes Verified tier, decides the pending approval, transitions review_required→approved/failed) | `routes/canonical.test.ts` (3 tests over real HTTP) |
| `53ca3d8` | **Bug found by live smoke:** `/api` version shim compared the mount-stripped `req.path` to `/api/v1` and never called `next()` — every `/api/v1/*` request 308-looped (`/api/v1/v1/...`). Extracted `apiVersionShim` checking `originalUrl` with proper `next()` | `apiVersion.test.ts` (4 tests); live: `/api/v1/capacity` 200, `/api/capacity` redirects once to 200 |
| `b9ed290` | **Bug found by live run:** opencode v2.5.1 removed `--pure`/`--dir` (hard error). Adapter + health probe + profile + docs updated; workspace resolves from spawn cwd | harness suites pass; live run edits land in the right repo |
| `4d326a1` | **Bug found by live run:** codex-cli 0.146 emits item-based events; parser produced 0 parseable events. Added `item.started/completed` + `turn.completed` handling (legacy envelope kept), pinned with captured shapes | `newParsers.test.ts` (+2 tests) |
| `b078878` | **Bug found by live run:** judge CLIs emit a preamble agent message before the verdict, so first-line parsing missed APPROVE. `parseJudgeVerdict` scans for the first line _starting_ with the verdict token | `parseJudgeVerdict` tests (4) |

**Live test-out (2026-12-11, real CLIs, throwaway git repo, isolated DB):**
staged pipeline with pipeline enabled in-memory — OpenCode writer appended the
requested line to the temp repo's README (correct directory via spawn cwd) →
Hive ran the repo's declared check (`git rev-parse --verify HEAD`, exit 0) →
**Codex judge independently approved with reasons** → canonical tier
`reviewed`, status `review_required`, manual diff-acceptance approval pending.
HTTP smoke (isolated DB): `/health` 200, canonical list/detail 200, human-verdict
POST ⇒ tier `verified`, status `approved`. Full suite: **792 tests / 72 files pass**;
`pnpm typecheck` (shared+server+client) clean.

Done so far: P0 complete; §5a–c complete on the legacy staged path (judge wiring,
declared checks, tiers, approval modes, canonical recording + API).
**Not yet done (P1 remainder / P2):** planner role-DAG _execution_ + coordinator
ready-set scheduling with context handoff (store/validation/ready-set exist;
execution path does not), delivery ladder enforcement replacing fan-out auto-merge
on the canonical path, Second Brain feedback redefinition (§5d — needs its own
careful slice against the aggregated stats format), UI (§9 screens). Legacy paths
remain fully functional behind the freeze (D4/D8).

| Commit    | Slice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Verification                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `58e3ed8` | Project-centric home landing (replaces heatmap-hero dashboard): project header/switcher, operational counters, recent work, canonical staged runs (new `projectId` filter + `latest_tier` on the list API); sidebar Work/Advanced IA with Advanced collapsed by default (auto-opens on its routes); nav item renamed Dashboard → Project home                                                                                                                                                                                                                                                                           | client tsc + build clean; server canonical suites pass                     |
| `7552406` | Chat stability/visibility: structured CLI errors humanized at the parser (`humanErrorText` — opencode `UnknownError` JSON no longer dumps raw into chat); ActivityTrail merges cumulative thinking snapshots, opens by default for live/short trails, thinking truncates at 600 chars not 140; persisted activity keeps 120 events / 2000-char thinking                                                                                                                                                                                                                                                                 | `eventStream.test` (+humanErrorText), `ActivityTrail.test` (merge/limits)  |
| `18a6ca8` | Settings simplification: new Overview landing section (six plain-language cards showing _current_ values from the draft, one jump button each), nav grouped Start here / Agents / Behaviour / Advanced, default section models→overview, `approvalMode` control exposed in Execution (client pipeline type gained the field)                                                                                                                                                                                                                                                                                            | client tsc/lint/build clean; settings suites pass                          |
| `5d1dc6b` | Workflow-builder blocker found live: agent nodes failed with `Invalid model reference: claude-sonnet-4` — stale seeded `defaultModel` values are bare names, invalid for opencode v2 (`provider/model` only). Defaults fixed (opencode/pi `""`, claude-code `"sonnet"`), adapter drops bare model refs with a warning instead of hard-failing                                                                                                                                                                                                                                                                           | `argOrder.test` (+3); live workflow run then succeeded end-to-end (below)  |
| `753002d` | **YT Daily workflow** converted from the Grow AI_for_everyone session and registered in the real Hive DB: `reels` project + workflow (cron trigger → research agent → build agent → dry-run verify → **approval gate** → upload `private+publishAt`) + active daily 09:00 schedule. Definition saved at `docs/examples/yt-daily-workflow.json`. First live run (2026-12-11): research ✓ (llama.cpp MoE-SSD topic, deduped vs schedule), build ✓ (70.17s 1080×1920 render, REVIEW.md gates), dry-run ✓ (42 slots, new entry queued for 2026-12-12T14:00Z), **parked at approval** awaiting the human — nothing uploaded. | Live run `bb88c233` reached `waiting_approval`; artifacts verified on disk |

Known limitation surfaced by the YT run: workflow approval waiters are
in-memory only — restarting Hive while a run is parked at approval marks it
interrupted and the approval cannot be resumed. The daily schedule therefore
needs Hive running from production through approval (or a manual run). Fixing
durable approval resume is a follow-up slice, not yet scheduled.

Full suite after this round: **804 tests / 73 files pass**; `pnpm typecheck`
(shared+server+client) clean; client production build clean.
