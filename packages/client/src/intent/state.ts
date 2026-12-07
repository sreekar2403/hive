/**
 * What the composer does with a key press.
 *
 * These are the promises the morphing composer has to keep:
 *
 *   - Escape always reverts to plain text, whatever else is happening.
 *   - Shift+Enter is always a new line.
 *   - Enter creates the card when the card is committed, and otherwise
 *     sends the message exactly as it always has.
 */

export type ComposerAction = "none" | "send" | "create" | "newline" | "revert";

export function keyAction(
  key: string,
  shift: boolean,
  card: { committed: boolean } | null,
): ComposerAction {
  if (key === "Escape") return "revert";
  if (key !== "Enter") return "none";
  if (shift) return "newline";
  if (card?.committed) return "create";
  return "send";
}
