import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import workflowRoutes from "../routes/workflows";
import { startWorkflowRun, type WorkflowExecDeps } from "./executor";
import { getWorkflowRun } from "../db/workflowRuns";
import { recentMessages } from "../chatSessions";

/**
 * Published-as-chat-agent surface: publish snapshots a version and marks
 * the workflow invokable, /agents lists it, and a chat-triggered run is
 * linked to the conversation (trigger + session_id) with its outcome
 * mirrored into the transcript. HTTP graphs stay harness-free.
 */

let base = "";
let server: ReturnType<import("express").Application["listen"]> | null = null;

async function api(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: any }> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const NOTE_GRAPH = {
  nodes: [
    {
      id: "n1",
      type: "trigger",
      position: { x: 0, y: 0 },
      data: { label: "T", triggerKind: "manual" },
    },
    {
      id: "n2",
      type: "chatOutput",
      position: { x: 280, y: 0 },
      data: { label: "O", message: "done: {{input}}" },
    },
  ],
  edges: [{ id: "e1", source: "n1", target: "n2" }],
};

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/workflows", workflowRoutes);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server!.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;
});

afterAll(async () => {
  (
    server as unknown as { closeAllConnections?: () => void }
  ).closeAllConnections?.();
  await new Promise<void>((resolve, reject) => {
    server!.close((err: unknown) => (err ? reject(err) : resolve()));
  });
});

describe("published workflow agents", () => {
  it("rejects an invalid manifest (select without options)", async () => {
    const created = await api("/workflows", {
      method: "POST",
      body: JSON.stringify({
        name: `pub-bad-${randomUUID()}`,
        nodes: NOTE_GRAPH.nodes,
        edges: NOTE_GRAPH.edges,
      }),
    });
    const id = created.body.id as string;
    const res = await api(`/workflows/${id}/publish`, {
      method: "POST",
      body: JSON.stringify({
        description: "bad",
        manifest: { inputs: [{ name: "mode", label: "Mode", type: "select" }] },
      }),
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/option/);
  });

  it("publishes a version, lists the agent, runs it from chat, and unpublishes", async () => {
    const name = `pub-ok-${randomUUID()}`;
    const created = await api("/workflows", {
      method: "POST",
      body: JSON.stringify({
        name,
        nodes: NOTE_GRAPH.nodes,
        edges: NOTE_GRAPH.edges,
      }),
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;

    const published = await api(`/workflows/${id}/publish`, {
      method: "POST",
      body: JSON.stringify({
        description: "Echoes the request back",
        manifest: {
          inputs: [
            {
              name: "request",
              label: "Request",
              type: "textarea",
              required: true,
            },
          ],
          outputMode: "answer",
        },
      }),
    });
    expect(published.status).toBe(200);
    expect(published.body).toMatchObject({
      ok: true,
      version: 1,
      publishedVersion: 1,
    });
    expect(published.body.manifest.inputs[0]).toMatchObject({
      name: "request",
      type: "textarea",
    });

    const versions = await api(`/workflows/${id}/versions`);
    expect(versions.body.versions).toHaveLength(1);
    expect(versions.body.versions[0]).toMatchObject({ version: 1 });

    const agents = await api(`/workflows/agents`);
    const mine = agents.body.agents.find((a: any) => a.id === id);
    expect(mine).toMatchObject({
      name,
      description: "Echoes the request back",
      publishedVersion: 1,
      projectName: null,
    });
    expect(mine.manifest.inputs[0].name).toBe("request");

    const sessionId = `sess-${randomUUID()}`;
    const started = await api(`/workflows/${id}/run`, {
      method: "POST",
      body: JSON.stringify({ input: "hello agent", sessionId }),
    });
    expect(started.status).toBe(202);
    const runId = started.body.run.id as string;
    expect(started.body.run).toMatchObject({
      trigger: "chat",
      session_id: sessionId,
    });

    await vi.waitFor(async () => {
      const detail = await api(`/workflows/runs/${runId}`);
      expect(detail.body.run.status).toBe("success");
      expect(detail.body.run.output).toContain("done: hello agent");
    });

    const transcript = recentMessages(sessionId, 10);
    expect(transcript.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(transcript[0].content).toBe("hello agent");
    expect(transcript[1].content).toContain("done: hello agent");
    expect(transcript[1].taskId).toBe(runId);

    const unpublished = await api(`/workflows/${id}/unpublish`, {
      method: "POST",
      body: "{}",
    });
    expect(unpublished.status).toBe(200);
    const after = await api(`/workflows/agents`);
    expect(after.body.agents.find((a: any) => a.id === id)).toBeUndefined();
  });
});

describe("empty-graph overwrite guard", () => {
  it("refuses to wipe a non-empty graph unless allowEmpty is sent", async () => {
    const created = await api("/workflows", {
      method: "POST",
      body: JSON.stringify({
        name: `guard-${randomUUID()}`,
        nodes: NOTE_GRAPH.nodes,
        edges: NOTE_GRAPH.edges,
      }),
    });
    const id = created.body.id as string;

    const wiped = await api(`/workflows/${id}`, {
      method: "PUT",
      body: JSON.stringify({ nodes: [], edges: [] }),
    });
    expect(wiped.status).toBe(400);
    expect(wiped.body.error).toMatch(/empty graph/);

    const stillThere = await api(`/workflows/${id}`);
    expect(stillThere.body.nodes).toHaveLength(2);

    const intentional = await api(`/workflows/${id}`, {
      method: "PUT",
      body: JSON.stringify({ nodes: [], edges: [], allowEmpty: true }),
    });
    expect(intentional.status).toBe(200);
  });
});

describe("step artifacts", () => {
  it("persists filesChanged from an agent step as structured artifacts", async () => {
    const deps: WorkflowExecDeps = {
      runAgentTask: async () => ({
        output: "changed things",
        filesChanged: ["src/a.ts", "src/b.ts"],
      }),
      execCommand: () => ({ ok: true, output: "" }),
      resolveProjectDir: () => "/repo",
      readFile: async () => "",
      writeFile: async () => {},
      globFiles: async () => [],
      fetchText: async () => ({ status: 200, text: "" }),
      searchBrain: async () => "",
      webHarness: () => null,
      destructivePatterns: [],
      requestApproval: async () => ({ approved: true }),
      resolveApproval: () => {},
    };
    const { runId } = await startWorkflowRun(
      {
        workflowId: `wf-artifacts-${randomUUID()}`,
        trigger: "manual",
        projectId: null,
        graph: {
          nodes: [
            { id: "n1", type: "trigger", data: { label: "T" } },
            {
              id: "n2",
              type: "agentTask",
              data: {
                label: "A",
                harness: "opencode",
                model: "prov/m",
                prompt: "edit",
                retries: 0,
                timeoutSec: 60,
              },
            },
            { id: "n3", type: "output", data: { label: "O", resultKey: "" } },
          ],
          edges: [
            { id: "e1", source: "n1", target: "n2" },
            { id: "e2", source: "n2", target: "n3" },
          ],
        },
        input: "",
      },
      deps,
    );
    const run = getWorkflowRun(runId);
    const step = run?.steps.find((s) => s.node_id === "n2");
    expect(step?.output).toBe("changed things");
    expect(JSON.parse(step?.artifacts ?? "{}")).toMatchObject({
      filesChanged: ["src/a.ts", "src/b.ts"],
      harness: "opencode",
      model: "prov/m",
    });
  });
});
