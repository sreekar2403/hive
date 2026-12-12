import { describe, expect, it } from "vitest";
import {
  appendCanonEvent,
  applyHumanVerdict,
  canAutoProceed,
  computeReadyKeys,
  createCanonApproval,
  createCanonRun,
  createCanonTask,
  decideCanonApproval,
  deriveTier,
  finishCanonRun,
  getCanonTask,
  listCanonApprovals,
  listCanonEvents,
  listCanonTasks,
  listCanonTasksBySession,
  listCanonVerifications,
  listCanonSubtasks,
  readyCanonSubtaskKeys,
  recordCanonVerification,
  saveCanonPlan,
  setCanonSubtaskStatus,
  transitionCanonTask,
  validatePlan,
  type PlanSubtaskInput,
} from "./canonicalTasks";

/**
 * Canonical core (HIVE_V2_PLAN.md §3): persistence, the validated task state
 * machine, plan validation/ready-set, verdict tiers, and approval gating.
 * Runs against the per-worker in-memory SQLite DB (see database.ts).
 */

const PLAN: PlanSubtaskInput[] = [
  {
    key: "investigate",
    role: "investigator",
    title: "Find the root cause",
    prompt: "Investigate auth failures.",
  },
  {
    key: "implement",
    role: "implementer",
    title: "Implement the fix",
    prompt: "Fix it.",
    dependsOn: ["investigate"],
    writer: true,
    files: ["src/auth.ts"],
  },
  {
    key: "review",
    role: "reviewer",
    title: "Review the diff",
    prompt: "Review it.",
    dependsOn: ["implement"],
  },
];

describe("deriveTier", () => {
  it("is verified only when all three layers pass", () => {
    expect(
      deriveTier({ mechanical: "pass", judge: "pass", human: "accepted" }),
    ).toBe("verified");
  });

  it("caps at reviewed when a layer is missing (skipped ≠ passed)", () => {
    expect(
      deriveTier({ mechanical: "none", judge: "pass", human: "accepted" }),
    ).toBe("reviewed");
    expect(
      deriveTier({ mechanical: "pass", judge: "pass", human: "pending" }),
    ).toBe("reviewed");
    expect(
      deriveTier({ mechanical: "pass", judge: "none", human: "pending" }),
    ).toBe("reviewed");
  });

  it("is failed when any layer fails or rejects", () => {
    expect(
      deriveTier({ mechanical: "fail", judge: "pass", human: "accepted" }),
    ).toBe("failed");
    expect(
      deriveTier({ mechanical: "pass", judge: "fail", human: "accepted" }),
    ).toBe("failed");
    expect(
      deriveTier({ mechanical: "pass", judge: "pass", human: "rejected" }),
    ).toBe("failed");
  });

  it("is unverified when nothing has run", () => {
    expect(
      deriveTier({ mechanical: "none", judge: "none", human: "pending" }),
    ).toBe("unverified");
  });
});

describe("canAutoProceed", () => {
  it("never auto-approves external gates", () => {
    expect(canAutoProceed("auto-approve", "external")).toBe(false);
    expect(canAutoProceed("manual", "external")).toBe(false);
  });

  it("auto-approves only internal gates, only in auto-approve mode", () => {
    expect(canAutoProceed("auto-approve", "plan")).toBe(true);
    expect(canAutoProceed("auto-approve", "subtask-transition")).toBe(true);
    expect(canAutoProceed("auto-approve", "diff-acceptance")).toBe(true);
    expect(canAutoProceed("manual", "plan")).toBe(false);
  });
});

