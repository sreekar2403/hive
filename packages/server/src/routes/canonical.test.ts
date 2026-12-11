import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import canonicalRoutes from "./canonical";
import {
  createCanonApproval,
  createCanonTask,
  recordCanonVerification,
  saveCanonPlan,
  transitionCanonTask,
} from "../db/canonicalTasks";

/**
 * Canonical routes (HIVE_V2_PLAN.md §8): read back a task's full record and
 * complete the human layer of its verification tier via the API.
 */

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/v1/canonical", canonicalRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}/api/v1/canonical`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function seededTask() {
  const task = createCanonTask({
    sessionId: "route-test-session",
    prompt: "Ship the widget",
    acceptanceCriteria: ["build passes"],
  });
  saveCanonPlan(task.id, [
    {
      key: "investigate",
      role: "investigator",
      title: "Investigate",
      prompt: "Look into it.",
    },
    {
      key: "implement",
      role: "implementer",
      title: "Implement",
      prompt: "Build it.",
      dependsOn: ["investigate"],
      writer: true,
      files: ["src/widget.ts"],
    },
  ]);
  transitionCanonTask(task.id, "planning");
  transitionCanonTask(task.id, "ready");
  transitionCanonTask(task.id, "running");
  transitionCanonTask(task.id, "verifying");
  recordCanonVerification(task.id, {
    mechanical: {
      state: "pass",
      checks: [{ command: "npm run build", exitCode: 0 }],
    },
    judge: { state: "pass", harness: "codex", reason: "APPROVE" },
    human: { state: "pending" },
  });
  createCanonApproval(task.id, {
    gate: "diff-acceptance",
    mode: "manual",
    detail: "Accept the diff",
  });
  transitionCanonTask(task.id, "review_required");
  return task;
}

describe("canonical routes", () => {
  it("lists tasks by session and returns the full record by id", async () => {
    const task = seededTask();

    const list = (await fetch(
      `${base}/tasks?sessionId=route-test-session`,
    ).then((r) => r.json())) as { tasks: Array<{ id: string }> };
    expect(list.tasks.map((t) => t.id)).toContain(task.id);

    const res = await fetch(`${base}/tasks/${task.id}`);
    expect(res.status).toBe(200);
    const detail = (await res.json()) as {
      task: { id: string };
      subtasks: Array<{ key: string }>;
      verifications: Array<{ tier: string }>;
      approvals: Array<{ state: string }>;
    };
    expect(detail.task.id).toBe(task.id);
    expect(detail.subtasks.map((s) => s.key)).toEqual([
      "investigate",
      "implement",
    ]);
    expect(detail.verifications[0].tier).toBe("reviewed");
    expect(detail.approvals[0].state).toBe("pending");

    const missing = await fetch(`${base}/tasks/does-not-exist`);
    expect(missing.status).toBe(404);
  });

  it("human acceptance promotes the tier to verified and approves the task", async () => {
    const task = seededTask();

    const res = await fetch(`${base}/tasks/${task.id}/human-verdict`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "accepted", actor: "sreekar" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      verification: {
        tier: string;
        human: { state: string; actor?: string };
      };
      task: { status: string };
      approvals: Array<{ state: string; actor: string | null }>;
    };
    expect(body.verification.tier).toBe("verified");
    expect(body.verification.human).toMatchObject({
      state: "accepted",
      actor: "sreekar",
    });
    expect(body.task.status).toBe("approved");
    expect(body.approvals[0].state).toBe("approved");
    expect(body.approvals[0].actor).toBe("sreekar");
  });

  it("rejects malformed verdict bodies", async () => {
    const task = seededTask();
    const res = await fetch(`${base}/tasks/${task.id}/human-verdict`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "maybe" }),
    });
    expect(res.status).toBe(400);
  });
});
