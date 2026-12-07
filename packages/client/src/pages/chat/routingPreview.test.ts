import { describe, expect, it } from "vitest";
import {
  nextPreview,
  samePrompt,
  type PreviewState,
  type RoutePreview,
} from "./routingPreview";

/**
 * The calm-UI rule behind the composer's routing badge.
 *
 * Typing changes the answer from one keystroke to the next, so a badge that
 * swapped on every answer would flicker. A new answer has to win twice in a
 * row before it replaces the one on screen.
 */

function preview(harness: string): RoutePreview {
  return {
    harness,
    model: "",
    category: "test",
    strategy: "rule",
    reasoning: `${harness} looks right`,
    confidence: 0.8,
  };
}

const EMPTY: PreviewState = { text: null, shown: null, candidate: null };

describe("samePrompt", () => {
  it("knows that a prompt being typed is the same one", () => {
    expect(samePrompt("fix the parser", "fix the parser bug")).toBe(true);
    expect(samePrompt("fix the parser bug", "fix the parser")).toBe(true);
  });

  it("knows that a replaced prompt is a different one", () => {
    expect(samePrompt("fix the parser", "write the docs")).toBe(false);
    expect(samePrompt(null, "fix the parser")).toBe(false);
  });
});

describe("nextPreview", () => {
  it("shows the first answer straight away", () => {
    const state = nextPreview(EMPTY, preview("opencode"), "fix the parser");
    expect(state.shown?.harness).toBe("opencode");
    expect(state.candidate).toBeNull();
    expect(state.text).toBe("fix the parser");
  });

  it("keeps the current answer when a challenger appears once", () => {
    const first = nextPreview(EMPTY, preview("opencode"), "fix the parser");
    const second = nextPreview(
      first,
      preview("claude-code"),
      "fix the parser bug",
    );
    expect(second.shown?.harness).toBe("opencode");
    expect(second.candidate?.harness).toBe("claude-code");
  });

  it("swaps once the challenger wins twice in a row", () => {
    const first = nextPreview(EMPTY, preview("opencode"), "fix the parser");
    const second = nextPreview(
      first,
      preview("claude-code"),
      "fix the parser bug",
    );
    const third = nextPreview(
      second,
      preview("claude-code"),
      "fix the parser bugs",
    );
    expect(third.shown?.harness).toBe("claude-code");
    expect(third.candidate).toBeNull();
  });

  it("does not swap when the challenger changes back and forth", () => {
    const first = nextPreview(EMPTY, preview("opencode"), "fix the parser");
    const second = nextPreview(
      first,
      preview("claude-code"),
      "fix the parser bug",
    );
    const third = nextPreview(
      second,
      preview("opencode"),
      "fix the parser bugs",
    );
    expect(third.shown?.harness).toBe("opencode");
    expect(third.candidate).toBeNull();
  });

  it("refreshes the details when the answer is the same", () => {
    const first = nextPreview(EMPTY, preview("opencode"), "fix the parser");
    const updated = { ...preview("opencode"), reasoning: "now with a reason" };
    const second = nextPreview(first, updated, "fix the parser bug");
    expect(second.shown?.reasoning).toBe("now with a reason");
    expect(second.candidate).toBeNull();
  });

  it("starts fresh when a different prompt replaces the old one", () => {
    const first = nextPreview(EMPTY, preview("opencode"), "fix the parser");
    const second = nextPreview(first, preview("claude-code"), "write the docs");
    expect(second.shown?.harness).toBe("claude-code");
    expect(second.candidate).toBeNull();
  });
});
