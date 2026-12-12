import { describe, expect, it, beforeEach, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import type {
  Harness,
  HarnessExecutionResult,
  HarnessOptions,
} from "@hive/shared/harness";
import {
  Orchestrator,
  parseJudgeVerdict,
  pickJudgeHarness,
} from "./orchestrator";
import { createDefaultConfig, type Config } from "./config";
import {
  getCanonTask,
  listCanonApprovals,
  listCanonTasksBySession,
  listCanonVerifications,
} from "./db/canonicalTasks";

/**
 * The staged pipeline's independent judge (HIVE_V2_PLAN.md §5): the review
 * stage must be run by a harness other than the one that implemented the
 * change. Before this wiring the orchestrator passed no judge at all, so the
 * pipeline fell back to asking the implementer to review its own diff.
 *
 * A scripted writer modifies a tracked file (so `git diff HEAD` in the
 * pipeline sees it); a scripted judge answers APPROVE / REQUEST_CHANGES.
 */

interface FakeHarness extends Harness {
  prompts: string[];
}

function fakeHarness(
  name: string,
  respond: (
    prompt: string,
    opts?: HarnessOptions,
  ) => { output: string; filesChanged?: string[] },
): FakeHarness {
  const prompts: string[] = [];
  return {
    name,
    prompts,
    isAvailable: async () => true,
    isCompatible: () => true,
    async execute(
      prompt: string,
      opts?: HarnessOptions,
    ): Promise<HarnessExecutionResult> {
      prompts.push(prompt);
      const { output, filesChanged } = respond(prompt, opts);
      return {
        success: true,
        exitCode: 0,
        stdout: "",
        stderr: "",
        output,
        filesChanged: filesChanged ?? [],
        duration: 1,
        events: [],
      };
    },
  };
}

const writerHarness = () =>
  fakeHarness("writer", (_prompt, opts) => {
    const target = path.join(opts?.cwd ?? repo, "README.md");
    fs.appendFileSync(target, "writer change\n");
    return { output: "implemented", filesChanged: ["README.md"] };
  });

const judgeHarness = (verdict: string) =>
  fakeHarness("judge", () => ({ output: verdict }));

let repo: string;

function git(args: string[], cwd: string) {
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "hive-staged-"));
  git(["init", "-b", "main"], repo);
  git(["config", "user.email", "test@example.com"], repo);
  git(["config", "user.name", "Test"], repo);
  fs.writeFileSync(path.join(repo, "README.md"), "# fixture\n");
  git(["add", "."], repo);
  git(["commit", "-m", "initial"], repo);
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

function stagedConfig(
  approvalMode: "manual" | "auto-approve" = "manual",
): Config {
  const config = createDefaultConfig();
  config.loop.maxIterations = 1;
  config.loop.pipeline = {
    enabled: true,
    plan: false,
    maxRepairs: 0,
    testCommand: "",
    approvalMode,
  };
  config.loop.fanout = { ...config.loop.fanout, enabled: false };
  config.permission = { ...config.permission, enabled: false };
  return config;
}

function orchestratorFor(
  config: Config,
  harnesses: Map<string, Harness>,
): Orchestrator {
  const orchestrator = new Orchestrator(config, harnesses);
  (
    orchestrator as unknown as {
      workingTreeFor: (id: string | null) => string | undefined;
    }
  ).workingTreeFor = () => repo;
  return orchestrator;
}

describe("pickJudgeHarness", () => {
  it("never picks the implementer", () => {
    expect(pickJudgeHarness(["writer", "judge"], "writer")).toBe("judge");
  });

  it("never picks a direct local-model harness as sole reviewer", () => {
    expect(
      pickJudgeHarness(["ollama-direct", "writer", "judge"], "writer"),
    ).toBe("judge");
    expect(pickJudgeHarness(["lmstudio-direct", "writer"], "writer")).toBe(
      null,
    );
  });

  it("returns null when no independent judge exists", () => {
    expect(pickJudgeHarness(["writer"], "writer")).toBeNull();
    expect(pickJudgeHarness([], null)).toBeNull();
    expect(pickJudgeHarness(["ollama-direct"], null)).toBeNull();
  });
});

describe("parseJudgeVerdict", () => {
  it("finds the verdict after a preamble message (live Codex behaviour)", () => {
    const text =
      "I'm using the code-review skill to assess the diff.\nAPPROVE\n\nThe diff matches the task.";
    expect(parseJudgeVerdict(text)?.approved).toBe(true);
  });

  it("finds REQUEST_CHANGES and keeps the reason", () => {
    const verdict = parseJudgeVerdict(
      "Checking the diff now.\nREQUEST_CHANGES\nMissing test coverage.",
    );
    expect(verdict?.approved).toBe(false);
    expect(verdict?.reason).toContain("Missing test coverage.");
  });

  it("ignores verdict words mid-sentence and returns null without one", () => {
    expect(parseJudgeVerdict("I would not APPROVE this as-is.")).toBeNull();
    expect(parseJudgeVerdict("Looks reasonable overall.")).toBeNull();
    expect(parseJudgeVerdict("")).toBeNull();
  });

  it("lets the first verdict line win", () => {
    expect(
      parseJudgeVerdict("APPROVE\n(earlier I considered REQUEST_CHANGES)")
        ?.approved,
    ).toBe(true);
    expect(
      parseJudgeVerdict("REQUEST_CHANGES\nActually, APPROVE")?.approved,
    ).toBe(false);
  });
});

