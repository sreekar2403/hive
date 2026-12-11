import { randomUUID } from "crypto";
import type Database from "better-sqlite3";
import { getDb } from "./database";

/**
 * Canonical task core (HIVE_V2_PLAN.md §3): the persisted record of a
 * flagship-path task — plan, subtasks, runs, events, verifications,
 * approvals — independent of the legacy silos (chat sessions, kanban_tasks,
 * workflow_runs), which stay frozen and untouched by these writes.
 *
 * Deliberately one module with small functions over the tables, following
 * workflowRuns.ts. State transitions for tasks are validated here so no
 * caller (UI, adapter, coordinator) can move a task arbitrarily.
 */

const database: Database.Database = getDb();

export type CanonTaskStatus =
  | "created"
  | "planning"
  | "ready"
  | "running"
  | "verifying"
  | "retrying"
  | "review_required"
  | "approved"
  | "delivered"
  | "failed"
  | "cancelled"
  | "blocked";

export type CanonSubtaskStatus =
  | "pending"
  | "ready"
  | "running"
  | "completed"
  | "failed"
  | "blocked"
  | "cancelled";

export type ApprovalMode = "manual" | "auto-approve";

/** Verification verdict tier (plan D10). Failed is a verdict, not a tier. */
export type VerdictTier = "verified" | "reviewed" | "unverified" | "failed";

export type CanonRole =
  | "investigator"
  | "test-analyst"
  | "implementer"
  | "reviewer"
  | "repair"
  | "custom";

/**
 * What an approval gates. "external" — push, PR creation, merge, publish,
 * destructive commands, credential use — is always manual in every mode.
 */
export type GateKind =
  | "plan"
  | "subtask-transition"
  | "diff-acceptance"
  | "external";

export const TASK_TRANSITIONS: Record<CanonTaskStatus, CanonTaskStatus[]> = {
  created: ["planning", "cancelled", "failed"],
  planning: ["ready", "blocked", "failed", "cancelled"],
  ready: ["running", "blocked", "failed", "cancelled"],
  running: ["verifying", "retrying", "blocked", "failed", "cancelled"],
  verifying: ["review_required", "retrying", "blocked", "failed", "cancelled"],
  retrying: ["running", "blocked", "failed", "cancelled"],
  review_required: ["approved", "retrying", "blocked", "failed", "cancelled"],
  approved: ["delivered", "failed", "cancelled"],
  delivered: [],
  failed: [],
  cancelled: [],
  blocked: ["planning", "cancelled"],
};

/** External gates are never auto-approved, in any mode (plan D9). */
export function canAutoProceed(mode: ApprovalMode, gate: GateKind): boolean {
  if (gate === "external") return false;
  return mode === "auto-approve";
}

export interface MechanicalVerdict {
  state: "pass" | "fail" | "none";
  checks?: Array<{ command: string; exitCode: number; outputTail?: string }>;
}

export interface JudgeVerdict {
  state: "pass" | "fail" | "none";
  harness?: string;
  reason?: string;
}

export interface HumanVerdict {
  state: "accepted" | "rejected" | "pending";
  actor?: string;
}

/**
 * Derives the verdict tier from the three layers (plan D10):
 * any layer failing/rejecting ⇒ failed; all three passing ⇒ verified;
 * any layer passing with none failing ⇒ reviewed; nothing ⇒ unverified.
 * A missing mechanical layer ("none") therefore caps a task at reviewed —
 * a skipped check must never masquerade as a passed one.
 */
export function deriveTier(input: {
  mechanical: MechanicalVerdict["state"];
  judge: JudgeVerdict["state"];
  human: HumanVerdict["state"];
}): VerdictTier {
  const failed =
    input.mechanical === "fail" ||
    input.judge === "fail" ||
    input.human === "rejected";
  if (failed) return "failed";
  if (
    input.mechanical === "pass" &&
    input.judge === "pass" &&
    input.human === "accepted"
  ) {
    return "verified";
  }
  if (
    input.mechanical === "pass" ||
    input.judge === "pass" ||
    input.human === "accepted"
  ) {
    return "reviewed";
  }
  return "unverified";
}

