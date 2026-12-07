import { describe, expect, it } from "vitest";
import { quickDraft, resolveQuickCreate } from "./quickCreate";

/**
 * The quick-create bar: one input that becomes whatever you meant.
 */

describe("resolveQuickCreate", () => {
  it("reads a recurring request as a schedule", () => {
    expect(resolveQuickCreate("every day at 9am run the report", "auto")).toBe(
      "schedule",
    );
  });

  it("reads a card request as a task", () => {
    expect(resolveQuickCreate("todo: fix the flaky test", "auto")).toBe("task");
  });

  it("reads a graph of steps as a workflow", () => {
    expect(
      resolveQuickCreate(
        "make a workflow that reviews every pull request",
        "auto",
      ),
    ).toBe("workflow");
  });

  it("makes a task out of a sentence that means nothing in particular", () => {
    expect(resolveQuickCreate("ship the release notes", "auto")).toBe("task");
  });

  it("does what the mode says when the words say something else", () => {
    expect(resolveQuickCreate("every day at 9am", "task")).toBe("task");
    expect(resolveQuickCreate("ship the release notes", "schedule")).toBe(
      "schedule",
    );
  });
});

describe("quickDraft", () => {
  it("builds the schedule the words asked for", () => {
    const draft = quickDraft("every day at 9am run the report", "schedule");
    expect(draft?.cron).toBe("0 9 * * *");
    expect(draft?.committed).toBe(true);
  });

  it("leaves a schedule without a recurrence unready", () => {
    const draft = quickDraft("run the report", "schedule");
    expect(draft?.cron).toBe("");
    expect(draft?.committed).toBe(false);
  });

  it("takes a hand-written cron expression over the one it read", () => {
    const draft = quickDraft("run the report", "schedule", "0 7 * * 1");
    expect(draft?.cron).toBe("0 7 * * 1");
    expect(draft?.committed).toBe(true);
  });

  it("will not commit a cron expression that is not one", () => {
    const draft = quickDraft("run the report", "schedule", "every morning");
    expect(draft?.committed).toBe(false);
  });

  it("has no card for a workflow", () => {
    expect(quickDraft("review every pull request", "workflow")).toBeNull();
  });
});
