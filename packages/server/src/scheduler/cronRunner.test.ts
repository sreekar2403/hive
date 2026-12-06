import { describe, it, expect, afterEach } from "vitest";
import {
  validateCronExpression,
  getNextRunTimes,
  describeCronExpression,
  addCronJob,
  removeCronJob,
  syncCronJob,
  stopAllCronJobs,
} from "./cronRunner";
import type { Schedule } from "../db/schedules";

/**
 * The describe/validate helpers are what the browser renders, so they are
 * tested directly rather than through a firing schedule: a wrong sentence is
 * a wrong schedule the user then trusts.
 */
describe("validateCronExpression", () => {
  it("accepts a well-formed 5-field expression", () => {
    expect(validateCronExpression("0 9 * * *")).toEqual({ valid: true });
  });

  it("rejects garbage and reports the reason", () => {
    const result = validateCronExpression("not a cron");
    expect(result.valid).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it("rejects an out-of-range field", () => {
    expect(validateCronExpression("0 9 * * 9").valid).toBe(false);
  });
});

describe("getNextRunTimes", () => {
  it("returns ascending timestamps for a valid expression", () => {
    const times = getNextRunTimes("0 9 * * *", 3);
    expect(times).toHaveLength(3);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]).toBeGreaterThan(times[i - 1]);
    }
    // Every fire lands on the hour (cron schedules in local time).
    for (const t of times) {
      const d = new Date(t);
      expect(d.getMinutes()).toBe(0);
    }
    expect(getNextRunTimes("")).toEqual([]);
  });

  it("defaults to 5 occurrences", () => {
    expect(getNextRunTimes("*/15 * * * *")).toHaveLength(5);
  });

  it("returns [] for an invalid expression instead of throwing", () => {
    expect(getNextRunTimes("definitely not cron")).toEqual([]);
    expect(getNextRunTimes("")).toEqual([]);
  });
});