export interface PlanSubtaskInput {
  /** Stable key within the plan, e.g. "investigate". */
  key: string;
  role: CanonRole;
  title: string;
  prompt: string;
  dependsOn?: string[];
  capabilities?: string[];
  /** Files this subtask owns/writes; used for parallel-writer overlap warnings. */
  files?: string[];
  writer?: boolean;
}

export interface PlanValidation {
  errors: string[];
  warnings: string[];
}

/**
 * Validates a planner DAG before execution: unique keys, known dependencies,
 * no self-dependencies, no cycles. Parallel writers claiming the same file
 * without a dependency path between them are a warning (a likely merge
 * conflict), not an error — the coordinator surfaces it, the human decides.
 */
export function validatePlan(subtasks: PlanSubtaskInput[]): PlanValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const byKey = new Map<string, PlanSubtaskInput>();

  for (const s of subtasks) {
    if (!s.key.trim()) errors.push("A subtask has an empty key.");
    if (byKey.has(s.key)) errors.push(`Duplicate subtask key "${s.key}".`);
    byKey.set(s.key, s);
    for (const dep of s.dependsOn ?? []) {
      if (dep === s.key)
        errors.push(`Subtask "${s.key}" depends on itself.`);
      else if (!byKey.has(dep) && !subtasks.some((o) => o.key === dep))
        errors.push(`Subtask "${s.key}" depends on unknown subtask "${dep}".`);
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string, trail: string[]): void => {
    if (visited.has(key)) return;
    if (visiting.has(key)) {
      errors.push(`Dependency cycle: ${[...trail, key].join(" -> ")}.`);
      return;
    }
    visiting.add(key);
    for (const dep of byKey.get(key)?.dependsOn ?? []) {
      if (byKey.has(dep)) visit(dep, [...trail, key]);
    }
    visiting.delete(key);
    visited.add(key);
  };
  for (const s of subtasks) if (byKey.has(s.key)) visit(s.key, []);

  const ancestors = (key: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [...(byKey.get(key)?.dependsOn ?? [])];
    while (stack.length) {
      const next = stack.pop() as string;
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(...(byKey.get(next)?.dependsOn ?? []));
    }
    return seen;
  };

  const writers = subtasks.filter((s) => s.writer);
  for (let i = 0; i < writers.length; i++) {
    for (let j = i + 1; j < writers.length; j++) {
      const a = writers[i];
      const b = writers[j];
      const shared = (a.files ?? []).filter((f) => (b.files ?? []).includes(f));
      if (
        shared.length > 0 &&
        !ancestors(a.key).has(b.key) &&
        !ancestors(b.key).has(a.key)
      ) {
        warnings.push(
          `Writers "${a.key}" and "${b.key}" both write ${shared.join(", ")} with no dependency between them.`,
        );
      }
    }
  }

  return { errors, warnings };
}

/**
 * Subtask keys whose dependencies are all completed and who have not yet
 * run — the coordinator's ready set. Pure function over plain rows so the
 * scheduler rule is testable without a database or live agents.
 */
export function computeReadyKeys(
  subtasks: Array<{
    key: string;
    status: CanonSubtaskStatus;
    dependsOn: string[];
  }>,
): string[] {
  const statusByKey = new Map(subtasks.map((s) => [s.key, s.status]));
  return subtasks
    .filter(
      (s) =>
        s.status === "pending" &&
        s.dependsOn.every((dep) => statusByKey.get(dep) === "completed"),
    )
    .map((s) => s.key);
}

