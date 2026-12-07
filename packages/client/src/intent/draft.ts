import { classifyIntent } from "./classify";
import { parseSchedule } from "./nlToCron";

/**
 * The card the composer is showing, if any.
 *
 * A draft is committed when it holds everything the card needs to be
 * created: a schedule needs a cron expression, a task needs only its title.
 * An uncommitted draft is a ghost — visible, but Enter still sends the
 * message rather than creating something half-formed.
 */
export interface CardDraft {
  intent: "schedule" | "task";
  /** The name the card would carry. */
  title: string;
  /** The cron expression, for a schedule. */
  cron: string;
  /** What the schedule reads as, in words. */
  label: string;
  /** Whether the card can be created as it stands. */
  committed: boolean;
}

/** The marker a card's title may still carry, e.g. "todo: fix the parser". */
const TITLE_MARKER = /^\s*(?:to[- ]?do|todo|task)\s*:\s*/i;

/**
 * Whether a string looks like a cron expression.
 *
 * Only the shape is checked here — five or six fields of the right sort of
 * characters. The server is the authority on whether the expression means
 * anything, and it says so on the card.
 */
export function isCronShaped(cron: string): boolean {
  const fields = cron.trim().split(/\s+/).filter(Boolean);
  if (fields.length !== 5 && fields.length !== 6) return false;
  return fields.every((field) => /^[\d*/,\-?#A-Za-z]+$/.test(field));
}

/**
 * What a sentence would become.
 *
 * `forced` overrides the reading — the quick-create bar lets the user say
 * "make this a schedule" even when the words do not say so.
 */
export function draftFor(
  text: string,
  forced?: "schedule" | "task",
): CardDraft | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const intent = forced ?? classifyIntent(trimmed);

  if (intent === "schedule") {
    const parsed = parseSchedule(trimmed);
    return {
      intent: "schedule",
      title: parsed?.title ?? trimmed,
      cron: parsed?.cron ?? "",
      label: parsed?.label ?? "Recurring — set a schedule",
      committed: Boolean(parsed?.cron),
    };
  }

  if (intent === "task") {
    const title = trimmed.replace(TITLE_MARKER, "").trim() || trimmed;
    return {
      intent: "task",
      title,
      cron: "",
      label: "Task",
      committed: true,
    };
  }

  return null;
}
