import { describe, expect, it, vi, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  branchNameFor,
  commitAll,
  createWorktree,
  removeWorktree,
  worktreeRoot,
  isGitRepo,
  hasChanges,
  listWorktrees,
  mergeAll,
  mergeBranch,
  runGit,
  type GitRunner,
} from "./branches";

/** A git that answers from a script keyed by the first two arguments. */
function fakeGit(
  script: Record<string, { ok: boolean; output: string }>,
  log?: string[][],
): GitRunner {
  return vi.fn((args: string[]) => {
    log?.push(args);
    const key = args.slice(0, 2).join(" ");
    return script[key] ?? script[args[0]] ?? { ok: true, output: "" };
  });
}

describe("branchNameFor", () => {
  it("slugs a prompt into a legal branch name", () => {
    expect(branchNameFor("abcdef1234", "Add the login form")).toBe(
      "hive/add-the-login-form-cdef1234",
    );
  });

  it("drops characters git will not accept", () => {
    const name = branchNameFor("abcdef1234", "fix: the ~thing~ (again)!");
    expect(name).toBe("hive/fix-the-thing-again-cdef1234");
    expect(name).not.toMatch(/[~^:?*[\] ]/);
  });

  it("falls back to the task id when there is nothing to slug", () => {
    expect(branchNameFor("abcdef1234", "!!!")).toBe("hive/task-cdef1234");
    expect(branchNameFor("abcdef1234")).toBe("hive/task-cdef1234");
  });

  it("keeps long prompts short enough to be usable", () => {
    const name = branchNameFor("abcdef1234", "a".repeat(200));
    expect(name.length).toBeLessThanOrEqual(50);
  });

  /*
   * The regression: ids are minted as `task_<epoch-ms>_<random>`, whose
   * first eight characters are the constant "task_178" for years. Taking
   * the head gave two sub-agents of one fan-out the same branch, and the
   * second lost its worktree to "a worktree already exists".
   */
  it("distinguishes tasks whose prompts open identically", () => {
    const prompt =
      "Read the PRD file in the current working directory, then create a comprehensive PRD";
    const first = branchNameFor("task_1787899181000_a1b2c3", prompt);
    const second = branchNameFor("task_1787899181004_z9y8x7", prompt);

    expect(first).not.toBe(second);
  });

  it("uses the distinctive tail of a timestamped id", () => {
    expect(branchNameFor("task_1787899181000_a1b2c3", "ship it")).toBe(
      "hive/ship-it-a1b2c3",
    );
  });

  it("still produces something usable for a short id", () => {
    expect(branchNameFor("x", "ship it")).toBe("hive/ship-it-x");
  });
});

describe("mergeBranch", () => {
  it("merges cleanly and reports no conflicts", () => {
    const outcome = mergeBranch("/repo", "hive/x", "main", fakeGit({}));
    expect(outcome).toEqual({ ok: true, conflicts: [] });
  });

  it("reports the conflicting files and aborts the merge", () => {
    const calls: string[][] = [];
    const git = fakeGit(
      {
        "merge --no-ff": { ok: false, output: "CONFLICT" },
        "diff --name-only": { ok: true, output: "src/a.ts\nsrc/b.ts\n" },
      },
      calls,
    );

    const outcome = mergeBranch("/repo", "hive/x", "main", git);

    expect(outcome.ok).toBe(false);
    expect(outcome.conflicts).toEqual(["src/a.ts", "src/b.ts"]);
    // The repository must be left as it was found.
    expect(calls).toContainEqual(["merge", "--abort"]);
  });

  it("fails without merging when the target branch cannot be checked out", () => {
    const calls: string[][] = [];
    const git = fakeGit(
      {
        "checkout main": {
          ok: false,
          output: "local changes would be overwritten",
        },
      },
      calls,
    );

    const outcome = mergeBranch("/repo", "hive/x", "main", git);

    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/would be overwritten/);
    expect(calls.some((c) => c[0] === "merge")).toBe(false);
  });
});

