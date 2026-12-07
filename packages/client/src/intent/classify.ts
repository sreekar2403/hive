import { findTime } from "./nlToCron";

/**
 * What a line of text is asking for.
 *
 * The composer reads the words, not the meaning: a keyword table decides
 * whether someone is writing a prompt, asking for a card, asking for a
 * recurring job, or describing a workflow. No model is involved — the answer
 * has to be there the moment the keyboard pauses.
 */
export type Intent = "chat" | "schedule" | "task" | "workflow";

/** "every 15 minutes", "every weekday", "every friday" — an explicit recurrence. */
const EXPLICIT_RECURRENCE =
  /\bevery\s+(?:\d+\s+)?(?:minutes?|hours?|days?|weekdays?|weekends?|weeks?|months?|years?|nights?|mornings?|evenings?|afternoons?)\b/i;

/**
 * "daily", "nightly", "weekly" — only a recurrence when a time says when.
 * Without one, "the weekly report" is a noun phrase, not a job.
 */
const LOOSE_RECURRENCE =
  /\b(?:daily|nightly|weekly|monthly|yearly|annually|weekdays?|weekends?|each\s+(?:day|weekday|week|month|morning|night))\b/i;

/** Words that mean "put this on a clock". */
const SCHEDULING = /\b(schedule|scheduled|cron|recurring|recurs)\b/i;

/** Words that mean "put this on the board". */
const TASK = new RegExp(
  [
    "^\\s*(?:to[- ]?do|todo)\\b",
    "\\b(?:to[- ]?do|todo)\\s*:",
    "\\btask\\s*:",
    "\\b(?:add|create|new)\\s+(?:a\\s+|this\\s+)?task\\b",
    "\\baction item\\b",
    "\\bremind me to\\b",
    "\\badd (?:this |it )?to (?:the )?(?:board|kanban|backlog)\\b",
  ].join("|"),
  "i",
);

/** Words that mean "draw me a graph of steps". */
const WORKFLOW = /\b(workflow|automation|pipeline)\b/i;

/**
 * Reads a sentence's intent.
 *
 * The schedule reading wins when both could apply: "schedule a task every
 * day at 9am" is unmistakably a schedule, and a card that turns into the
 * wrong thing is worse than no card.
 */
export function classifyIntent(text: string): Intent {
  const trimmed = text.trim();
  if (!trimmed) return "chat";

  if (
    EXPLICIT_RECURRENCE.test(trimmed) ||
    (LOOSE_RECURRENCE.test(trimmed) && findTime(trimmed)) ||
    SCHEDULING.test(trimmed)
  ) {
    return "schedule";
  }
  if (WORKFLOW.test(trimmed)) return "workflow";
  if (TASK.test(trimmed)) return "task";
  return "chat";
}
