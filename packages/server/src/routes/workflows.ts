import { Router, Request, Response } from "express";
import { randomUUID } from "crypto";
import { getDb } from "../db/database";
import { GenerateError, generateWorkflowGraph } from "../workflows/generate";
import {
  WorkflowRunError,
  approveStep,
  cancelRun,
  denyStep,
  destructivePatternsFromConfig,
  launchWorkflowRun,
} from "../workflows/executor";
import { getWorkflowRun, listWorkflowRuns } from "../db/workflowRuns";
import { appendMessage, ensureSession } from "../chatSessions";

const router: Router = Router();

// NOTE: registered before "/:id" — Express matches in order and "generate"
// would otherwise be read as a workflow id.
router.post("/generate", async (req: Request, res: Response) => {
  const { description, harness, model, maxNodes } = req.body ?? {};
  try {
    const graph = await generateWorkflowGraph({
      description: typeof description === "string" ? description : "",
      harness: typeof harness === "string" ? harness : undefined,
      model: typeof model === "string" ? model : undefined,
      maxNodes: typeof maxNodes === "number" ? maxNodes : undefined,
    });
    res.json(graph);
  } catch (err) {
    if (err instanceof GenerateError) {
      return res.status(err.status).json({ error: err.message });
    }
    res.status(500).json({ error: "Workflow generation failed" });
  }
});

// Shared by the manual-run route and the cron path (see cronRunner): both
// must gate destructive commands on the configured patterns. Fails closed.
function runDeps(): { destructivePatterns: string[] } {
  return { destructivePatterns: destructivePatternsFromConfig() };
}

function runError(res: Response, err: unknown): void {
  if (err instanceof WorkflowRunError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  res.status(500).json({
    error: err instanceof Error ? err.message : "Workflow run failed",
  });
}

/** The published-agent manifest contract, validated at publish time. */
export interface WorkflowAgentInput {
  name: string;
  label: string;
  type: "text" | "textarea" | "number" | "boolean" | "select";
  required?: boolean;
  default?: string;
  options?: string[];
}
export interface WorkflowAgentManifest {
  inputs: WorkflowAgentInput[];
  /** answer = the run's output IS the chat reply; context = feed the next turn. */
  outputMode: "answer" | "context";
}

const AGENT_INPUT_TYPES = new Set([
  "text",
  "textarea",
  "number",
  "boolean",
  "select",
]);

export function parseAgentManifest(
  raw: unknown,
): { manifest: WorkflowAgentManifest } | { error: string } {
  const body = (raw ?? {}) as { inputs?: unknown; outputMode?: unknown };
  const outputMode = body.outputMode === "context" ? "context" : "answer";
  const rawInputs = Array.isArray(body.inputs) ? body.inputs : [];
  if (rawInputs.length > 8)
    return { error: "An agent may declare at most 8 inputs." };
  const inputs: WorkflowAgentInput[] = [];
  const seen = new Set<string>();
  for (const entry of rawInputs) {
    const rec = (entry ?? {}) as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!/^[A-Za-z][\w-]*$/.test(name)) {
      return {
        error: `Invalid input name "${name}" — use letters, digits, "-" or "_".`,
      };
    }
    if (seen.has(name)) return { error: `Duplicate input name "${name}".` };
    seen.add(name);
    const type = (
      typeof rec.type === "string" && AGENT_INPUT_TYPES.has(rec.type)
        ? rec.type
        : "text"
    ) as WorkflowAgentInput["type"];
    const options = Array.isArray(rec.options)
      ? rec.options
          .filter((o): o is string => typeof o === "string")
          .slice(0, 20)
      : undefined;
    if (type === "select" && !options?.length) {
      return { error: `Select input "${name}" needs at least one option.` };
    }
    inputs.push({
      name,
      label:
        typeof rec.label === "string" && rec.label.trim()
          ? rec.label.trim()
          : name,
      type,
      ...(rec.required === true ? { required: true } : {}),
      ...(typeof rec.default === "string" ? { default: rec.default } : {}),
      ...(options?.length ? { options } : {}),
    });
  }
  if (inputs.length === 0) {
    inputs.push({
      name: "request",
      label: "Request",
      type: "textarea",
      required: true,
    });
  }
  return { manifest: { inputs, outputMode } };
}