describe("staged pipeline independent judge", () => {
  it("completes when a different harness approves the diff", async () => {
    const writer = writerHarness();
    const judge = judgeHarness("APPROVE\nClean and scoped.");
    const orchestrator = orchestratorFor(
      stagedConfig(),
      new Map<string, Harness>([
        ["writer", writer],
        ["judge", judge],
      ]),
    );

    const parent = await orchestrator.createTask(
      "j1",
      "append a line to the readme",
      "writer",
    );
    const finished = await orchestrator.executeTask(parent.id);

    expect(finished.status).toBe("completed");
    expect(judge.prompts).toHaveLength(1);
    expect(judge.prompts[0]).toContain("append a line to the readme");
    expect(judge.prompts[0]).toContain("writer change");

    // Canonical record: judge pass + no mechanical checks (fixture repo has
    // no detectable test command) + human pending ⇒ tier caps at reviewed.
    const [canon] = listCanonTasksBySession("j1");
    expect(canon).toBeTruthy();
    expect(getCanonTask(canon.id)?.status).toBe("review_required");
    const [verification] = listCanonVerifications(canon.id);
    expect(verification.tier).toBe("reviewed");
    expect(verification.mechanical.state).toBe("none");
    expect(verification.judge).toMatchObject({
      state: "pass",
      harness: "judge",
    });
    expect(verification.human.state).toBe("pending");
    // Manual mode: diff-acceptance waits for a human.
    const [approval] = listCanonApprovals(canon.id);
    expect(approval).toMatchObject({
      gate: "diff-acceptance",
      mode: "manual",
      state: "pending",
    });
    // The writer was never asked to review its own work.
    expect(writer.prompts.join("\n")).not.toContain(
      "Review the change you just made",
    );
  });

  it("fails the task when the independent judge requests changes", async () => {
    const writer = writerHarness();
    const judge = judgeHarness("REQUEST_CHANGES\nMissing test coverage.");
    const orchestrator = orchestratorFor(
      stagedConfig(),
      new Map<string, Harness>([
        ["writer", writer],
        ["judge", judge],
      ]),
    );

    const parent = await orchestrator.createTask(
      "j2",
      "append a line to the readme",
      "writer",
    );
    const finished = await orchestrator.executeTask(parent.id);

    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("Missing test coverage.");
    expect(judge.prompts).toHaveLength(1);

    const [canon] = listCanonTasksBySession("j2");
    expect(canon).toBeTruthy();
    expect(getCanonTask(canon.id)?.status).toBe("failed");
    const [verification] = listCanonVerifications(canon.id);
    expect(verification.tier).toBe("failed");
    expect(verification.judge).toMatchObject({
      state: "fail",
      harness: "judge",
    });
  });

  it("records project-declared mechanical checks in the canonical verification", async () => {
    fs.mkdirSync(path.join(repo, ".hive"), { recursive: true });
    fs.writeFileSync(
      path.join(repo, ".hive", "verification.json"),
      JSON.stringify({ commands: ["git rev-parse --verify HEAD"] }),
    );
    const writer = writerHarness();
    const judge = judgeHarness("APPROVE\nClean.");
    const orchestrator = orchestratorFor(
      stagedConfig(),
      new Map<string, Harness>([
        ["writer", writer],
        ["judge", judge],
      ]),
    );

    const parent = await orchestrator.createTask(
      "j4",
      "append a line to the readme",
      "writer",
    );
    const finished = await orchestrator.executeTask(parent.id);

    expect(finished.status).toBe("completed");
    const [canon] = listCanonTasksBySession("j4");
    const [verification] = listCanonVerifications(canon.id);
    expect(verification.mechanical.state).toBe("pass");
    expect(verification.mechanical.checks?.[0].command).toContain(
      "git rev-parse",
    );
    expect(verification.mechanical.checks?.[0].exitCode).toBe(0);
    // Judge + mechanical pass, human still pending ⇒ reviewed, not verified.
    expect(verification.tier).toBe("reviewed");
  });

  it("auto-approve decides the internal gate but never masquerades as human acceptance", async () => {
    const writer = writerHarness();
    const judge = judgeHarness("APPROVE\nClean.");
    const orchestrator = orchestratorFor(
      stagedConfig("auto-approve"),
      new Map<string, Harness>([
        ["writer", writer],
        ["judge", judge],
      ]),
    );

    const parent = await orchestrator.createTask(
      "j5",
      "append a line to the readme",
      "writer",
    );
    const finished = await orchestrator.executeTask(parent.id);

    expect(finished.status).toBe("completed");
    const [canon] = listCanonTasksBySession("j5");
    expect(canon.approval_mode).toBe("auto-approve");
    const [approval] = listCanonApprovals(canon.id);
    expect(approval).toMatchObject({
      gate: "diff-acceptance",
      mode: "auto-approve",
      state: "approved",
      actor: "auto-approve",
    });
    // Tier honesty: auto-approval is not human verification.
    const [verification] = listCanonVerifications(canon.id);
    expect(verification.human.state).toBe("pending");
    expect(verification.tier).toBe("reviewed");
  });

  it("does not fabricate independence when only the writer exists", async () => {
    const writer = writerHarness();
    const orchestrator = orchestratorFor(
      stagedConfig(),
      new Map<string, Harness>([["writer", writer]]),
    );

    const parent = await orchestrator.createTask(
      "j3",
      "append a line to the readme",
      "writer",
    );
    const finished = await orchestrator.executeTask(parent.id);

    // Heuristic verdict stands (pipeline semantics), but no self-review
    // prompt is issued disguised as an independent one.
    expect(finished.status).toBe("completed");
    expect(writer.prompts.join("\n")).not.toContain(
      "Review the change you just made",
    );
  });
});
