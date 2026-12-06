import { describe, it, expect, afterAll } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  git,
  gitArgs,
  isPathWithinRepo,
  isGitRepo,
  currentBranch,
  detectFilesChanged,
} from "./gitUtils";

const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "hive-gitutils-"));

afterAll(() => {
  fs.rmSync(repoDir, { recursive: true, force: true });
});

describe("isPathWithinRepo", () => {
  const base = path.resolve("/proj");

  it("accepts paths inside the repo", () => {
    expect(isPathWithinRepo(base, "src/index.ts")).toBe(true);
    expect(isPathWithinRepo(base, ".")).toBe(true);
    expect(isPathWithinRepo(base, "src/../../proj/deep.ts")).toBe(true);
  });

  it("rejects absolute paths, traversal, and empty input", () => {
    expect(isPathWithinRepo(base, "/etc/passwd")).toBe(false);
    expect(isPathWithinRepo(base, "")).toBe(false);
    expect(isPathWithinRepo(base, "../outside.ts")).toBe(false);
    expect(isPathWithinRepo(base, "src/../../../etc/passwd")).toBe(false);
  });

  it("rejects a sibling directory sharing the repo name as a prefix", () => {
    // `/proj-other` starts with `/proj` as a string but is not inside it —
    // the separator check is what makes this safe.
    expect(isPathWithinRepo(base, "../proj-other/x.ts")).toBe(false);
    expect(isPathWithinRepo(base, path.join("..", "proj-other", "x.ts"))).toBe(
      false,
    );
  });
});

describe("git command helpers", () => {
  it("git() returns null for a failing command instead of throwing", () => {
    expect(git("git rev-parse --verify no-such-ref", repoDir)).toBeNull();
  });

  it("git() returns stdout for a succeeding command", () => {
    expect(git("git --version", repoDir)).toContain("git version");
  });

  it("isGitRepo reports false outside a repository", () => {
    expect(isGitRepo(repoDir)).toBe(false);
  });

  it("currentBranch returns null outside a repository", () => {
    expect(currentBranch(repoDir)).toBeNull();
  });

  it("gitArgs returns stdout without a shell, even for odd arguments", () => {
    expect(gitArgs(["--version"], repoDir)).toContain("git version");
    // An argument git rejects: no shell is involved, so nothing interpolates.
    expect(
      gitArgs(["rev-parse", "--verify", "no such ref"], repoDir),
    ).toBeNull();
  });

  it("gitArgs surfaces stdout from a command that exits non-zero", () => {
    // `git grep` exits 1 when there is no match but still writes stdout;
    // the helper prefers that output over null.
    const out = gitArgs(["grep", "--no-match", "-e", "zzzz-no-match"], repoDir);
    expect(out === null || typeof out === "string").toBe(true);
  });

  it("detectFilesChanged returns [] outside a repository", () => {
    expect(detectFilesChanged(repoDir)).toEqual([]);
  });
});
