import { describe, expect, it } from "vitest";
import { classifyIntent } from "./classify";

/**
 * What a line of text is asking for.
 *
 * The composer reads the words, not the meaning. A keyword table decides
 * whether someone is writing a prompt, asking for a card, asking for a
 * recurring job, or describing a workflow — and it has to be right often
 * enough that the card does not get in the way.
 */

describe("classifyIntent", () => {
  it("reads a recurring request as a schedule", () => {
    expect(classifyIntent("every day at 9am run the report")).toBe("schedule");
    expect(classifyIntent("nightly at 11pm rebuild the docs")).toBe("schedule");
    expect(classifyIntent("every night at 11pm rebuild the docs")).toBe(
      "schedule",
    );
    expect(classifyIntent("schedule the weekly deploy")).toBe("schedule");
  });

  it("reads a card request as a task", () => {
    expect(classifyIntent("todo: fix the flaky test")).toBe("task");
    expect(classifyIntent("add a task to the board: ship the release")).toBe(
      "task",
    );
    expect(classifyIntent("remind me to call the bank")).toBe("task");
  });

  it("reads a graph of steps as a workflow", () => {
    expect(classifyIntent("make a workflow that reviews every pull request")).toBe(
      "workflow",
    );
  });

  it("leaves ordinary work as a chat message", () => {
    expect(classifyIntent("write unit tests for the router")).toBe("chat");
    expect(classifyIntent("explain how the loop engine retries")).toBe("chat");
    expect(classifyIntent("the weekly report is broken")).toBe("chat");
    expect(classifyIntent("it failed every time")).toBe("chat");
    expect(classifyIntent("the nightly broadcast was late")).toBe("chat");
  });

  it("prefers the schedule reading when both could apply", () => {
    expect(classifyIntent("schedule a task every day at 9am")).toBe("schedule");
  });

  it("reads a weekday by name as a recurrence", () => {
    expect(classifyIntent("every friday at 5pm ship the release notes")).toBe(
      "schedule",
    );
    expect(classifyIntent("every monday at 9am run the report")).toBe(
      "schedule",
    );
    expect(classifyIntent("each friday at 5pm ship the release notes")).toBe(
      "schedule",
    );
  });

  /**
   * The two layers answer the same question from different places: this one
   * decides what a sentence is, the parser decides what it means as a cron.
   * When they disagree, a sentence the parser can read never becomes a card.
   */
  it("agrees with the cron parser about every recurrence", () => {
    const sentences = [
      "every day at 9am run the report",
      "every 15 minutes check the queue",
      "every 2 hours rotate the logs",
      "every weekday at 18:00 post the summary",
      "every weekend at 10am deploy",
      "every monday at 9am run the report",
      "every tuesday at 9am run the report",
      "every wednesday at 9am run the report",
      "every thursday at 9am run the report",
      "every friday at 5pm ship the release notes",
      "every saturday at 9am clean the logs",
      "every sunday at 8am clean the logs",
      "every mon at 9am run the report",
      "every fri at 5pm ship the notes",
      "every week on friday at 5pm ship the notes",
      "every night at 11pm rebuild the docs",
      "nightly at 11pm rebuild the docs",
      "every morning at 7am send the digest",
      "each morning at 7am send the digest",
      "each day at 9am run the report",
      "each night at 11pm rebuild the docs",
      "each friday at 5pm ship the release notes",
      "each month at 9am reconcile billing",
      "each week at 9am ship the report",
      "monthly at 9am reconcile billing",
      "yearly at 9am rotate the keys",
      "annually at 9am rotate the keys",
      "every month at 9am reconcile billing",
      "every year at 9am rotate the keys",
      "remind me to every friday at 5pm ship the notes",
      "set up every monday at 9am standup",
    ];
    for (const sentence of sentences) {
      expect(
        classifyIntent(sentence),
        `the parser read "${sentence}" but the classifier did not`,
      ).toBe("schedule");
    }
  });
});