function parseStoredManifest(raw: unknown): WorkflowAgentManifest {
  try {
    const parsed = typeof raw === "string" && raw ? JSON.parse(raw) : {};
    const checked = parseAgentManifest(parsed);
    return "manifest" in checked
      ? checked.manifest
      : { inputs: [], outputMode: "answer" };
  } catch {
    return { inputs: [], outputMode: "answer" };
  }
}

// POST /api/workflows/:id/run — claims a run and returns it at once; the
// graph runs detached. 202 carries a live run, never a finished one.
// With a sessionId the run is a chat-agent invocation: trigger "chat",
// the user's turn lands in the transcript, and a published workflow runs
// its pinned published snapshot rather than the builder's live draft.
router.post("/:id/run", (req: Request, res: Response) => {
  const db = getDb();
  const workflow = db
    .prepare("SELECT * FROM workflows WHERE id = ?")
    .get(req.params.id) as
    | {
        project_id?: string | null;
        tool_enabled?: number | null;
        published_version?: number | null;
      }
    | undefined;
  if (!workflow) return res.status(404).json({ error: "Workflow not found." });
  const input = typeof req.body?.input === "string" ? req.body.input : "";
  const sessionId =
    typeof req.body?.sessionId === "string" && req.body.sessionId
      ? req.body.sessionId
      : null;
  try {
    let graph: { nodes: never[]; edges: never[] } | undefined;
    if (sessionId && workflow.tool_enabled && workflow.published_version) {
      const snap = db
        .prepare(
          "SELECT nodes, edges FROM workflow_versions WHERE workflow_id = ? AND version = ?",
        )
        .get(req.params.id, workflow.published_version) as
        { nodes: string; edges: string } | undefined;
      if (snap) {
        graph = {
          nodes: JSON.parse(snap.nodes || "[]"),
          edges: JSON.parse(snap.edges || "[]"),
        };
      }
    }
    if (sessionId) {
      ensureSession(sessionId, workflow.project_id ?? null);
      if (input.trim()) {
        appendMessage(sessionId, { role: "user", content: input });
      }
    }
    const runId = launchWorkflowRun(
      {
        workflowId: req.params.id,
        trigger: sessionId ? "chat" : "manual",
        projectId: workflow.project_id ?? null,
        input,
        ...(sessionId ? { sessionId } : {}),
        ...(graph ? { graph } : {}),
      },
      runDeps(),
    );
    res.status(202).json({ run: getWorkflowRun(runId) });
  } catch (err) {
    runError(res, err);
  }
});

// POST /api/workflows/:id/publish — snapshot the current graph as the
// version Chat executes, and mark the workflow invokable as an agent.
router.post("/:id/publish", (req: Request, res: Response) => {
  const db = getDb();
  const workflow = db
    .prepare("SELECT * FROM workflows WHERE id = ?")
    .get(req.params.id) as { description?: string | null } | undefined;
  if (!workflow) return res.status(404).json({ error: "Workflow not found." });
  const checked = parseAgentManifest(req.body?.manifest);
  if ("error" in checked) {
    return res.status(400).json({ error: checked.error });
  }
  const description =
    typeof req.body?.description === "string" && req.body.description.trim()
      ? req.body.description.trim().slice(0, 1000)
      : (workflow.description ?? "");
  const row = db
    .prepare("SELECT nodes, edges FROM workflows WHERE id = ?")
    .get(req.params.id) as { nodes: string; edges: string };
  const maxRow = db
    .prepare(
      "SELECT COALESCE(MAX(version), 0) AS v FROM workflow_versions WHERE workflow_id = ?",
    )
    .get(req.params.id) as { v: number };
  const version = (maxRow.v ?? 0) + 1;
  const manifestJson = JSON.stringify(checked.manifest);
  db.prepare(
    "INSERT INTO workflow_versions (id, workflow_id, version, nodes, edges, manifest, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    randomUUID(),
    req.params.id,
    version,
    row.nodes,
    row.edges,
    manifestJson,
    Date.now(),
  );
  db.prepare(
    "UPDATE workflows SET tool_enabled = 1, description = ?, manifest = ?, published_version = ?, updated_at = ? WHERE id = ?",
  ).run(description, manifestJson, version, Date.now(), req.params.id);
  res.json({
    ok: true,
    version,
    publishedVersion: version,
    description,
    manifest: checked.manifest,
  });
});

