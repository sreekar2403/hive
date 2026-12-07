import { describe, expect, it } from "vitest";
import { dismiss, dismissalAfterEdit, keyAction } from "./state";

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

describe("dismiss", () => {
  it("remembers the sentence a card was dismissed from", () => {
    expect(dismiss("every day at 9am run the report", true)).toBe(
      "every day at 9am run the report",
    );
  });

  it("remembers nothing when there was no card to dismiss", () => {
    expect(dismiss("", false)).toBeNull();
    expect(dismiss("write the tests", false)).toBeNull();
  });
});

describe("dismissalAfterEdit", () => {
  it("keeps the dismissal while the same sentence is being written", () => {
    expect(
      dismissalAfterEdit("every day at 9am", "every day at 9am run it"),
    ).toBe("every day at 9am");
  });

  it("lets the card come back once the sentence is a different one", () => {
    expect(dismissalAfterEdit("every day at 9am", "write the docs")).toBeNull();
    expect(dismissalAfterEdit("every day at 9am", "")).toBeNull();
  });

  it("has nothing to keep when nothing was dismissed", () => {
    expect(dismissalAfterEdit(null, "every day at 9am")).toBeNull();
  });
});
