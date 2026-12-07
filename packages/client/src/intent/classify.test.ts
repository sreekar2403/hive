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
});
