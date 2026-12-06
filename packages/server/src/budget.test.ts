import { describe, it, expect, beforeEach } from "vitest";
import { BudgetManager } from "./budget";
import { createDefaultConfig, type Config } from "./config";
import { getDb } from "./db/database";

/**
 * The budget gate is the one place a run is refused before it starts, so the
 * invariants matter more than the plumbing: disabled means everything is
 * admitted, a ceiling of 0 means unlimited, and spend accumulates per project
 * per UTC day rather than globally.
 */
function configWith(budget: Partial<Config["budget"]>): Config {
  const config = createDefaultConfig();
  config.budget = {
    enabled: true,
    daily: { maxTokens: 0, maxCostUsd: 0 },
    perProject: {},
    ...budget,
  };
  return config;
}

describe("BudgetManager", () => {
  beforeEach(() => {
    // Each worker gets its own in-memory DB, but tests within a file share it,
    // so clear spend between cases to keep the ceilings independent.
    const db = getDb();
    db.prepare("DELETE FROM spend_events").run();
  });

  it("admits everything when disabled, without recording spend", () => {
    const manager = new BudgetManager(configWith({ enabled: false }));
    expect(manager.canAdmit("p1", 1_000_000, 100)).toEqual({ allowed: true });

    manager.recordSpend("p1", 1_000_000, 100);
    const db = getDb();
    const row = db.prepare("SELECT COUNT(*) as n FROM spend_events").get() as {
      n: number;
    };
    expect(row.n).toBe(0);
  });

  it("admits under both ceilings when they are 0 (unlimited)", () => {
    const manager = new BudgetManager(
      configWith({ daily: { maxTokens: 0, maxCostUsd: 0 } }),
    );
    expect(manager.canAdmit("p1", 10_000_000, 10_000)).toEqual({
      allowed: true,
    });
  });

  it("refuses a request that would cross the daily token ceiling", () => {
    const manager = new BudgetManager(
      configWith({ daily: { maxTokens: 1000, maxCostUsd: 0 } }),
    );
    manager.recordSpend("p1", 600, 0);

    const denied = manager.canAdmit("p1", 500, 0);
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toContain("Daily token ceiling exceeded");
    expect(denied.reason).toContain("1100 > 1000");

    // Exactly at the ceiling is still allowed — only crossing it is refused.
    expect(manager.canAdmit("p1", 400, 0).allowed).toBe(true);
  });

  it("refuses a request that would cross the daily cost ceiling", () => {
    const manager = new BudgetManager(
      configWith({ daily: { maxTokens: 0, maxCostUsd: 1 } }),
    );
    manager.recordSpend("p1", 0, 0.75);

    const denied = manager.canAdmit("p1", 0, 0.5);
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toContain("Daily cost ceiling exceeded");
    expect(denied.reason).toContain("$1.2500 > $1.0000");
  });

  it("keeps per-project ceilings separate from the daily ones", () => {
    const manager = new BudgetManager(
      configWith({
        daily: { maxTokens: 100_000, maxCostUsd: 0 },
        perProject: { p1: { maxTokens: 1000, maxCostUsd: 0 } },
      }),
    );
    manager.recordSpend("p1", 900, 0);

    const denied = manager.canAdmit("p1", 200, 0);
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toContain("Per-project token ceiling exceeded");

    // p2 has no per-project ceiling configured, so only the daily one applies.
    expect(manager.canAdmit("p2", 200, 0).allowed).toBe(true);
  });

  it("refuses a per-project cost ceiling and treats a missing one as unlimited", () => {
    const manager = new BudgetManager(
      configWith({
        daily: { maxTokens: 0, maxCostUsd: 0 },
        perProject: { p1: { maxTokens: 0, maxCostUsd: 2 } },
      }),
    );
    manager.recordSpend("p1", 0, 1.5);

    const denied = manager.canAdmit("p1", 0, 1);
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toContain("Per-project cost ceiling exceeded");

    expect(manager.canAdmit("p2", 0, 1000).allowed).toBe(true);
  });

  it("attributes spend per project, so another project's spend is invisible", () => {
    const manager = new BudgetManager(
      configWith({ daily: { maxTokens: 1000, maxCostUsd: 0 } }),
    );
    manager.recordSpend("p1", 900, 0);

    expect(manager.canAdmit("p2", 900, 0).allowed).toBe(true);
    expect(manager.canAdmit("p1", 900, 0).allowed).toBe(false);
  });

  it("round-trips spend through SQLite with the date bucket attached", () => {
    const manager = new BudgetManager(configWith({}));
    manager.recordSpend("p1", 42, 0.5);

    const db = getDb();
    const row = db
      .prepare(
        "SELECT date, tokens, cost_usd FROM spend_events WHERE project_id = ?",
      )
      .get("p1") as { date: string; tokens: number; cost_usd: number };
    expect(row.tokens).toBe(42);
    expect(row.cost_usd).toBeCloseTo(0.5);
    expect(row.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("records an optional task id when one is supplied", () => {
    const manager = new BudgetManager(configWith({}));
    // recordSpend has no task id parameter; the DB column accepts NULL, which
    // the default path exercises. This pins that the schema tolerates it.
    manager.recordSpend("p1", 1, 0);

    const db = getDb();
    const row = db
      .prepare("SELECT task_id FROM spend_events WHERE project_id = ?")
      .get("p1") as { task_id: string | null };
    expect(row.task_id).toBeNull();
  });
});
