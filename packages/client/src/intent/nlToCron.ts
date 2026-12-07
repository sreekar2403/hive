/**
 * Turning "every weekday at 18:00" into "0 18 * * 1-5".
 *
 * Everything here is deterministic: a table of patterns, each of which knows
 * what cron expression it stands for. No model is asked anything, because
 * the composer needs an answer the moment the keyboard pauses — and because
 * a schedule a model guessed at is a schedule that fires at the wrong time.
 */

export interface ClockTime {
  hour: number;
  minute: number;
  /** The text the time was read from, so it can be taken out of the title. */
  span: string;
}

export interface ScheduleDraft {
  /** A five-field cron expression. */
  cron: string;
  /** What it reads as, in words. */
  label: string;
  /** The name the schedule would carry. */
  title: string;
}

/** Cron day numbers, Sunday first — the order cron itself uses. */
const DAY_NAMES: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const DAY_WORDS = Object.keys(DAY_NAMES).join("|");

/** The hour a recurrence falls back to when the sentence does not say. */
const DEFAULT_HOUR = 9;

/**
 * A daily rule at a fixed hour — "every morning", "every night".
 *
 * The hour is only the fallback: a time in the sentence always wins.
 */
function everyDayAt(
  hour: number,
  name: string,
): (
  m: RegExpMatchArray,
  time: ClockTime | null,
) => {
  cron: string;
  label: string;
} | null {
  return (_m, time) => {
    const t = time ?? { hour, minute: 0, span: "" };
    return {
      cron: `${t.minute} ${t.hour} * * *`,
      label: `${name} at ${formatTime(t)}`,
    };
  };
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

function formatTime(time: ClockTime): string {
  return `${pad(time.hour)}:${pad(time.minute)}`;
}

/** Reads "9am" as 9 and "9pm" as 21. Returns null for an impossible hour. */
function applyMeridiem(hour: number, meridiem?: string): number | null {
  if (!meridiem) return hour <= 23 ? hour : null;
  if (hour < 1 || hour > 12) return null;
  const pm = meridiem.toLowerCase() === "pm";
  if (pm && hour < 12) return hour + 12;
  if (!pm && hour === 12) return 0;
  return hour;
}

/**
 * Finds a clock time in a sentence.
 *
 * A bare number only counts when the sentence says "at" — otherwise
 * "every 15 minutes" would be read as half past three.
 */
export function findTime(text: string): ClockTime | null {
  let m = text.match(/\b(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
  if (m) {
    const hour = applyMeridiem(Number(m[1]), m[3]);
    const minute = Number(m[2]);
    if (hour !== null && hour <= 23 && minute <= 59) {
      return { hour, minute, span: m[0] };
    }
  }

  m = text.match(/\b(?:at\s+)?(\d{1,2})\s*(am|pm)\b/i);
  if (m) {
    const hour = applyMeridiem(Number(m[1]), m[2]);
    if (hour !== null) return { hour, minute: 0, span: m[0] };
  }

  m = text.match(/\bat\s+(noon|midday|midnight)\b/i);
  if (m) {
    const word = m[1].toLowerCase();
    return {
      hour: word === "midnight" ? 0 : 12,
      minute: 0,
      span: m[0],
    };
  }

  m = text.match(/\bat\s+(\d{1,2})\b/i);
  if (m) {
    const hour = Number(m[1]);
    if (hour <= 23) return { hour, minute: 0, span: m[0] };
  }

  return null;
}

interface Rule {
  pattern: RegExp;
  /**
   * Whether the answer depends on the time in the sentence.
   *
   * A rule that ignores the time leaves the time's words in the title,
   * rather than quietly swallowing them: "every 15 minutes at 9am" has a
   * cadence the hour cannot narrow, and dropping "at 9am" would lose
   * something the person wrote.
   */
  usesTime?: false;
  build: (
    match: RegExpMatchArray,
    time: ClockTime | null,
  ) => { cron: string; label: string } | null;
}

/** The recurrence, in the order the words are usually written. */
const RULES: Rule[] = [
  {
    pattern: /\b(?:every|each)\s+(?:(\d+)\s+)?minutes?\b/i,
    usesTime: false,
    build: (m) => {
      const n = m[1] ? Number(m[1]) : 1;
      if (n < 1 || n > 59) return null;
      return {
        cron: n === 1 ? "* * * * *" : `*/${n} * * * *`,
        label: `Every ${n} minute${n === 1 ? "" : "s"}`,
      };
    },
  },
  {
    pattern: /\b(?:every|each)\s+(?:(\d+)\s+)?hours?\b/i,
    usesTime: false,
    build: (m) => {
      const n = m[1] ? Number(m[1]) : 1;
      if (n < 1 || n > 23) return null;
      return {
        cron: n === 1 ? "0 * * * *" : `0 */${n} * * *`,
        label: `Every ${n} hour${n === 1 ? "" : "s"}`,
      };
    },
  },
  {
    pattern: /\b(?:(?:every|each)\s+)?weekdays?\b/i,
    build: (_m, time) => {
      const t = time ?? { hour: DEFAULT_HOUR, minute: 0, span: "" };
      return {
        cron: `${t.minute} ${t.hour} * * 1-5`,
        label: `Every weekday at ${formatTime(t)}`,
      };
    },
  },
  {
    pattern: /\b(?:(?:every|each)\s+)?weekends?\b/i,
    build: (_m, time) => {
      const t = time ?? { hour: DEFAULT_HOUR, minute: 0, span: "" };
      return {
        cron: `${t.minute} ${t.hour} * * 0,6`,
        label: `Every weekend at ${formatTime(t)}`,
      };
    },
  },
  {
    pattern: new RegExp(
      `\\b(?:every|each)\\s+(?:week\\s+on\\s+)?(${DAY_WORDS})\\b`,
      "i",
    ),
    build: (m, time) => {
      const day = DAY_NAMES[m[1].toLowerCase()];
      if (day === undefined) return null;
      const t = time ?? { hour: DEFAULT_HOUR, minute: 0, span: "" };
      return {
        cron: `${t.minute} ${t.hour} * * ${day}`,
        label: `Every ${m[1].toLowerCase()} at ${formatTime(t)}`,
      };
    },
  },
  {
    pattern: /\b(?:every|each)\s+month\b|\bmonthly\b/i,
    build: (_m, time) => {
      const t = time ?? { hour: DEFAULT_HOUR, minute: 0, span: "" };
      return {
        cron: `${t.minute} ${t.hour} 1 * *`,
        label: `Every month at ${formatTime(t)}`,
      };
    },
  },
  {
    pattern: /\b(?:every|each)\s+year\b|\byearly\b|\bannually\b/i,
    build: (_m, time) => {
      const t = time ?? { hour: DEFAULT_HOUR, minute: 0, span: "" };
      return {
        cron: `${t.minute} ${t.hour} 1 1 *`,
        label: `Every year at ${formatTime(t)}`,
      };
    },
  },
  {
    pattern: /\b(?:every|each)\s+day\b|\bdaily\b/i,
    build: (_m, time) => {
      const t = time ?? { hour: DEFAULT_HOUR, minute: 0, span: "" };
      return {
        cron: `${t.minute} ${t.hour} * * *`,
        label: `Every day at ${formatTime(t)}`,
      };
    },
  },
  {
    pattern: /\b(?:every|each)\s+morning\b/i,
    build: everyDayAt(DEFAULT_HOUR, "Every morning"),
  },
  {
    pattern: /\b(?:every|each)\s+afternoon\b/i,
    build: everyDayAt(14, "Every afternoon"),
  },
  {
    pattern: /\b(?:every|each)\s+evening\b/i,
    build: everyDayAt(18, "Every evening"),
  },
  {
    // "every night" says late by itself; "nightly" is an adverb for the
    // same thing, and needs a time of its own to say which night.
    pattern: /\b(?:every|each)\s+night\b|\bnightly\b/i,
    build: (m, time) => {
      const t = time ?? { hour: 23, minute: 0, span: "" };
      const name = /nightly/i.test(m[0]) ? "Nightly" : "Every night";
      return {
        cron: `${t.minute} ${t.hour} * * *`,
        label: `${name} at ${formatTime(t)}`,
      };
    },
  },
  {
    pattern: /\b(?:every|each)\s+week\b|\bweekly\b/i,
    build: (_m, time) => {
      const t = time ?? { hour: DEFAULT_HOUR, minute: 0, span: "" };
      return {
        cron: `${t.minute} ${t.hour} * * 1`,
        label: `Every week at ${formatTime(t)}`,
      };
    },
  },
];

/** Takes the recurrence and the time out of the sentence, leaving the job. */
function titleFrom(text: string, consumed: string[]): string {
  let out = text;
  for (const span of consumed) {
    if (!span) continue;
    out = out.split(span).join(" ");
  }
  out = out.replace(
    /^\s*(remind me to|remind me|please|can you|i want to|i need to|set up|create|schedule|add)\s+/i,
    "",
  );
  out = out
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, "")
    .trim();
  if (out.length > 80) return `${out.slice(0, 79)}…`;
  return out;
}

/**
 * Reads a sentence as a recurring schedule, or declines.
 *
 * Declining is the normal answer for most sentences: the composer shows a
 * card only when the words actually say when something should happen. A
 * bare frequency word — "weekly" — needs a time to go with it, or it is
 * just a noun: "the weekly report".
 */
export function parseSchedule(text: string): ScheduleDraft | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const time = findTime(trimmed);

  for (const rule of RULES) {
    const match = trimmed.match(rule.pattern);
    if (!match) continue;
    // "every friday" says when; "friday" on its own might be a noun.
    const explicit = /^(every|each)\b/i.test(match[0].trim());
    if (!explicit && !time) continue;
    const built = rule.build(match, time);
    if (!built) continue;
    // Only take the time out of the title when the answer used it.
    const timeSpan = rule.usesTime === false ? "" : (time?.span ?? "");
    const title = titleFrom(trimmed, [match[0], timeSpan]);
    return {
      cron: built.cron,
      label: built.label,
      title: title || built.label,
    };
  }

  return null;
}