describe("validatePlan", () => {
  it("accepts a well-formed DAG", () => {
    const { errors, warnings } = validatePlan(PLAN);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("rejects unknown dependencies, self-deps, duplicates and cycles", () => {
    const bad: PlanSubtaskInput[] = [
      {
        key: "a",
        role: "custom",
        title: "A",
        prompt: "a",
        dependsOn: ["ghost"],
      },
      { key: "b", role: "custom", title: "B", prompt: "b", dependsOn: ["b"] },
      { key: "b", role: "custom", title: "B again", prompt: "b" },
      { key: "c", role: "custom", title: "C", prompt: "c", dependsOn: ["d"] },
      { key: "d", role: "custom", title: "D", prompt: "d", dependsOn: ["c"] },
    ];
    const { errors } = validatePlan(bad);
    expect(errors.join(" ")).toMatch(/unknown subtask "ghost"/);
    expect(errors.join(" ")).toMatch(/depends on itself/);
    expect(errors.join(" ")).toMatch(/Duplicate subtask key "b"/);
    expect(errors.join(" ")).toMatch(/cycle/);
  });

  it("warns when parallel writers claim the same file", () => {
    const parallel: PlanSubtaskInput[] = [
      {
        key: "w1",
        role: "implementer",
        title: "W1",
        prompt: "w1",
        writer: true,
        files: ["src/shared.ts"],
      },
      {
        key: "w2",
        role: "implementer",
        title: "W2",
        prompt: "w2",
        writer: true,
        files: ["src/shared.ts"],
      },
    ];
    expect(validatePlan(parallel).warnings.join(" ")).toMatch(
      /both write src\/shared\.ts/,
    );

    const sequenced: PlanSubtaskInput[] = [
      parallel[0],
      { ...parallel[1], dependsOn: ["w1"] },
    ];
    expect(validatePlan(sequenced).warnings).toEqual([]);
  });
});

describe("computeReadyKeys", () => {
  it("returns only pending subtasks whose deps completed", () => {
    const subs = [
      { key: "a", status: "completed" as const, dependsOn: [] },
      { key: "b", status: "pending" as const, dependsOn: ["a"] },
      { key: "c", status: "pending" as const, dependsOn: ["b"] },
      { key: "d", status: "running" as const, dependsOn: [] },
    ];
    expect(computeReadyKeys(subs)).toEqual(["b"]);
  });
});

describe("canonical task lifecycle", () => {
  it("creates, transitions along the machine, and rejects illegal hops", () => {
    const task = createCanonTask({
      sessionId: "sess-1",
      prompt: "Fix auth",
      acceptanceCriteria: ["tests pass"],
    });
    expect(task.status).toBe("created");
    expect(task.approval_mode).toBe("manual");
    expect(task.plan_version).toBe(0);

    expect(() => transitionCanonTask(task.id, "running")).toThrow(
      /Illegal canonical task transition created -> running/,
    );

    transitionCanonTask(task.id, "planning");
    transitionCanonTask(task.id, "ready");
    const running = transitionCanonTask(task.id, "running");
    expect(running.status).toBe("running");
    expect(getCanonTask(task.id)?.status).toBe("running");
    expect(listCanonTasksBySession("sess-1").map((t) => t.id)).toContain(
      task.id,
    );
  });

  it("saves a validated plan, versions it, and computes the ready set", () => {
    const task = createCanonTask({ prompt: "Fix auth" });
    const { version, warnings } = saveCanonPlan(task.id, PLAN);
    expect(version).toBe(1);
    expect(warnings).toEqual([]);
    expect(listCanonSubtasks(task.id).map((s) => s.key)).toEqual([
      "investigate",
      "implement",
      "review",
    ]);
    expect(readyCanonSubtaskKeys(task.id)).toEqual(["investigate"]);

    setCanonSubtaskStatus(task.id, "investigate", "completed");
    expect(readyCanonSubtaskKeys(task.id)).toEqual(["implement"]);

    const second = saveCanonPlan(task.id, PLAN);
    expect(second.version).toBe(2);
    expect(readyCanonSubtaskKeys(task.id)).toEqual(["investigate"]);
  });

  it("refuses to persist an invalid plan", () => {
    const task = createCanonTask({ prompt: "Broken plan" });
    expect(() =>
      saveCanonPlan(task.id, [
        {
          key: "a",
          role: "custom",
          title: "A",
          prompt: "a",
          dependsOn: ["ghost"],
        },
      ]),
    ).toThrow(/Invalid plan/);
    expect(listCanonSubtasks(task.id)).toEqual([]);
  });

  it("records runs with per-subtask attempts and finishes them", () => {
    const task = createCanonTask({ prompt: "Runs" });
    saveCanonPlan(task.id, PLAN);
    const [investigate] = listCanonSubtasks(task.id);

    const first = createCanonRun(task.id, {
      subtaskId: investigate.id,
      runtimeId: "claude-code",
      baseCommit: "abc123",
    });
    const second = createCanonRun(task.id, {
      subtaskId: investigate.id,
      runtimeId: "claude-code",
    });
    expect(first.attempt).toBe(1);
    expect(second.attempt).toBe(2);

    finishCanonRun(first.id, {
      status: "completed",
      sessionId: "sess-native-1",
      usage: { totalTokens: 42 },
    });
  });

  it("appends replayable events in order", () => {
    const task = createCanonTask({ prompt: "Events" });
    const a = appendCanonEvent(task.id, {
      type: "plan.saved",
      payload: { version: 1 },
    });
    const b = appendCanonEvent(task.id, {
      type: "run.started",
      runtimeId: "opencode",
    });
    const events = listCanonEvents(task.id);
    expect(events.map((e) => e.id)).toEqual([a, b]);
    expect(events[0].payload).toEqual({ version: 1 });
    expect(listCanonEvents(task.id, a).map((e) => e.type)).toEqual([
      "run.started",
    ]);
  });

  it("records verifications with the derived tier", () => {
    const task = createCanonTask({ prompt: "Verify me" });
    const v = recordCanonVerification(task.id, {
      mechanical: {
        state: "pass",
        checks: [{ command: "npm test", exitCode: 0 }],
      },
      judge: { state: "pass", harness: "codex", reason: "APPROVE" },
      human: { state: "pending" },
    });
    expect(v.tier).toBe("reviewed");
    expect(listCanonVerifications(task.id)[0].tier).toBe("reviewed");

    const failed = recordCanonVerification(task.id, {
      mechanical: { state: "fail" },
      judge: { state: "pass" },
      human: { state: "accepted" },
    });
    expect(failed.tier).toBe("failed");
  });

  it("applies a human verdict over the latest verification and re-derives the tier", () => {
    const task = createCanonTask({ prompt: "Human layer" });
    recordCanonVerification(task.id, {
      mechanical: { state: "pass" },
      judge: { state: "pass", harness: "codex" },
      human: { state: "pending" },
    });

    const verified = applyHumanVerdict(task.id, {
      state: "accepted",
      actor: "sreekar",
    });
    expect(verified?.tier).toBe("verified");
    expect(verified?.judge.harness).toBe("codex");

    const rejected = applyHumanVerdict(task.id, {
      state: "rejected",
      actor: "sreekar",
    });
    expect(rejected?.tier).toBe("failed");

    // History is appended, never rewritten: pending → verified → failed.
    expect(listCanonVerifications(task.id).map((v) => v.tier)).toEqual([
      "reviewed",
      "verified",
      "failed",
    ]);
    expect(
      applyHumanVerdict(createCanonTask({ prompt: "No verifications" }).id, {
        state: "accepted",
      }),
    ).toBeNull();
  });

  it("lists by project with the latest verification tier attached", () => {
    const mine = createCanonTask({ prompt: "Mine", projectId: "proj-1" });
    const other = createCanonTask({ prompt: "Other", projectId: "proj-2" });
    recordCanonVerification(mine.id, {
      mechanical: { state: "pass" },
      judge: { state: "pass" },
      human: { state: "pending" },
    });

    const listed = listCanonTasks({ projectId: "proj-1" });
    expect(listed.map((t) => t.id)).toEqual([mine.id]);
    expect(listed[0].latest_tier).toBe("reviewed");
    expect(listCanonTasks({ projectId: "proj-2" }).map((t) => t.id)).toEqual([
      other.id,
    ]);
    expect(listed[0].prompt).toBe("Mine");
  });

  it("auto-decides internal approvals only in auto-approve mode", () => {
    const task = createCanonTask({ prompt: "Approvals" });

    const manual = createCanonApproval(task.id, {
      gate: "plan",
      mode: "manual",
    });
    expect(manual.state).toBe("pending");
    decideCanonApproval(manual.id, "approved", "sreekar");
    expect(
      listCanonApprovals(task.id).find((a) => a.id === manual.id)?.state,
    ).toBe("approved");

    const auto = createCanonApproval(task.id, {
      gate: "subtask-transition",
      mode: "auto-approve",
    });
    expect(auto.state).toBe("approved");
    expect(auto.actor).toBe("auto-approve");

    const external = createCanonApproval(task.id, {
      gate: "external",
      mode: "auto-approve",
    });
    expect(external.state).toBe("pending");
  });
});
