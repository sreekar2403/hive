import { classifyIntent } from "./classify";
import { draftFor, isCronShaped, type CardDraft } from "./draft";

/**
 * What the quick-create bar makes of what you type.
 *
 * The bar is the composer without the conversation: the same words mean the
 * same things, and the same rules decide when Enter creates something
 * rather than sending a message.
 */

export type QuickMode = "auto" | "schedule" | "task" | "workflow";

/** The things the bar can make. */
export type QuickKind = "schedule" | "task" | "workflow";

/**
 * Which kind of thing this text is asking for.
 *
 * On "auto", the words decide — except that a sentence meaning nothing in
 * particular becomes a task, because a task is the one thing the bar can
 * always make out of a sentence.
 */
export function resolveQuickCreate(text: string, mode: QuickMode): QuickKind {
  if (mode !== "auto") return mode;
  const intent = classifyIntent(text);
  return intent === "chat" ? "task" : intent;
}

/**
 * The card the bar is showing.
 *
 * A cron expression typed by hand replaces the one the words gave, and the
 * card is only ready to be created once that expression is a real one.
 */
export function quickDraft(
  text: string,
  kind: QuickKind,
  cronEdit: string | null = null,
): CardDraft | null {
  if (kind === "workflow") return null;
  const base = draftFor(text, kind);
  if (!base || base.intent !== "schedule") return base;
  const cron = cronEdit === null ? base.cron : cronEdit.trim();
  return { ...base, cron, committed: isCronShaped(cron) };
}