// POST /api/workflows/:id/unpublish — withdraw the chat agent. Existing
// runs and version snapshots are history and stay put.
router.post("/:id/unpublish", (req: Request, res: Response) => {
  const db = getDb();
  const workflow = db
    .prepare("SELECT id FROM workflows WHERE id = ?")
    .get(req.params.id) as { id: string } | undefined;
  if (!workflow) return res.status(404).json({ error: "Workflow not found." });
  db.prepare("UPDATE workflows SET tool_enabled = 0 WHERE id = ?").run(
    req.params.id,
  );
  res.json({ ok: true });
});

// GET /api/workflows/:id/versions — published snapshot metadata, newest first.
router.get("/:id/versions", (req: Request, res: Response) => {
  const db = getDb();
  const versions = db
    .prepare(
      "SELECT id, version, created_at FROM workflow_versions WHERE workflow_id = ? ORDER BY version DESC",
    )
    .all(req.params.id) as Array<{
    id: string;
    version: number;
    created_at: number;
  }>;
  res.json({ versions });
});

// GET /api/workflows/:id/runs — run history, newest first.
router.get("/:id/runs", (req: Request, res: Response) => {
  const limit =
    typeof req.query.limit === "string" ? Number(req.query.limit) || 20 : 20;
  res.json({
    runs: listWorkflowRuns(req.params.id, Math.min(100, Math.max(1, limit))),
  });
});

// GET /api/workflows/runs/:runId — run detail with steps.
router.get("/runs/:runId", (req: Request, res: Response) => {
  const run = getWorkflowRun(req.params.runId);
  if (!run) return res.status(404).json({ error: "Run not found." });
  res.json({ run, steps: run.steps });
});

// POST /api/workflows/runs/:runId/steps/:nodeId/approve|deny
router.post(
  "/runs/:runId/steps/:nodeId/approve",
  async (req: Request, res: Response) => {
    try {
      const note =
        typeof req.body?.note === "string" ? req.body.note : undefined;
      await approveStep(req.params.runId, req.params.nodeId, note);
      res.json({ ok: true });
    } catch (err) {
      runError(res, err);
    }
  },
);

router.post(
  "/runs/:runId/steps/:nodeId/deny",
  async (req: Request, res: Response) => {
    try {
      const note =
        typeof req.body?.note === "string" ? req.body.note : undefined;
      await denyStep(req.params.runId, req.params.nodeId, note);
      res.json({ ok: true });
    } catch (err) {
      runError(res, err);
    }
  },
);

// POST /api/workflows/runs/:runId/cancel
router.post("/runs/:runId/cancel", async (req: Request, res: Response) => {
  try {
    await cancelRun(req.params.runId);
    res.json({ ok: true });
  } catch (err) {
    runError(res, err);
  }
});

function projectExists(id: string): boolean {
  return !!getDb().prepare("SELECT id FROM projects WHERE id = ?").get(id);
}

