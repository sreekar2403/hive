import { describe, it, expect } from "vitest";
import {
  createWorkflowRun,
  recordWorkflowStep,
  updateWorkflowStep,
  updateWorkflowRun,
  getWorkflowRun,
  listWorkflowRuns,
  markInterruptedRuns,
} from "./workflowRuns";

describe("workflow run persistence", () => {
  it("round-trips a run with steps", () => {
    const run = createWorkflowRun({
      workflowId: "w1",
      projectId: "p1",
      trigger: "manual",
      input: "hi",
    });
    expect(run.status).toBe("queued");
    const step = recordWorkflowStep({
      runId: run.id,
      nodeId: "n1",
      nodeType: "agentTask",
    });
    expect(step.status).toBe("pending");
    updateWorkflowStep(step.id, {
      status: "success",
      output: "done",
      finishedAt: Date.now(),
    });
    updateWorkflowRun(run.id, {
      status: "success",
      output: "all done",
      finishedAt: Date.now(),
    });
    const full = getWorkflowRun(run.id);
    expect(full?.steps).toHaveLength(1);
    expect(full?.steps[0].output).toBe("done");
    expect(listWorkflowRuns("w1").map((r) => r.id)).toContain(run.id);
  });

  it("marks only mid-step runs failed on boot — waiting approvals stay resumable", () => {
    const midStep = createWorkflowRun({
      workflowId: "w1",
      projectId: null,
      trigger: "schedule",
    });
    updateWorkflowRun(midStep.id, { status: "running" });
    const waiting = createWorkflowRun({
      workflowId: "w1",
      projectId: null,
      trigger: "manual",
    });
    updateWorkflowRun(waiting.id, { status: "waiting_approval" });

    markInterruptedRuns();

    expect(getWorkflowRun(midStep.id)?.status).toBe("failed");
    expect(getWorkflowRun(midStep.id)?.error).toMatch(/restarted/i);
    // The approval was open when the process died — the run must keep that
    // state so boot can re-open the wait instead of burying it as failed.
    expect(getWorkflowRun(waiting.id)?.status).toBe("waiting_approval");
  });

  it("keeps one step row per node when a step is re-entered", () => {
    const run = createWorkflowRun({
      workflowId: "w2",
      projectId: null,
      trigger: "manual",
    });
    const first = recordWorkflowStep({
      runId: run.id,
      nodeId: "n1",
      nodeType: "approval",
    });
    updateWorkflowStep(first.id, { status: "waiting_approval" });

    // A resumed run walks back into the same node; the history must not
    // gain a duplicate row for it.
    const again = recordWorkflowStep({
      runId: run.id,
      nodeId: "n1",
      nodeType: "approval",
    });
    expect(again.id).toBe(first.id);
    expect(getWorkflowRun(run.id)?.steps).toHaveLength(1);
  });
});
