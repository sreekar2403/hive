import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import routingRoutes from "./routing";
import { Orchestrator } from "../orchestrator";
import { createDefaultConfig } from "../config";
import type { Harness } from "@hive/shared/harness";

/**
 * The routing preview endpoint, over real HTTP.
 *
 * The composer calls this on every pause in typing, so the endpoint has to
 * answer without spending a model call. The harness below fails loudly if
 * anything tries to route through it, which is what pins that down.
 */

let server: Server;
let base = "";
let execute: ReturnType<typeof vi.fn>;
let brainDir: string;

const harness: Harness = {
  name: "claude-code",
  isAvailable: async () => true,
  execute: vi.fn(async () => {
    throw new Error("the preview must not reach a model");
  }),
  isCompatible: () => true,
};

beforeAll(async () => {
  execute = harness.execute as ReturnType<typeof vi.fn>;

  const config = createDefaultConfig();
  config.routing.llm.model = "claude-code/anthropic/haiku";
  config.routing.llm.cacheTtlMs = 0;
  config.harnesses.opencode.enabled = true;
  config.harnesses["claude-code"].enabled = true;
  // The brain reads soul.md from the working tree, where this repo has one
  // that pins a route. Point it at an empty directory so the test says what
  // it means on every machine.
  brainDir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-routing-"));
  config.secondBrain.dir = path.join(brainDir, "project");
  config.secondBrain.globalDir = path.join(brainDir, "global");
  // The Orchestrator registers itself as the active one, which is how the
  // route finds it.
  new Orchestrator(
    config,
    new Map<string, Harness>([
      ["opencode", harness],
      ["claude-code", harness],
    ]),
  );

  const app = express();
  app.use(express.json());
  app.use("/api/v1/routing", routingRoutes);

  server = app.listen(0);
  await new Promise<void>((resolve) =>
    server.once("listening", () => resolve()),
  );
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(brainDir, { recursive: true, force: true });
});

async function preview(body: unknown): Promise<{
  status: number;
  body: any;
}> {
  const res = await fetch(`${base}/api/v1/routing/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

describe("POST /api/v1/routing/preview", () => {
  it("answers with a route and its reasoning", async () => {
    const { status, body } = await preview({
      prompt: "write unit tests for the router",
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      harness: "opencode",
      category: "test",
      strategy: "rule",
    });
    expect(body.reasoning).toBeTruthy();
  });

  it("never reaches a model", async () => {
    execute.mockClear();
    await preview({ prompt: "refactor this module so it reads better" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects an empty prompt", async () => {
    const { status, body } = await preview({ prompt: "   " });
    expect(status).toBe(400);
    expect(body.error).toBeTruthy();
  });
});
