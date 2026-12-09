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

/**
 * The sentence to remember when a card is dismissed.
 *
 * Only a card that is actually showing can be dismissed. Remembering an
 * empty sentence would hide every card that followed it, because every
 * sentence starts with nothing.
 */
export function dismiss(input: string, hasCard: boolean): string | null {
  return hasCard ? input : null;
}

/**
 * The dismissal that survives an edit to the text.
 *
 * A dismissal belongs to one sentence: while the text is still that
 * sentence the card stays down, and once the text is something else the
 * card is allowed to come back.
 */
export function dismissalAfterEdit(
  current: string | null,
  value: string,
): string | null {
  if (current === null) return null;
  return value.startsWith(current) ? current : null;
}
