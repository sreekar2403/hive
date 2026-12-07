import { describe, expect, it } from "vitest";
import { nextPreview, type RoutePreview } from "./routingPreview";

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

describe("nextPreview", () => {
  it("shows the first answer straight away", () => {
    const state = nextPreview(null, null, preview("opencode"));
    expect(state.shown?.harness).toBe("opencode");
    expect(state.candidate).toBeNull();
  });

  it("keeps the current answer when a challenger appears once", () => {
    const first = nextPreview(null, null, preview("opencode"));
    const second = nextPreview(first.shown, first.candidate, preview("claude-code"));
    expect(second.shown?.harness).toBe("opencode");
    expect(second.candidate?.harness).toBe("claude-code");
  });

  it("swaps once the challenger wins twice in a row", () => {
    const first = nextPreview(null, null, preview("opencode"));
    const second = nextPreview(first.shown, first.candidate, preview("claude-code"));
    const third = nextPreview(second.shown, second.candidate, preview("claude-code"));
    expect(third.shown?.harness).toBe("claude-code");
    expect(third.candidate).toBeNull();
  });

  it("does not swap when the challenger changes back and forth", () => {
    const first = nextPreview(null, null, preview("opencode"));
    const second = nextPreview(first.shown, first.candidate, preview("claude-code"));
    const third = nextPreview(second.shown, second.candidate, preview("opencode"));
    expect(third.shown?.harness).toBe("opencode");
    expect(third.candidate).toBeNull();
  });

  it("refreshes the details when the answer is the same", () => {
    const first = nextPreview(null, null, preview("opencode"));
    const updated = { ...preview("opencode"), reasoning: "now with a reason" };
    const second = nextPreview(first.shown, first.candidate, updated);
    expect(second.shown?.reasoning).toBe("now with a reason");
    expect(second.candidate).toBeNull();
  });
});
