import path from "path";
import { describe, expect, it } from "vitest";
import { isAllowedRoot, isWithin } from "./mcpRoots";

const ROOT = path.resolve("workspace-repo");
const EVIL_SIBLING = path.join(
  path.dirname(ROOT),
  `${path.basename(ROOT)}-evil`,
);

describe("isAllowedRoot", () => {
  it("denies everything when no roots are configured (deny-by-default)", () => {
    expect(isAllowedRoot(ROOT, [])).toBe(false);
    expect(isAllowedRoot(path.join(ROOT, "sub"), [])).toBe(false);
  });

  it("allows the root itself and paths underneath it", () => {
    expect(isAllowedRoot(ROOT, [ROOT])).toBe(true);
    expect(isAllowedRoot(path.join(ROOT, "packages", "server"), [ROOT])).toBe(
      true,
    );
  });

  it("denies siblings that merely share a string prefix", () => {
    expect(isAllowedRoot(EVIL_SIBLING, [ROOT])).toBe(false);
    expect(isAllowedRoot(path.join(EVIL_SIBLING, "x"), [ROOT])).toBe(false);
  });

  it("denies targets outside every configured root", () => {
    const elsewhere = path.join(path.dirname(ROOT), "somewhere-else");
    expect(isAllowedRoot(elsewhere, [ROOT])).toBe(false);
    expect(isAllowedRoot(elsewhere, [ROOT, EVIL_SIBLING])).toBe(false);
    expect(isAllowedRoot(EVIL_SIBLING, [ROOT, EVIL_SIBLING])).toBe(true);
  });
});

describe("isWithin", () => {
  it("treats the root itself as within", () => {
    expect(isWithin(ROOT, ROOT)).toBe(true);
  });

  it("rejects parent-directory escapes", () => {
    expect(isWithin(path.join(ROOT, "..", "escape"), ROOT)).toBe(false);
  });
});
