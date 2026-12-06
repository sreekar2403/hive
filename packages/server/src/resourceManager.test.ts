import { describe, it, expect, beforeEach } from "vitest";
import { ResourceManager } from "./resourceManager";
import { createDefaultConfig } from "./config";

describe("ResourceManager", () => {
  let resources: ResourceManager;

  beforeEach(() => {
    resources = new ResourceManager(createDefaultConfig());
  });

  it("creates a task in the pending state", async () => {
    const task = await resources.createTask("t1", "feat/t1", ["a.ts"]);
    expect(task).toMatchObject({
      taskId: "t1",
      branchName: "feat/t1",
      files: ["a.ts"],
      status: "pending",
      completedAt: null,
    });
    expect(task.startedAt).toBeGreaterThan(0);
    expect(await resources.getTask("t1")).toEqual(task);
  });

  it("returns null for a task that was never created", async () => {
    expect(await resources.getTask("nope")).toBeNull();
  });

  it("stamps completedAt only when the status becomes completed", async () => {
    await resources.createTask("t1", "b", []);
    await resources.updateTaskStatus("t1", "running");
    expect((await resources.getTask("t1"))?.completedAt).toBeNull();

    await resources.updateTaskStatus("t1", "completed");
    const done = await resources.getTask("t1");
    expect(done?.status).toBe("completed");
    expect(done?.completedAt).toBeGreaterThan(0);
  });

  it("ignores a status update for an unknown task", async () => {
    await expect(
      resources.updateTaskStatus("ghost", "completed"),
    ).resolves.toBeUndefined();
  });

  it("reports every tracked task regardless of session", async () => {
    await resources.createTask("t1", "b1", []);
    await resources.createTask("t2", "b2", []);

    const all = await resources.getSessionTasks("any-session");
    expect(all.map((t) => t.taskId).sort()).toEqual(["t1", "t2"]);
  });

  it("cleans up only completed tasks older than an hour", async () => {
    await resources.createTask("fresh", "b", []);
    await resources.updateTaskStatus("fresh", "completed");

    await resources.createTask("stale", "b", []);
    await resources.updateTaskStatus("stale", "completed");
    // Age the stale task past the one-hour window.
    const stale = await resources.getTask("stale");
    if (stale) stale.completedAt = Date.now() - 3_600_001;

    await resources.createTask("running", "b", []);
    await resources.updateTaskStatus("running", "running");

    await resources.cleanup();

    expect(await resources.getTask("fresh")).not.toBeNull();
    expect(await resources.getTask("stale")).toBeNull();
    expect(await resources.getTask("running")).not.toBeNull();
  });

  it("detects file overlap between two tasks", async () => {
    await resources.createTask("t1", "b1", ["a.ts", "b.ts"]);
    await resources.createTask("t2", "b2", ["b.ts", "c.ts"]);
    await resources.createTask("t3", "b3", ["d.ts"]);

    expect(resources.hasFileOverlap("t1", "t2")).toBe(true);
    expect(resources.hasFileOverlap("t2", "t1")).toBe(true);
    expect(resources.hasFileOverlap("t1", "t3")).toBe(false);
  });

  it("treats a missing task on either side as no overlap", async () => {
    await resources.createTask("t1", "b1", ["a.ts"]);
    expect(resources.hasFileOverlap("t1", "ghost")).toBe(false);
    expect(resources.hasFileOverlap("ghost", "t1")).toBe(false);
    expect(resources.hasFileOverlap("ghost", "ghost")).toBe(false);
  });
});