function parseProjectId(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

router.get("/", (req: Request, res: Response) => {
  const db = getDb();
  const projectId =
    typeof req.query.projectId === "string" && req.query.projectId
      ? req.query.projectId
      : null;
  const total = (
    projectId
      ? (db
          .prepare(
            "SELECT COUNT(*) as total FROM workflows WHERE project_id = ?",
          )
          .get(projectId) as { total: number })
      : (db.prepare("SELECT COUNT(*) as total FROM workflows").get() as {
          total: number;
        })
  ).total;
  const workflows = (
    projectId
      ? db
          .prepare(
            "SELECT * FROM workflows WHERE project_id = ? ORDER BY created_at DESC",
          )
          .all(projectId)
      : db.prepare("SELECT * FROM workflows ORDER BY created_at DESC").all()
  ) as any[];
  res.json({
    workflows: workflows.map((w: any) => ({
      ...w,
      projectId: w.project_id ?? null,
      nodes: JSON.parse(w.nodes || "[]"),
      edges: JSON.parse(w.edges || "[]"),
    })),
    total,
  });
});

// GET /api/workflows/approvals — every run waiting on a human, across
// all workflows. The one list the UI needs for "needs you" badges: a
// pending approval that only exists on one builder page is an approval
// nobody finds. Registered before "/:id" for the same reason /generate is.
router.get("/approvals", (_req: Request, res: Response) => {
  const rows = getDb()
    .prepare(
      `SELECT r.id AS run_id, r.workflow_id, s.node_id, s.output AS instructions,
              s.started_at AS waited_since, w.name AS workflow_name
       FROM workflow_runs r
       JOIN workflows w ON w.id = r.workflow_id
       JOIN workflow_run_steps s ON s.run_id = r.id AND s.status = 'waiting_approval'
       WHERE r.status = 'waiting_approval'
          OR (r.status = 'failed' AND r.error LIKE '%server restarted%')
       ORDER BY s.started_at ASC`,
    )
    .all() as Array<{
    run_id: string;
    workflow_id: string;
    node_id: string;
    instructions: string;
    waited_since: number;
    workflow_name: string;
  }>;
  res.json(
    rows.map((r) => ({
      id: `wf:${r.run_id}:${r.node_id}`,
      kind: "workflow",
      runId: r.run_id,
      nodeId: r.node_id,
      workflowId: r.workflow_id,
      workflowName: r.workflow_name,
      action: "workflow approval",
      description: `Workflow "${r.workflow_name}" is waiting at ${r.node_id}`,
      command: r.instructions || undefined,
      timestamp: r.waited_since,
    })),
  );
});

// GET /api/workflows/agents — published workflows invokable from Chat,
// scoped to a project (projectless workflows are available everywhere).
// Registered before "/:id" for the same reason /approvals is.
router.get("/agents", (req: Request, res: Response) => {
  const projectId =
    typeof req.query.projectId === "string" && req.query.projectId
      ? req.query.projectId
      : null;
  const db = getDb();
  const rows = (
    projectId
      ? db
          .prepare(
            "SELECT w.*, p.name AS project_name FROM workflows w LEFT JOIN projects p ON p.id = w.project_id WHERE w.tool_enabled = 1 AND (w.project_id = ? OR w.project_id IS NULL) ORDER BY w.updated_at DESC",
          )
          .all(projectId)
      : db
          .prepare(
            "SELECT w.*, p.name AS project_name FROM workflows w LEFT JOIN projects p ON p.id = w.project_id WHERE w.tool_enabled = 1 ORDER BY w.updated_at DESC",
          )
          .all()
  ) as any[];
  res.json({
    agents: rows.map((w: any) => ({
      id: w.id,
      name: w.name,
      description: w.description ?? "",
      projectId: w.project_id ?? null,
      projectName: w.project_name ?? null,
      manifest: parseStoredManifest(w.manifest),
      publishedVersion: w.published_version ?? null,
      updatedAt: w.updated_at,
    })),
  });
});

router.get("/:id", (req: Request, res: Response) => {
  const db = getDb();
  const workflow = db
    .prepare("SELECT * FROM workflows WHERE id = ?")
    .get(req.params.id) as any;
  if (!workflow) return res.status(404).json({ error: "Not found" });
  res.json({
    ...workflow,
    projectId: workflow.project_id ?? null,
    nodes: JSON.parse(workflow.nodes || "[]"),
    edges: JSON.parse(workflow.edges || "[]"),
  });
});

router.post("/", (req: Request, res: Response) => {
  const { name, nodes = [], edges = [], projectId } = req.body;
  if (!name) return res.status(400).json({ error: "Name is required" });
  const projectIdVal = parseProjectId(projectId);
  if (projectIdVal && !projectExists(projectIdVal)) {
    return res.status(400).json({ error: "Unknown projectId." });
  }
  const db = getDb();
  const id = randomUUID();
  const now = Date.now();
  db.prepare(
    "INSERT INTO workflows (id, name, nodes, edges, project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    name,
    JSON.stringify(nodes),
    JSON.stringify(edges),
    projectIdVal,
    now,
    now,
  );
  res.status(201).json({
    id,
    name,
    nodes,
    edges,
    project_id: projectIdVal,
    projectId: projectIdVal,
    created_at: now,
    updated_at: now,
  });
});

router.put("/:id", (req: Request, res: Response) => {
  const { name, nodes, edges, projectId } = req.body;
  const db = getDb();
  const existing = db
    .prepare("SELECT * FROM workflows WHERE id = ?")
    .get(req.params.id) as any;
  if (!existing) return res.status(404).json({ error: "Not found" });
  const updatedName = name ?? existing.name;
  const updatedNodes = nodes ?? JSON.parse(existing.nodes || "[]");
  // Data-safety guard: a non-empty graph must never be overwritten with an
  // empty one by accident (a builder autosave racing hydration wiped the
  // YT Daily sample graph to [] once). Clearing a canvas on purpose sends
  // { allowEmpty: true }.
  if (
    Array.isArray(updatedNodes) &&
    updatedNodes.length === 0 &&
    !req.body?.allowEmpty
  ) {
    try {
      const existingCount = (JSON.parse(existing.nodes || "[]") as unknown[])
        .length;
      if (existingCount > 0) {
        return res.status(400).json({
          error:
            "Refusing to overwrite a non-empty workflow with an empty graph. " +
            "Send allowEmpty: true to clear it on purpose.",
        });
      }
    } catch {
      // Unparseable stored graph — fall through and let the update land.
    }
  }
  const updatedEdges = edges ?? JSON.parse(existing.edges || "[]");
  let updatedProjectId = existing.project_id ?? null;
  if (projectId !== undefined) {
    const p = parseProjectId(projectId);
    if (p && !projectExists(p)) {
      return res.status(400).json({ error: "Unknown projectId." });
    }
    updatedProjectId = p;
  }
  const now = Date.now();
  db.prepare(
    "UPDATE workflows SET name = ?, nodes = ?, edges = ?, project_id = ?, updated_at = ? WHERE id = ?",
  ).run(
    updatedName,
    JSON.stringify(updatedNodes),
    JSON.stringify(updatedEdges),
    updatedProjectId,
    now,
    req.params.id,
  );
  res.json({
    id: req.params.id,
    name: updatedName,
    nodes: updatedNodes,
    edges: updatedEdges,
    project_id: updatedProjectId,
    projectId: updatedProjectId,
    created_at: existing.created_at,
    updated_at: now,
  });
});

router.delete("/:id", (req: Request, res: Response) => {
  const db = getDb();
  const result = db
    .prepare("DELETE FROM workflows WHERE id = ?")
    .run(req.params.id);
  if ((result as any).changes === 0)
    return res.status(404).json({ error: "Not found" });
  res.status(204).end();
});

export default router;
