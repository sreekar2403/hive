import { describe, expect, it } from "vitest";
import { findTime, parseSchedule } from "./nlToCron";

/**
 * The schedule parser, which decides what a sentence means as a cron
 * expression.
 *
 * Every answer here is a fixed string, not a model's guess: a schedule that
 * fires at the wrong time is worse than no schedule at all.
 */

describe("findTime", () => {
  it("reads a 12-hour clock", () => {
    expect(findTime("at 9am")).toMatchObject({ hour: 9, minute: 0 });
    expect(findTime("at 11pm")).toMatchObject({ hour: 23, minute: 0 });
    expect(findTime("at 12am")).toMatchObject({ hour: 0, minute: 0 });
    expect(findTime("at 12pm")).toMatchObject({ hour: 12, minute: 0 });
  });

  it("reads a 24-hour clock", () => {
    expect(findTime("at 18:00")).toMatchObject({ hour: 18, minute: 0 });
    expect(findTime("at 6:30 pm")).toMatchObject({ hour: 18, minute: 30 });
  });

  it("reads the named hours", () => {
    expect(findTime("at noon")).toMatchObject({ hour: 12, minute: 0 });
    expect(findTime("at midnight")).toMatchObject({ hour: 0, minute: 0 });
  });

  it("does not mistake a number of minutes for an hour", () => {
    expect(findTime("every 15 minutes")).toBeNull();
    expect(findTime("every 3 hours")).toBeNull();
  });
});

describe("parseSchedule", () => {
  it("reads a daily schedule", () => {
    const draft = parseSchedule("every day at 9am run the report");
    expect(draft?.cron).toBe("0 9 * * *");
    expect(draft?.title).toBe("run the report");
  });

  it("reads a weekday schedule", () => {
    expect(parseSchedule("every weekday at 18:00")?.cron).toBe("0 18 * * 1-5");
  });

  it("reads a schedule that repeats every few minutes", () => {
    expect(parseSchedule("every 15 minutes")?.cron).toBe("*/15 * * * *");
  });

  it("reads a nightly schedule", () => {
    expect(parseSchedule("nightly at 11pm")?.cron).toBe("0 23 * * *");
  });

  it("lets a stated time beat the word nightly", () => {
    expect(parseSchedule("nightly at 9pm")?.cron).toBe("0 21 * * *");
  });

  it("reads a night without a time as late in the evening", () => {
    expect(parseSchedule("every night rebuild the docs")?.cron).toBe(
      "0 23 * * *",
    );
    expect(parseSchedule("every morning write the digest")?.cron).toBe(
      "0 9 * * *",
    );
    expect(parseSchedule("every evening tidy the inbox")?.cron).toBe(
      "0 18 * * *",
    );
  });

  it("does not read a bare nightly as a recurrence", () => {
    expect(parseSchedule("nightly rebuild the docs")).toBeNull();
  });

  it("keeps a time the cadence cannot use", () => {
    const draft = parseSchedule("every 15 minutes at 9am run the report");
    expect(draft?.cron).toBe("*/15 * * * *");
    expect(draft?.title).toBe("at 9am run the report");
  });

  it("reads a weekly schedule", () => {
    expect(parseSchedule("every friday at 5pm")?.cron).toBe("0 17 * * 5");
    expect(parseSchedule("every week on friday at 5pm")?.cron).toBe(
      "0 17 * * 5",
    );
  });

  it("reads a monthly schedule", () => {
    expect(parseSchedule("every month at 8am")?.cron).toBe("0 8 1 * *");
  });

  it("reads an hourly schedule", () => {
    expect(parseSchedule("every hour")?.cron).toBe("0 * * * *");
    expect(parseSchedule("every 2 hours")?.cron).toBe("0 */2 * * *");
  });

  it("falls back to nine in the morning when no time is given", () => {
    expect(parseSchedule("run the report every day")?.cron).toBe("0 9 * * *");
  });

  it("keeps the rest of the sentence as the title", () => {
    expect(parseSchedule("every day at 9am publish the changelog")?.title).toBe(
      "publish the changelog",
    );
  });

  it("names the schedule after the pattern when nothing else is left", () => {
    expect(parseSchedule("every 15 minutes")?.title).toBe("Every 15 minutes");
  });

  it("declines a sentence with no recurrence in it", () => {
    expect(parseSchedule("write unit tests for the router")).toBeNull();
    expect(parseSchedule("the weekly report is broken")).toBeNull();
  });

  it("declines a recurrence it cannot express", () => {
    expect(parseSchedule("every fortnight at 9am")).toBeNull();
  });

  it("reads a weekday by name", () => {
    expect(parseSchedule("every monday at 9am")?.cron).toBe("0 9 * * 1");
    expect(parseSchedule("every friday at 5pm")?.cron).toBe("0 17 * * 5");
    expect(parseSchedule("every sunday at 8am")?.cron).toBe("0 8 * * 0");
    expect(parseSchedule("every sat at 9am")?.cron).toBe("0 9 * * 6");
  });

  it("reads each as every", () => {
    expect(parseSchedule("each day at 9am")?.cron).toBe("0 9 * * *");
    expect(parseSchedule("each morning at 7am")?.cron).toBe("0 7 * * *");
    expect(parseSchedule("each night at 11pm")?.cron).toBe("0 23 * * *");
    expect(parseSchedule("each friday at 5pm")?.cron).toBe("0 17 * * 5");
    expect(parseSchedule("each month at 9am")?.cron).toBe("0 9 1 * *");
    expect(parseSchedule("each week at 9am")?.cron).toBe("0 9 * * 1");
  });

  it("reads an adverb as a recurrence", () => {
    expect(parseSchedule("monthly at 9am")?.cron).toBe("0 9 1 * *");
    expect(parseSchedule("yearly at 9am")?.cron).toBe("0 9 1 1 *");
    expect(parseSchedule("annually at 9am")?.cron).toBe("0 9 1 1 *");
  });
});
