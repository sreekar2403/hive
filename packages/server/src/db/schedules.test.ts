import { describe, it, expect, beforeEach } from "vitest";
import { getDb } from "./database";
import {
  createSchedule,
  getSchedule,
  getSchedules,
  updateSchedule,
  deleteSchedule,
  recordScheduleRun,
  getScheduleRuns,
  finishScheduleRun,
  SCHEDULE_COLORS,
} from "./schedules";

describe("schedule persistence", () => {
  beforeEach(() => {
    // Wipe between cases: this module reads the shared in-memory DB at import
    // time, so tests share one table across the file.
    getDb().prepare("DELETE FROM schedules").run();
    getDb().prepare("DELETE FROM schedule_runs").run();
  });

  it("creates a schedule with defaults and a round-robin colour", () => {
    const first = createSchedule({ name: "daily" });
    expect(first.status).toBe("active");
    expect(first.cron_expression).toBeNull();
    expect(first.color).toBe(SCHEDULE_COLORS[0]);

    const second = createSchedule({ name: "weekly" });
    expect(second.color).toBe(SCHEDULE_COLORS[1]);
  });

  it("honours supplied fields, treating empty strings as unset", () => {
    const s = createSchedule({
      name: "bound",
      cron_expression: "0 9 * * *",
      calendar_date: "",
      workflow_id: "",
      status: "paused",
      project_id: "p1",
      color: "#ffffff",
    });
    expect(s.cron_expression).toBe("0 9 * * *");
    expect(s.calendar_date).toBeNull();
    expect(s.workflow_id).toBeNull();
    expect(s.status).toBe("paused");
    expect(s.project_id).toBe("p1");
    expect(s.color).toBe("#ffffff");
  });

  it("reads back a created schedule and returns null for a missing one", () => {
    const s = createSchedule({ name: "x" });
    expect(getSchedule(s.id)?.name).toBe("x");
    expect(getSchedule("does-not-exist")).toBeNull();
  });

  it("lists newest-first with a total, and filters by project", () => {
    const a = createSchedule({ name: "a", project_id: "p1" });
    const b = createSchedule({ name: "b", project_id: "p2" });

    const all = getSchedules();
    expect(all.total).toBeGreaterThanOrEqual(2);
    expect(all.schedules[0].created_at).toBeGreaterThanOrEqual(
      all.schedules[1].created_at,
    );

    const p1 = getSchedules(100, 0, "p1");
    expect(p1.schedules.map((s) => s.id)).toContain(a.id);
    expect(p1.schedules.map((s) => s.id)).not.toContain(b.id);
    expect(p1.total).toBe(1);
  });

  it("pages through results", () => {
    for (let i = 0; i < 3; i++) createSchedule({ name: `page-${i}` });
    const page = getSchedules(1, 1);
    expect(page.schedules).toHaveLength(1);
    expect(page.total).toBeGreaterThanOrEqual(3);
  });

  it("updates only the fields provided and bumps updated_at", async () => {
    const s = createSchedule({ name: "before", cron_expression: "0 9 * * *" });
    await new Promise((r) => setTimeout(r, 2));

    const updated = updateSchedule(s.id, { name: "after", status: "paused" });
    expect(updated?.name).toBe("after");
    expect(updated?.status).toBe("paused");
    // Untouched fields survive the merge.
    expect(updated?.cron_expression).toBe("0 9 * * *");
    expect(updated?.updated_at).toBeGreaterThanOrEqual(s.updated_at);
  });

  it("returns null when updating a schedule that does not exist", () => {
    expect(updateSchedule("nope", { name: "x" })).toBeNull();
  });

  it("deletes a schedule, reporting whether anything was removed", () => {
    const s = createSchedule({ name: "gone" });
    expect(deleteSchedule(s.id)).toBe(true);
    expect(getSchedule(s.id)).toBeNull();
    expect(deleteSchedule(s.id)).toBe(false);
  });

  it("records a run and lists it newest-first", () => {
    const s = createSchedule({ name: "runner" });
    const run = recordScheduleRun({
      scheduleId: s.id,
      status: "success",
      startedAt: 1000,
      finishedAt: 1500,
    });
    expect(run.duration_ms).toBe(500);

    const runs = getScheduleRuns(s.id);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("success");
    expect(getScheduleRuns("missing-schedule")).toEqual([]);
  });

  it("honours the run limit", () => {
    const s = createSchedule({ name: "limited" });
    for (let i = 0; i < 3; i++) {
      recordScheduleRun({
        scheduleId: s.id,
        status: "success",
        startedAt: 1000 + i,
        finishedAt: 1010 + i,
      });
    }
    expect(getScheduleRuns(s.id, 2)).toHaveLength(2);
  });

  it("finishes a pending run with its real outcome", async () => {
    const s = createSchedule({ name: "finisher" });
    const startedAt = Date.now() - 50;
    const pending = recordScheduleRun({
      scheduleId: s.id,
      status: "running",
      startedAt,
      finishedAt: startedAt,
    });

    await new Promise((r) => setTimeout(r, 2));
    const done = finishScheduleRun(pending.id, "failed");
    expect(done?.status).toBe("failed");
    expect(done?.finished_at).toBeGreaterThanOrEqual(startedAt);
    expect(done?.duration_ms).toBeGreaterThanOrEqual(0);
  });

  it("returns null when finishing a run that does not exist", () => {
    expect(finishScheduleRun("missing-run", "success")).toBeNull();
  });
});
