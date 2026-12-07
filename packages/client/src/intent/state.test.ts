import { describe, expect, it } from "vitest";
import { keyAction } from "./state";

/**
 * The composer's key rules.
 *
 * These are the promises the morphing composer has to keep: Enter still
 * sends a message, Enter creates a card only once that card is ready,
 * Escape always puts the text back to plain, and Shift+Enter is always a
 * new line.
 */

describe("keyAction", () => {
  it("sends the message when there is no card", () => {
    expect(keyAction("Enter", false, null)).toBe("send");
  });

  it("creates the card when the card is committed", () => {
    expect(keyAction("Enter", false, { committed: true })).toBe("create");
  });

  it("sends the message when the card is only a ghost", () => {
    expect(keyAction("Enter", false, { committed: false })).toBe("send");
  });

  it("always makes a new line on shift+enter", () => {
    expect(keyAction("Enter", true, null)).toBe("newline");
    expect(keyAction("Enter", true, { committed: true })).toBe("newline");
  });

  it("always reverts to plain text on escape", () => {
    expect(keyAction("Escape", false, null)).toBe("revert");
    expect(keyAction("Escape", false, { committed: true })).toBe("revert");
  });

  it("leaves other keys alone", () => {
    expect(keyAction("a", false, null)).toBe("none");
  });
});
