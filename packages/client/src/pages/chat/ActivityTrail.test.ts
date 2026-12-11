import { describe, expect, it } from "vitest";
import { mergeThinking, rowBodyLimit } from "./ActivityTrail";
import type { ActivityEvent } from "../../state/ChatContext";

/**
 * Thinking arrives two ways: cumulative snapshots (opencode re-emits the
 * same reasoning part with growing text) and discrete blocks (Claude).
 * The trail must collapse the first without losing the second — before
 * this, a run's thinking rendered as dozens of near-identical truncated
 * duplicates and read as noise.
 */

let seq = 0;
function ev(
  type: ActivityEvent["type"],
  text?: string,
): ActivityEvent {
  return { id: `e${seq++}`, type, text, at: seq };
}

describe("mergeThinking", () => {
  it("collapses cumulative snapshots to the latest full text", () => {
    const merged = mergeThinking([
      ev("thinking", "Let me"),
      ev("thinking", "Let me check the"),
      ev("thinking", "Let me check the router."),
      ev("tool", undefined),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0].text).toBe("Let me check the router.");
  });

  it("keeps discrete thinking blocks separate and in order", () => {
    const merged = mergeThinking([
      ev("thinking", "First consideration."),
      ev("tool", undefined),
      ev("thinking", "Second consideration."),
    ]);
    expect(merged.map((e) => e.text)).toEqual([
      "First consideration.",
      undefined,
      "Second consideration.",
    ]);
  });

  it("joins consecutive non-snapshot blocks instead of dropping any", () => {
    const merged = mergeThinking([
      ev("thinking", "Alpha."),
      ev("thinking", "Beta."),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toBe("Alpha.\nBeta.");
  });

  it("does not merge thinking across other event types", () => {
    const merged = mergeThinking([
      ev("thinking", "Working on it"),
      ev("status", "running"),
      ev("thinking", "Working on it further"),
    ]);
    expect(merged).toHaveLength(3);
  });
});

describe("rowBodyLimit", () => {
  it("gives thinking more room than tool details", () => {
    expect(rowBodyLimit("thinking")).toBeGreaterThan(rowBodyLimit("tool"));
    expect(rowBodyLimit("thinking")).toBe(600);
    expect(rowBodyLimit("tool-result")).toBe(140);
  });
});
