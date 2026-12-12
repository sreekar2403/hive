import Database from "better-sqlite3";
import * as fs from "fs";
import { databaseFile } from "../dataPaths";

let db: Database.Database | null = null;

export function initDb(): Database.Database {
  if (db) return db;

  const file = databaseFile();
  db = new Database(file, { readonly: false });

  // Restrictive file permissions on the SQLite DB so any other local user
  // cannot read prompts, messages, or trace data at rest. Best-effort on
  // Windows (0600 maps to owner read/write there).
  if (file !== ":memory:") {
    try {
      fs.chmodSync(file, 0o600);
    } catch {
      // Best-effort; permissions still default to a reasonable umask.
    }
    // WAL is a file-level mode; an in-memory database has no file to journal.
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      nodes TEXT DEFAULT '[]',
      edges TEXT DEFAULT '[]',
      created_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
      updated_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cron_expression TEXT,
      calendar_date TEXT,
      workflow_id TEXT,
      status TEXT DEFAULT 'active',
      created_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
      updated_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
    )
  `);

  // One row per time a schedule actually fired, so the Schedule screen can
  // show real run history instead of inventing it client-side.
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedule_runs (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      duration_ms INTEGER
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_schedule_runs_schedule_id ON schedule_runs(schedule_id)`,
  );

  // Workflow run persistence
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      project_id TEXT,
      trigger TEXT NOT NULL,
      schedule_id TEXT,
      input TEXT DEFAULT '',
      output TEXT DEFAULT '',
      error TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      started_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
      finished_at INTEGER
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_run_steps (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      node_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      output TEXT DEFAULT '',
      error TEXT DEFAULT '',
      started_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
      finished_at INTEGER
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_run_steps_run_id ON workflow_run_steps(run_id)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow_id ON workflow_runs(workflow_id)`,
  );

  // A project is a git working tree Hive operates on. Everything else in
  // the app (tasks, diffs, logs, schedules) is scoped to one of these.
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      path TEXT NOT NULL,
      color TEXT,
      created_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
      updated_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
    )
  `);

  // Budget spend events: cumulative token/cost spend per project per UTC day,
  // used by BudgetManager to enforce spend ceilings before runs are admitted.
  db.exec(`
    CREATE TABLE IF NOT EXISTS spend_events (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      date TEXT NOT NULL,
      tokens INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      task_id TEXT,
      at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_spend_events_project_date ON spend_events(project_id, date)`,
  );

  // Permission audit log: durable record of every approve/deny/timeout
  // decision for destructive commands. Each row captures the request context
  // and decision, so the Permissions page can query history.
  db.exec(`
    CREATE TABLE IF NOT EXISTS permission_events (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      action TEXT NOT NULL,
      command TEXT,
      decision TEXT NOT NULL,
      reason TEXT,
      timestamp INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000),
      decided_by TEXT
    )
  `);

  addColumnIfMissing(db, "schedules", "project_id", "TEXT");
  addColumnIfMissing(db, "schedules", "color", "TEXT");
  addColumnIfMissing(db, "workflows", "project_id", "TEXT");
  // Published-as-chat-agent state (workflow studio): a workflow the user
  // publishes becomes invokable from Chat like a tool. `manifest` is the
  // JSON input/output contract; `published_version` pins the snapshot in
  // workflow_versions that chat runs execute, so later builder edits stay
  // drafts until re-published.
  addColumnIfMissing(db, "workflows", "description", "TEXT");
  addColumnIfMissing(db, "workflows", "tool_enabled", "INTEGER DEFAULT 0");
  addColumnIfMissing(db, "workflows", "manifest", "TEXT");
  addColumnIfMissing(db, "workflows", "published_version", "INTEGER");
  // Chat-invoked runs carry the conversation they belong to, and steps
  // carry structured artifacts (files an agent step changed) alongside
  // the raw output text.
  addColumnIfMissing(db, "workflow_runs", "session_id", "TEXT");
  addColumnIfMissing(db, "workflow_run_steps", "artifacts", "TEXT");

  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_versions (
      id TEXT PRIMARY KEY,
      workflow_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      nodes TEXT DEFAULT '[]',
      edges TEXT DEFAULT '[]',
      manifest TEXT,
      created_at INTEGER DEFAULT (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workflow_versions_workflow_id ON workflow_versions(workflow_id)`,
  );

  return db;
}

/**
 * Lightweight forward-migration helper. SQLite has no `ADD COLUMN IF NOT
 * EXISTS`, and this database predates several columns, so existing
 * installs need them added in place rather than via a table rebuild.
 */
function addColumnIfMissing(
  database: Database.Database,
  table: string,
  column: string,
  type: string,
): void {
  const columns = database
    .prepare(`PRAGMA table_info(${table})`)
    .all() as Array<{ name: string }>;
  if (columns.some((c) => c.name === column)) return;
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export function getDb(): Database.Database {
  return db ?? initDb();
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export default { initDb, getDb, closeDb };