describe("mergeAll", () => {
  it("merges every branch when they all apply", () => {
    const result = mergeAll("/repo", ["hive/a", "hive/b"], "main", fakeGit({}));
    expect(result.merged).toEqual(["hive/a", "hive/b"]);
    expect(result.failed).toBeNull();
  });

  it("stops at the first conflict and says which branch it was", () => {
    let merges = 0;
    const git: GitRunner = vi.fn((args: string[]) => {
      if (args[0] === "merge" && args[1] === "--no-ff") {
        merges++;
        return merges === 1
          ? { ok: true, output: "" }
          : { ok: false, output: "CONFLICT" };
      }
      if (args[0] === "diff") return { ok: true, output: "src/a.ts\n" };
      return { ok: true, output: "" };
    });

    const result = mergeAll(
      "/repo",
      ["hive/a", "hive/b", "hive/c"],
      "main",
      git,
    );

    expect(result.merged).toEqual(["hive/a"]);
    expect(result.failed?.branch).toBe("hive/b");
    expect(result.failed?.outcome.conflicts).toEqual(["src/a.ts"]);
  });
});

describe("commitAll", () => {
  it("reports an untouched tree without making an empty commit", () => {
    const calls: string[][] = [];
    const git = fakeGit(
      { "status --porcelain": { ok: true, output: "" } },
      calls,
    );

    const result = commitAll("/wt", "task: x", git);

    expect(result).toEqual({ ok: true, committed: false });
    expect(calls.some((c) => c[0] === "commit")).toBe(false);
  });

  it("stages and commits when there is something to commit", () => {
    const calls: string[][] = [];
    const git = fakeGit(
      { "status --porcelain": { ok: true, output: " M src/a.ts\n" } },
      calls,
    );

    expect(commitAll("/wt", "task: x", git)).toEqual({
      ok: true,
      committed: true,
    });
    expect(calls).toContainEqual(["add", "-A"]);
    expect(calls).toContainEqual(["commit", "-m", "task: x"]);
  });

  it("surfaces a failing commit rather than claiming success", () => {
    const git = fakeGit({
      "status --porcelain": { ok: true, output: " M a.ts\n" },
      "commit -m": {
        ok: false,
        output: "nothing to commit, working tree clean",
      },
    });

    const result = commitAll("/wt", "task: x", git);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/nothing to commit/);
  });
});

describe("listWorktrees", () => {
  it("parses git's porcelain output and ignores the main checkout", () => {
    const git = fakeGit({
      "worktree list": {
        ok: true,
        output: [
          "worktree /repo",
          "HEAD abc",
          "branch refs/heads/main",
          "",
          "worktree /repo/.hive-worktrees/hive_task-1",
          "HEAD def",
          "branch refs/heads/hive/task-1",
          "",
        ].join("\n"),
      },
    });

    expect(listWorktrees("/repo", git)).toEqual([
      { path: "/repo/.hive-worktrees/hive_task-1", branch: "hive/task-1" },
    ]);
  });

  it("returns nothing when git cannot answer", () => {
    const git = fakeGit({
      "worktree list": { ok: false, output: "not a git repository" },
    });
    expect(listWorktrees("/repo", git)).toEqual([]);
  });

  it("keeps a trailing entry with no blank line after it", () => {
    const git = fakeGit({
      "worktree list": {
        ok: true,
        output:
          "worktree /repo\nHEAD abc\n\nworktree /wt/hive_x\nbranch refs/heads/hive/x",
      },
    });
    expect(listWorktrees("/repo", git)).toEqual([
      { path: "/wt/hive_x", branch: "hive/x" },
    ]);
  });

  it("drops worktrees that are not hive's to manage", () => {
    const git = fakeGit({
      "worktree list": {
        ok: true,
        output: "worktree /wt/other\nbranch refs/heads/someone-elses\n\n",
      },
    });
    expect(listWorktrees("/repo", git)).toEqual([]);
  });
});

