import { describe, expect, it } from "vitest";
import {
  formatDuration,
  issuesByNode,
  runtimeByNode,
  summarizeNode,
  withRunOverlay,
} from "./nodeSummary";
import { sanitizeNodes } from "./api";
import type { HiveNode } from "./types";
import type { ValidationIssue } from "./validate";

function node(type: HiveNode["type"], data: Record<string, unknown>): HiveNode {
  return {
    id: "n1",
    type,
    position: { x: 0, y: 0 },
    data: { label: "N", ...data },
  } as HiveNode;
}

describe("summarizeNode", () => {
  it("shows the agent configuration that identifies the step", () => {
    const s = summarizeNode(
      node("agentTask", {
        harness: "opencode",
        model: "opencode/mimo-v2.6-flash-free",
        prompt: "Summarize {{topic}}",
        retries: 2,
        timeoutSec: 600,
      }),
    );
    expect(s.rows).toEqual([
      { label: "Harness", value: "opencode", mono: false },
      { label: "Model", value: "opencode/mimo-v2.6-flash-free", mono: false },
      { label: "Prompt", value: "Summarize {{topic}}", mono: false },
      { label: "Retries", value: "2", mono: false },
      { label: "Timeout", value: "600s", mono: false },
    ]);
    expect(s.inputs).toEqual(["input"]);
    expect(s.outputs).toEqual(["output"]);
    expect(s.variables).toEqual(["topic"]);
  });

  it("shows trigger kind and its schedule detail", () => {
    const s = summarizeNode(
      node("trigger", { triggerKind: "cron", cron: "0 9 * * *" }),
    );
    expect(s.rows).toContainEqual({
      label: "Schedule",
      value: "0 9 * * *",
      mono: true,
    });
    expect(s.inputs).toEqual([]);
    expect(s.outputs).toEqual(["run input"]);
  });

  it("labels gate branches as its outputs", () => {
    const s = summarizeNode(node("gate", { condition: "ok" }));
    expect(s.outputs).toEqual(["true", "false"]);
  });

  it("shows who approves and what they check", () => {
    const s = summarizeNode(
      node("approval", { approver: "Sreekar", instructions: "Watch it" }),
    );
    expect(s.rows).toContainEqual({
      label: "Approver",
      value: "Sreekar",
      mono: false,
    });
    expect(s.outputs).toEqual(["approved"]);
  });

  it("names the variable a setVariable node produces", () => {
    const s = summarizeNode(
      node("setVariable", { name: "topic", value: "{{lastOutput}}" }),
    );
    expect(s.outputs).toEqual(["$topic"]);
    expect(s.variables).toEqual(["lastOutput"]);
  });
});

describe("runtime overlay", () => {
  it("maps step statuses and durations onto nodes", () => {
    const byNode = runtimeByNode([
      {
        id: "s1",
        run_id: "r1",
        node_id: "n1",
        node_type: "approval",
        status: "waiting_approval",
        output: "Watch today",
        error: "",
        started_at: 1000,
        finished_at: null,
      },
    ]);
    expect(byNode.n1.status).toBe("waiting");
    expect(byNode.n1.stepStatus).toBe("waiting_approval");
    expect(byNode.n1.durationMs).toBeNull();
    expect(byNode.n1.outputPreview).toBe("Watch today");
  });

  it("attaches issues to the blamed node only", () => {
    const issues: ValidationIssue[] = [
      { id: "i1", severity: "error", message: "bad", nodeId: "n1" },
      { id: "i2", severity: "warning", message: "meh" },
    ];
    expect(issuesByNode(issues)).toEqual({
      n1: [{ severity: "error", message: "bad" }],
    });
  });

  it("never persists overlays through sanitizeNodes", () => {
    const base = node("agentTask", { harness: "opencode" });
    const overlaid = withRunOverlay(
      [base],
      [{ id: "i1", severity: "warning", message: "w", nodeId: "n1" }],
      {
        n1: {
          status: "ok",
          stepStatus: "success",
          durationMs: 1000,
          outputPreview: "done",
          errorPreview: "",
          startedAt: 0,
          finishedAt: 1000,
        },
      },
    );
    expect(overlaid[0].data.runtime?.status).toBe("ok");
    expect(overlaid[0].data.issues).toHaveLength(1);
    const clean = sanitizeNodes(overlaid);
    expect(clean[0].data.runtime).toBeUndefined();
    expect(clean[0].data.issues).toBeUndefined();
  });

  it("formats durations like the run panel", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(180_000)).toBe("3m");
  });
});