export interface CanonTask {
  id: string;
  session_id: string | null;
  project_id: string | null;
  repo_path: string | null;
  prompt: string;
  acceptance_criteria: string[];
  approval_mode: ApprovalMode;
  status: CanonTaskStatus;
  /** Tier of the latest verification, when the row was read via a list query. */
  latest_tier?: VerdictTier | null;
  plan_version: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

export interface CanonSubtask {
  id: string;
  task_id: string;
  key: string;
  ord: number;
  role: CanonRole;
  title: string;
  prompt: string;
  depends_on: string[];
  capabilities: string[];
  files: string[];
  writer: boolean;
  runtime_id: string | null;
  model_id: string | null;
  status: CanonSubtaskStatus;
}

export interface CanonRun {
  id: string;
  task_id: string;
  subtask_id: string | null;
  attempt: number;
  runtime_id: string | null;
  model_id: string | null;
  session_id: string | null;
  worktree_path: string | null;
  branch: string | null;
  base_commit: string | null;
  status: "running" | "completed" | "failed" | "cancelled";
  error: string | null;
  usage: Record<string, unknown> | null;
  started_at: number;
  ended_at: number | null;
}

export interface CanonVerification {
  id: string;
  task_id: string;
  mechanical: MechanicalVerdict;
  judge: JudgeVerdict;
  human: HumanVerdict;
  tier: VerdictTier;
  created_at: number;
}

export interface CanonApproval {
  id: string;
  task_id: string;
  subtask_id: string | null;
  gate: GateKind;
  mode: ApprovalMode;
  state: "pending" | "approved" | "rejected" | "expired" | "cancelled";
  actor: string | null;
  detail: string | null;
  created_at: number;
  decided_at: number | null;
}

let tablesEnsured = false;

export function ensureCanonicalTables(db: Database.Database = database): void {
  if (tablesEnsured && db === database) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS canon_tasks (
      id TEXT PRIMARY KEY,
      session_id TEXT,
      project_id TEXT,
      repo_path TEXT,
      prompt TEXT NOT NULL,
      acceptance_criteria TEXT NOT NULL DEFAULT '[]',
      approval_mode TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'created',
      plan_version INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_canon_tasks_session ON canon_tasks(session_id);

    CREATE TABLE IF NOT EXISTS canon_subtasks (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      ord INTEGER NOT NULL,
      key TEXT NOT NULL,
      role TEXT NOT NULL,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      depends_on TEXT NOT NULL DEFAULT '[]',
      capabilities TEXT NOT NULL DEFAULT '[]',
      files TEXT NOT NULL DEFAULT '[]',
      writer INTEGER NOT NULL DEFAULT 0,
      runtime_id TEXT,
      model_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      UNIQUE(task_id, key)
    );
    CREATE INDEX IF NOT EXISTS idx_canon_subtasks_task ON canon_subtasks(task_id, ord);

    CREATE TABLE IF NOT EXISTS canon_runs (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      subtask_id TEXT,
      attempt INTEGER NOT NULL,
      runtime_id TEXT,
      model_id TEXT,
      session_id TEXT,
      worktree_path TEXT,
      branch TEXT,
      base_commit TEXT,
      status TEXT NOT NULL DEFAULT 'running',
      error TEXT,
      usage TEXT,
      started_at INTEGER NOT NULL,
      ended_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_canon_runs_task ON canon_runs(task_id, started_at);

    CREATE TABLE IF NOT EXISTS canon_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      subtask_id TEXT,
      run_id TEXT,
      runtime_id TEXT,
      type TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_canon_events_task ON canon_events(task_id, id);

    CREATE TABLE IF NOT EXISTS canon_verifications (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      mechanical TEXT NOT NULL,
      judge TEXT NOT NULL,
      human TEXT NOT NULL,
      tier TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_canon_verifications_task ON canon_verifications(task_id, created_at);

    CREATE TABLE IF NOT EXISTS canon_approvals (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      subtask_id TEXT,
      gate TEXT NOT NULL,
      mode TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending',
      actor TEXT,
      detail TEXT,
      created_at INTEGER NOT NULL,
      decided_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_canon_approvals_task ON canon_approvals(task_id, created_at);
  `);
  if (db === database) tablesEnsured = true;
}

const TERMINAL: ReadonlySet<CanonTaskStatus> = new Set([
  "delivered",
  "failed",
  "cancelled",
]);

function rowToTask(row: Record<string, unknown>): CanonTask {
  return {
    id: String(row.id),
    session_id: (row.session_id as string | null) ?? null,
    project_id: (row.project_id as string | null) ?? null,
    repo_path: (row.repo_path as string | null) ?? null,
    prompt: String(row.prompt),
    acceptance_criteria: JSON.parse(String(row.acceptance_criteria ?? "[]")),
    approval_mode: row.approval_mode as ApprovalMode,
    status: row.status as CanonTaskStatus,
    latest_tier: (row.latest_tier as VerdictTier | undefined) ?? null,
    plan_version: Number(row.plan_version),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    completed_at:
      row.completed_at == null ? null : Number(row.completed_at),
  };
}

function rowToSubtask(row: Record<string, unknown>): CanonSubtask {
  return {
    id: String(row.id),
    task_id: String(row.task_id),
    key: String(row.key),
    ord: Number(row.ord),
    role: row.role as CanonRole,
    title: String(row.title),
    prompt: String(row.prompt),
    depends_on: JSON.parse(String(row.depends_on ?? "[]")),
    capabilities: JSON.parse(String(row.capabilities ?? "[]")),
    files: JSON.parse(String(row.files ?? "[]")),
    writer: Number(row.writer) !== 0,
    runtime_id: (row.runtime_id as string | null) ?? null,
    model_id: (row.model_id as string | null) ?? null,
    status: row.status as CanonSubtaskStatus,
  };
}

export function createCanonTask(input: {
  sessionId?: string | null;
  projectId?: string | null;
  repoPath?: string | null;
  prompt: string;
  acceptanceCriteria?: string[];
  approvalMode?: ApprovalMode;
}): CanonTask {
  ensureCanonicalTables();
  const now = Date.now();
  const task: CanonTask = {
    id: randomUUID(),
    session_id: input.sessionId ?? null,
    project_id: input.projectId ?? null,
    repo_path: input.repoPath ?? null,
    prompt: input.prompt,
    acceptance_criteria: input.acceptanceCriteria ?? [],
    approval_mode: input.approvalMode ?? "manual",
    status: "created",
    latest_tier: null,
    plan_version: 0,
    created_at: now,
    updated_at: now,
    completed_at: null,
  };
  database
    .prepare(
      `INSERT INTO canon_tasks (id, session_id, project_id, repo_path, prompt,
        acceptance_criteria, approval_mode, status, plan_version, created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      task.id,
      task.session_id,
      task.project_id,
      task.repo_path,
      task.prompt,
      JSON.stringify(task.acceptance_criteria),
      task.approval_mode,
      task.status,
      task.plan_version,
      task.created_at,
      task.updated_at,
      task.completed_at,
    );
  return task;
}

export function getCanonTask(id: string): CanonTask | null {
  ensureCanonicalTables();
  const row = database
    .prepare(`SELECT * FROM canon_tasks WHERE id = ?`)
    .get(id) as Record<string, unknown> | undefined;
  return row ? rowToTask(row) : null;
}

export function listCanonTasks(
  filter: {
    sessionId?: string | null;
    projectId?: string | null;
    status?: CanonTaskStatus | null;
    limit?: number;
  } = {},
): CanonTask[] {
  ensureCanonicalTables();
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter.sessionId) {
    clauses.push("session_id = ?");
    params.push(filter.sessionId);
  }
  if (filter.projectId) {
    clauses.push("project_id = ?");
    params.push(filter.projectId);
  }
  if (filter.status) {
    clauses.push("status = ?");
    params.push(filter.status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
  const rows = database
    .prepare(
      `SELECT canon_tasks.*,
              (SELECT tier FROM canon_verifications v
               WHERE v.task_id = canon_tasks.id ORDER BY v.rowid DESC LIMIT 1) AS latest_tier
       FROM canon_tasks ${where} ORDER BY canon_tasks.rowid DESC LIMIT ?`,
    )
    .all(...params, limit) as Array<Record<string, unknown>>;
  return rows.map(rowToTask);
}

export function listCanonRuns(taskId: string): CanonRun[] {
  ensureCanonicalTables();
  const rows = database
    .prepare(`SELECT * FROM canon_runs WHERE task_id = ? ORDER BY rowid`)
    .all(taskId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    task_id: String(r.task_id),
    subtask_id: (r.subtask_id as string | null) ?? null,
    attempt: Number(r.attempt),
    runtime_id: (r.runtime_id as string | null) ?? null,
    model_id: (r.model_id as string | null) ?? null,
    session_id: (r.session_id as string | null) ?? null,
    worktree_path: (r.worktree_path as string | null) ?? null,
    branch: (r.branch as string | null) ?? null,
    base_commit: (r.base_commit as string | null) ?? null,
    status: r.status as CanonRun["status"],
    error: (r.error as string | null) ?? null,
    usage: r.usage ? JSON.parse(String(r.usage)) : null,
    started_at: Number(r.started_at),
    ended_at: r.ended_at == null ? null : Number(r.ended_at),
  }));
}

export function listCanonTasksBySession(sessionId: string): CanonTask[] {
  ensureCanonicalTables();
  const rows = database
    .prepare(
      `SELECT * FROM canon_tasks WHERE session_id = ? ORDER BY created_at DESC`,
    )
    .all(sessionId) as Array<Record<string, unknown>>;
  return rows.map(rowToTask);
}

/** Moves a task along the validated state machine; throws on illegal hops. */
export function transitionCanonTask(
  id: string,
  to: CanonTaskStatus,
): CanonTask {
  const task = getCanonTask(id);
  if (!task) throw new Error(`Canonical task ${id} not found.`);
  if (!TASK_TRANSITIONS[task.status].includes(to)) {
    throw new Error(
      `Illegal canonical task transition ${task.status} -> ${to}.`,
    );
  }
  const now = Date.now();
  database
    .prepare(
      `UPDATE canon_tasks SET status = ?, updated_at = ?, completed_at = ?
       WHERE id = ?`,
    )
    .run(to, now, TERMINAL.has(to) ? now : task.completed_at, id);
  return { ...task, status: to, updated_at: now };
}

/**
 * Persists a validated plan as the task's subtasks, replacing any previous
 * version (runs/events/verifications/approvals are kept as history; the old
 * subtask rows they referenced are removed with the runs that named them).
 * Throws with all validation errors if the plan is invalid — a bad plan
 * never partially lands.
 */
export function saveCanonPlan(
  taskId: string,
  subtasks: PlanSubtaskInput[],
): { version: number; warnings: string[] } {
  const task = getCanonTask(taskId);
  if (!task) throw new Error(`Canonical task ${taskId} not found.`);
  const { errors, warnings } = validatePlan(subtasks);
  if (errors.length > 0) {
    throw new Error(`Invalid plan: ${errors.join(" ")}`);
  }
  const version = task.plan_version + 1;
  const replace = database.transaction(() => {
    database
      .prepare(`DELETE FROM canon_runs WHERE task_id = ?`)
      .run(taskId);
    database
      .prepare(`DELETE FROM canon_subtasks WHERE task_id = ?`)
      .run(taskId);
    const insert = database.prepare(
      `INSERT INTO canon_subtasks (id, task_id, ord, key, role, title, prompt,
        depends_on, capabilities, files, writer, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    );
    subtasks.forEach((s, i) => {
      insert.run(
        randomUUID(),
        taskId,
        i,
        s.key,
        s.role,
        s.title,
        s.prompt,
        JSON.stringify(s.dependsOn ?? []),
        JSON.stringify(s.capabilities ?? []),
        JSON.stringify(s.files ?? []),
        s.writer ? 1 : 0,
      );
    });
    database
      .prepare(
        `UPDATE canon_tasks SET plan_version = ?, updated_at = ? WHERE id = ?`,
      )
      .run(version, Date.now(), taskId);
  });
  replace();
  return { version, warnings };
}

export function listCanonSubtasks(taskId: string): CanonSubtask[] {
  ensureCanonicalTables();
  const rows = database
    .prepare(
      `SELECT * FROM canon_subtasks WHERE task_id = ? ORDER BY ord`,
    )
    .all(taskId) as Array<Record<string, unknown>>;
  return rows.map(rowToSubtask);
}

export function setCanonSubtaskStatus(
  taskId: string,
  key: string,
  status: CanonSubtaskStatus,
): void {
  ensureCanonicalTables();
  database
    .prepare(
      `UPDATE canon_subtasks SET status = ? WHERE task_id = ? AND key = ?`,
    )
    .run(status, taskId, key);
}

/** Ready-set for the coordinator: pending subtasks with all deps completed. */
export function readyCanonSubtaskKeys(taskId: string): string[] {
  return computeReadyKeys(
    listCanonSubtasks(taskId).map((s) => ({
      key: s.key,
      status: s.status,
      dependsOn: s.depends_on,
    })),
  );
}

export function createCanonRun(
  taskId: string,
  input: {
    subtaskId?: string | null;
    runtimeId?: string | null;
    modelId?: string | null;
    sessionId?: string | null;
    worktreePath?: string | null;
    branch?: string | null;
    baseCommit?: string | null;
  } = {},
): CanonRun {
  ensureCanonicalTables();
  const row = database
    .prepare(
      `SELECT COUNT(*) AS n FROM canon_runs WHERE task_id = ? AND subtask_id IS ?`,
    )
    .get(taskId, input.subtaskId ?? null) as { n: number };
  const run: CanonRun = {
    id: randomUUID(),
    task_id: taskId,
    subtask_id: input.subtaskId ?? null,
    attempt: Number(row.n) + 1,
    runtime_id: input.runtimeId ?? null,
    model_id: input.modelId ?? null,
    session_id: input.sessionId ?? null,
    worktree_path: input.worktreePath ?? null,
    branch: input.branch ?? null,
    base_commit: input.baseCommit ?? null,
    status: "running",
    error: null,
    usage: null,
    started_at: Date.now(),
    ended_at: null,
  };
  database
    .prepare(
      `INSERT INTO canon_runs (id, task_id, subtask_id, attempt, runtime_id, model_id,
        session_id, worktree_path, branch, base_commit, status, error, usage, started_at, ended_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      run.id,
      run.task_id,
      run.subtask_id,
      run.attempt,
      run.runtime_id,
      run.model_id,
      run.session_id,
      run.worktree_path,
      run.branch,
      run.base_commit,
      run.status,
      run.error,
      run.usage,
      run.started_at,
      run.ended_at,
    );
  return run;
}

export function finishCanonRun(
  runId: string,
  outcome: {
    status: "completed" | "failed" | "cancelled";
    error?: string | null;
    usage?: Record<string, unknown> | null;
    sessionId?: string | null;
  },
): void {
  ensureCanonicalTables();
  database
    .prepare(
      `UPDATE canon_runs SET status = ?, error = ?, usage = ?,
        session_id = COALESCE(?, session_id), ended_at = ? WHERE id = ?`,
    )
    .run(
      outcome.status,
      outcome.error ?? null,
      outcome.usage ? JSON.stringify(outcome.usage) : null,
      outcome.sessionId ?? null,
      Date.now(),
      runId,
    );
}

export interface CanonEvent {
  id: number;
  task_id: string;
  subtask_id: string | null;
  run_id: string | null;
  runtime_id: string | null;
  type: string;
  payload: Record<string, unknown>;
  created_at: number;
}

/** Append-only event log; replay is `listCanonEvents` in id order. */
export function appendCanonEvent(
  taskId: string,
  event: {
    subtaskId?: string | null;
    runId?: string | null;
    runtimeId?: string | null;
    type: string;
    payload?: Record<string, unknown>;
  },
): number {
  ensureCanonicalTables();
  const result = database
    .prepare(
      `INSERT INTO canon_events (task_id, subtask_id, run_id, runtime_id, type, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      taskId,
      event.subtaskId ?? null,
      event.runId ?? null,
      event.runtimeId ?? null,
      event.type,
      JSON.stringify(event.payload ?? {}),
      Date.now(),
    );
  return Number(result.lastInsertRowid);
}

export function listCanonEvents(
  taskId: string,
  afterId = 0,
): CanonEvent[] {
  ensureCanonicalTables();
  const rows = database
    .prepare(
      `SELECT * FROM canon_events WHERE task_id = ? AND id > ? ORDER BY id`,
    )
    .all(taskId, afterId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    task_id: String(r.task_id),
    subtask_id: (r.subtask_id as string | null) ?? null,
    run_id: (r.run_id as string | null) ?? null,
    runtime_id: (r.runtime_id as string | null) ?? null,
    type: String(r.type),
    payload: JSON.parse(String(r.payload ?? "{}")),
    created_at: Number(r.created_at),
  }));
}

/** Records a verification and its derived tier; returns the stored row. */
export function recordCanonVerification(
  taskId: string,
  verdict: {
    mechanical: MechanicalVerdict;
    judge: JudgeVerdict;
    human: HumanVerdict;
  },
): CanonVerification {
  ensureCanonicalTables();
  const tier = deriveTier({
    mechanical: verdict.mechanical.state,
    judge: verdict.judge.state,
    human: verdict.human.state,
  });
  const row: CanonVerification = {
    id: randomUUID(),
    task_id: taskId,
    mechanical: verdict.mechanical,
    judge: verdict.judge,
    human: verdict.human,
    tier,
    created_at: Date.now(),
  };
  database
    .prepare(
      `INSERT INTO canon_verifications (id, task_id, mechanical, judge, human, tier, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id,
      row.task_id,
      JSON.stringify(row.mechanical),
      JSON.stringify(row.judge),
      JSON.stringify(row.human),
      row.tier,
      row.created_at,
    );
  return row;
}

export function listCanonVerifications(taskId: string): CanonVerification[] {
  ensureCanonicalTables();
  const rows = database
    .prepare(
      `SELECT * FROM canon_verifications WHERE task_id = ? ORDER BY rowid`,
    )
    .all(taskId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    task_id: String(r.task_id),
    mechanical: JSON.parse(String(r.mechanical)),
    judge: JSON.parse(String(r.judge)),
    human: JSON.parse(String(r.human)),
    tier: r.tier as VerdictTier,
    created_at: Number(r.created_at),
  }));
}

/**
 * Opens an approval. In auto-approve mode internal gates are decided
 * immediately (state approved, actor "auto-approve"); external gates and
 * manual mode wait as pending for a human decision.
 */
export function createCanonApproval(
  taskId: string,
  input: {
    subtaskId?: string | null;
    gate: GateKind;
    mode: ApprovalMode;
    detail?: string | null;
  },
): CanonApproval {
  ensureCanonicalTables();
  const auto = canAutoProceed(input.mode, input.gate);
  const now = Date.now();
  const approval: CanonApproval = {
    id: randomUUID(),
    task_id: taskId,
    subtask_id: input.subtaskId ?? null,
    gate: input.gate,
    mode: input.mode,
    state: auto ? "approved" : "pending",
    actor: auto ? "auto-approve" : null,
    detail: input.detail ?? null,
    created_at: now,
    decided_at: auto ? now : null,
  };
  database
    .prepare(
      `INSERT INTO canon_approvals (id, task_id, subtask_id, gate, mode, state, actor, detail, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      approval.id,
      approval.task_id,
      approval.subtask_id,
      approval.gate,
      approval.mode,
      approval.state,
      approval.actor,
      approval.detail,
      approval.created_at,
      approval.decided_at,
    );
  return approval;
}

export function decideCanonApproval(
  approvalId: string,
  decision: "approved" | "rejected" | "expired" | "cancelled",
  actor: string,
): void {
  ensureCanonicalTables();
  database
    .prepare(
      `UPDATE canon_approvals SET state = ?, actor = ?, decided_at = ?
       WHERE id = ? AND state = 'pending'`,
    )
    .run(decision, actor, Date.now(), approvalId);
}

/**
 * Applies a human verdict on top of the latest verification: mechanical and
 * judge layers carry over, the tier is re-derived, and the new row is
 * appended as history (never rewritten). This is the transition from
 * Reviewed to Verified when the human accepts — or to Failed on rejection.
 * Returns null when the task has no verification yet.
 */
export function applyHumanVerdict(
  taskId: string,
  human: HumanVerdict,
): CanonVerification | null {
  const existing = listCanonVerifications(taskId);
  const latest = existing[existing.length - 1];
  if (!latest) return null;
  return recordCanonVerification(taskId, {
    mechanical: latest.mechanical,
    judge: latest.judge,
    human,
  });
}

export function listCanonApprovals(taskId: string): CanonApproval[] {
  ensureCanonicalTables();
  const rows = database
    .prepare(
      `SELECT * FROM canon_approvals WHERE task_id = ? ORDER BY rowid`,
    )
    .all(taskId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    task_id: String(r.task_id),
    subtask_id: (r.subtask_id as string | null) ?? null,
    gate: r.gate as GateKind,
    mode: r.mode as ApprovalMode,
    state: r.state as CanonApproval["state"],
    actor: (r.actor as string | null) ?? null,
    detail: (r.detail as string | null) ?? null,
    created_at: Number(r.created_at),
    decided_at: r.decided_at == null ? null : Number(r.decided_at),
  }));
}
