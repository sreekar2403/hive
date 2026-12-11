import { Router, Request, Response } from "express";
import {
  applyHumanVerdict,
  decideCanonApproval,
  getCanonTask,
  listCanonApprovals,
  listCanonEvents,
  listCanonRuns,
  listCanonSubtasks,
  listCanonTasks,
  listCanonVerifications,
  transitionCanonTask,
  type CanonTaskStatus,
} from "../db/canonicalTasks";

/**
 * Read/decide surface for the canonical task core (HIVE_V2_PLAN.md §8):
 * list and inspect canonical tasks (plan, subtasks, runs, events,
 * verifications, approvals), and record the human verdict that completes
 * the Verified tier. Execution still flows through the orchestrator; these
 * endpoints never spawn agents.
 */
const router: Router = Router();

function parseLimit(raw: unknown): number {
  const n = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(n) ? n : 50;
}

// GET /api/v1/canonical/tasks?sessionId=&projectId=&status=&limit=
router.get("/tasks", (req: Request, res: Response) => {
  const sessionId =
    typeof req.query.sessionId === "string" ? req.query.sessionId : null;
  const projectId =
    typeof req.query.projectId === "string" ? req.query.projectId : null;
  const status =
    typeof req.query.status === "string"
      ? (req.query.status as CanonTaskStatus)
      : null;
  res.json({
    tasks: listCanonTasks({
      sessionId,
      projectId,
      status,
      limit: parseLimit(req.query.limit),
    }),
  });
});

// GET /api/v1/canonical/tasks/:id?afterEvent=<id>
router.get("/tasks/:id", (req: Request, res: Response) => {
  const task = getCanonTask(req.params.id);
  if (!task) {
    return res.status(404).json({ error: "Canonical task not found" });
  }
  const after = Number.parseInt(String(req.query.afterEvent ?? "0"), 10);
  res.json({
    task,
    subtasks: listCanonSubtasks(task.id),
    runs: listCanonRuns(task.id),
    verifications: listCanonVerifications(task.id),
    approvals: listCanonApprovals(task.id),
    events: listCanonEvents(task.id, Number.isFinite(after) ? after : 0),
  });
});

// POST /api/v1/canonical/tasks/:id/human-verdict {state, actor?}
// The human layer of the verification tier (plan D10): accepting promotes
// review_required -> approved; rejecting moves it to failed. Also decides
// the pending diff-acceptance approval so the two records never disagree.
router.post("/tasks/:id/human-verdict", (req: Request, res: Response) => {
  const task = getCanonTask(req.params.id);
  if (!task) {
    return res.status(404).json({ error: "Canonical task not found" });
  }
  const body = (req.body ?? {}) as { state?: unknown; actor?: unknown };
  if (body.state !== "accepted" && body.state !== "rejected") {
    return res
      .status(400)
      .json({ error: 'Expected { state: "accepted" | "rejected" }' });
  }
  const actor =
    typeof body.actor === "string" && body.actor.trim()
      ? body.actor
      : "human";

  const verification = applyHumanVerdict(task.id, {
    state: body.state,
    actor,
  });
  if (!verification) {
    return res
      .status(409)
      .json({ error: "No verification exists yet to apply a verdict to." });
  }

  const pending = [...listCanonApprovals(task.id)]
    .reverse()
    .find((a) => a.gate === "diff-acceptance" && a.state === "pending");
  if (pending) {
    decideCanonApproval(
      pending.id,
      body.state === "accepted" ? "approved" : "rejected",
      actor,
    );
  }

  try {
    transitionCanonTask(
      task.id,
      body.state === "accepted" ? "approved" : "failed",
    );
  } catch {
    // A task not currently in review_required keeps its state; the verdict
    // above is still recorded as history.
  }

  res.json({
    verification,
    task: getCanonTask(task.id),
    approvals: listCanonApprovals(task.id),
  });
});

export default router;