describe("worktree helpers", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "hive-wt-"));

  afterAll(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it("places worktrees beside the repo, never inside it", () => {
    expect(worktreeRoot("/repo")).toBe(path.join("/repo", ".hive-worktrees"));
  });

  it("isGitRepo reflects the runner's answer", () => {
    expect(isGitRepo("/repo", fakeGit({}))).toBe(true);
    const failing: GitRunner = () => ({ ok: false, output: "no" });
    expect(isGitRepo("/repo", failing)).toBe(false);
  });

  it("createWorktree refuses a path that is not a repository", () => {
    const notRepo: GitRunner = () => ({ ok: false, output: "fatal" });
    const result = createWorktree(
      path.join(repo, "missing"),
      "hive/x",
      undefined,
      notRepo,
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not a git working tree");
  });

  it("createWorktree refuses to reuse a directory from an interrupted run", () => {
    const branch = "hive/existing";
    const dir = path.join(worktreeRoot(repo), branch.replace(/[/\\]/g, "_"));
    fs.mkdirSync(dir, { recursive: true });

    const git = fakeGit({});
    const result = createWorktree(repo, branch, undefined, git);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("already exists");

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("createWorktree passes the base ref only when one was given", () => {
    const log: string[][] = [];
    const git = fakeGit({}, log);
    const withBase = createWorktree(repo, "hive/with-base", "abc123", git);
    expect(withBase.ok).toBe(true);
    expect(withBase.worktree).toEqual({
      branch: "hive/with-base",
      path: path.join(worktreeRoot(repo), "hive_with-base"),
    });

    const noBase = createWorktree(repo, "hive/no-base", undefined, git);
    expect(noBase.ok).toBe(true);

    // First call is the is-git-repo probe, second is the add itself.
    expect(log[1]).toEqual([
      "worktree",
      "add",
      "-b",
      "hive/with-base",
      path.join(worktreeRoot(repo), "hive_with-base"),
      "abc123",
    ]);
    expect(log[3]).not.toContain("abc123");
  });

  it("createWorktree surfaces git's own error when the add fails", () => {
    const git: GitRunner = (args) =>
      args[0] === "worktree"
        ? { ok: false, output: "fatal: branch already exists" }
        : { ok: true, output: "true" };
    const result = createWorktree(repo, "hive/dup", undefined, git);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("branch already exists");
  });

  it("removeWorktree only forces when told to", () => {
    const calls: string[][] = [];
    const git = fakeGit({}, calls);

    expect(removeWorktree(repo, "/wt/hive_a", false, git).ok).toBe(true);
    expect(removeWorktree(repo, "/wt/hive_a", true, git).ok).toBe(true);

    expect(calls[0]).toEqual(["worktree", "remove", "/wt/hive_a"]);
    expect(calls[1]).toEqual(["worktree", "remove", "/wt/hive_a", "--force"]);
  });

  it("removeWorktree reports git's failure", () => {
    const git: GitRunner = () => ({ ok: false, output: "is dirty" });
    const result = removeWorktree(repo, "/wt/hive_a", true, git);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("is dirty");
  });

  it("hasChanges reads git status, and is false when git cannot answer", () => {
    const answering =
      (output: string): GitRunner =>
      () => ({ ok: true, output });
    expect(hasChanges("/wt", answering(" M a.ts"))).toBe(true);
    expect(hasChanges("/wt", answering(""))).toBe(false);
    expect(hasChanges("/wt", answering("   \n"))).toBe(false);

    const failing: GitRunner = () => ({ ok: false, output: "boom" });
    expect(hasChanges("/wt", failing)).toBe(false);
  });

  it("runGit reports a failing command as a result, not a throw", () => {
    // A command that does not exist: execFileSync throws, runGit catches.
    const missing = runGit(["--definitely-not-a-git-flag"], repo);
    expect(missing.ok).toBe(false);
    expect(missing.output.length).toBeGreaterThan(0);
  });

  it("runGit reports a missing binary without throwing", () => {
    const result = runGit(["status"], path.join(repo, "nope"));
    expect(result.ok).toBe(false);
    expect(result.output.length).toBeGreaterThan(0);
  });
});