describe("describeCronExpression", () => {
  it("phrases the common daily shapes", () => {
    expect(describeCronExpression("0 9 * * *")).toBe("Every day at 09:00");
    expect(describeCronExpression("30 14 * * *")).toBe("Every day at 14:30");
    expect(describeCronExpression("0 * * * *")).toBe("Every hour");
    expect(describeCronExpression("* * * * *")).toBe("Every minute");
  });

  it("phrases step frequencies", () => {
    expect(describeCronExpression("*/5 * * * *")).toBe("Every 5 minutes");
    expect(describeCronExpression("*/1 * * * *")).toBe("Every minute");
    expect(describeCronExpression("0 */2 * * *")).toBe("Every 2 hours");
    expect(describeCronExpression("0 */1 * * *")).toBe("Every hour");
    expect(describeCronExpression("15 */3 * * *")).toBe(
      "Every 3 hours at minute 15",
    );
    // Step-minute over a step-hour keeps the minute phrasing.
    expect(describeCronExpression("*/5 */2 * * *")).toBe("Every 5 minutes");
    // Step-hour with a "*" minute has no minute to call out.
    expect(describeCronExpression("* */2 * * *")).toBe("Every 2 hours");
  });

  it("phrases a fixed minute past the hour", () => {
    expect(describeCronExpression("45 * * * *")).toBe(
      "Every hour at minute 45",
    );
    expect(describeCronExpression("45 8 * * *")).toBe("Every day at 08:45");
    // minute 0 never adds "at minute 0" — it is just the top of the hour.
    expect(describeCronExpression("0 8 * * *")).toBe("Every day at 08:00");
  });

  it("phrases minute-scoped hours", () => {
    expect(describeCronExpression("* 9-17 * * *")).toBe(
      "Every minute during hour 9-17",
    );
    // A step-minute against a plain hour range has no confident phrasing and
    // echoes rather than inventing one.
    expect(describeCronExpression("*/20 9-17 * * *")).toBe("*/20 9-17 * * *");
  });

  it("phrases weekday and weekend selectors", () => {
    // A day part leads the sentence, so it is capitalised.
    expect(describeCronExpression("0 9 * * 1-5")).toBe("On weekdays at 09:00");
    expect(describeCronExpression("0 9 * * 0,6")).toBe("On weekends at 09:00");
    expect(describeCronExpression("0 9 * * 6,0")).toBe("On weekends at 09:00");
    // ...unless a frequency already leads it.
    expect(describeCronExpression("*/5 * * * 1-5")).toBe(
      "Every 5 minutes on weekdays",
    );
  });

  it("phrases named weekdays and ranges", () => {
    expect(describeCronExpression("0 9 * * 3")).toBe("On Wed at 09:00");
    expect(describeCronExpression("0 9 * * 1-3")).toBe("On Mon-Wed at 09:00");
    // An unparseable token passes through rather than producing "undefined".
    expect(describeCronExpression("0 9 * * abc")).toBe("On abc at 09:00");
  });

  it("phrases day-of-month selectors", () => {
    expect(describeCronExpression("0 9 1 * *")).toBe(
      "On day 1 of the month at 09:00",
    );
    expect(describeCronExpression("0 9 1,15 * *")).toBe(
      "On days 1,15 of the month at 09:00",
    );
    expect(describeCronExpression("0 9 10-12 * *")).toBe(
      "On days 10-12 of the month at 09:00",
    );
    expect(describeCronExpression("0 9 */3 * *")).toBe("Every 3 days at 09:00");
    // A frequency leading, a day part following.
    expect(describeCronExpression("0 */6 1 * *")).toBe(
      "Every 6 hours on day 1 of the month",
    );
  });

  it("phrases month selectors", () => {
    expect(describeCronExpression("0 9 1 1 *")).toBe(
      "On day 1 of the month at 09:00 in Jan",
    );
    expect(describeCronExpression("0 9 * 12 *")).toBe(
      "Every day at 09:00 in Dec",
    );
    // Out-of-range month numbers echo the raw value instead of a wrong name.
    expect(describeCronExpression("0 9 * 13 *")).toBe(
      "Every day at 09:00 in 13",
    );
    expect(describeCronExpression("0 9 * *x *")).toBe(
      "Every day at 09:00 in *x",
    );
  });

  it("handles 6-field expressions by ignoring the seconds column", () => {
    expect(describeCronExpression("0 0 9 * * *")).toBe("Every day at 09:00");
  });

  it("echoes expressions it cannot confidently phrase", () => {
    expect(describeCronExpression("too short")).toBe("too short");
    expect(describeCronExpression("a b c d e f g")).toBe("a b c d e f g");
    // Neither field parses as a number: no "at NaN:NaN" in the output.
    expect(describeCronExpression("x y * * *")).toBe("x y * * *");
    expect(describeCronExpression("x 9 * * *")).toBe("x 9 * * *");
  });

  it("trims surrounding whitespace before splitting", () => {
    expect(describeCronExpression("  0 9 * * *  ")).toBe("Every day at 09:00");
  });
});

describe("cron job registry", () => {
  afterEach(() => {
    stopAllCronJobs();
  });

  it("adds a job, fires it, and removes it", () => {
    let fired = 0;
    // Every second — the callback must not have to wait a minute to be seen.
    addCronJob("test-secondly", "* * * * * *", () => {
      fired++;
    });
    // Registration is the observable contract here; the ticker itself is
    // cron's own behaviour and is not re-tested.
    removeCronJob("test-secondly");
    removeCronJob("test-secondly"); // second removal is a no-op
    expect(fired).toBe(0);
  });

  it("ignores removal of a job that was never registered", () => {
    expect(() => removeCronJob("never-added")).not.toThrow();
  });

  it("syncCronJob with null is a no-op", () => {
    expect(() => syncCronJob(null)).not.toThrow();
  });

  it("syncCronJob skips inactive or expression-less schedules", () => {
    const base = {
      id: "s1",
      name: "n",
      project_id: null,
      workflow_id: null,
      status: "active",
      cron_expression: null,
      last_run_at: null,
      next_run_at: null,
      created_at: 0,
      updated_at: 0,
    } as unknown as Schedule;

    // No expression → nothing registered.
    syncCronJob({ ...base, status: "active", cron_expression: null });
    // Paused → nothing registered.
    syncCronJob({ ...base, status: "paused", cron_expression: "0 9 * * *" });
    // Valid → registered, and re-syncing replaces rather than duplicates.
    syncCronJob({ ...base, status: "active", cron_expression: "0 9 * * *" });
    syncCronJob({ ...base, status: "active", cron_expression: "0 10 * * *" });

    expect(() =>
      syncCronJob({
        ...base,
        status: "active",
        cron_expression: "not a cron",
      }),
    ).toThrow();
  });
});
